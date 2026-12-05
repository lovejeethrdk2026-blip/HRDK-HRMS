// Small in-memory caches for data the admin pages read on every visit but
// that rarely changes (roles, departments, holidays, the employee list ...).
//
// Why: each read from Atlas is one trip over the internet, and from the office
// a trip that normally takes 40 ms often stalls for 0.5-2 s. A page that opens
// with five such reads felt slow even though every query is small.
//
// Each cached value belongs to an "area", the same names live.js uses for live
// refresh ("employees", "leave", "holidays", ...). Any save in that area -- an
// admin page or the employee app, through the API -- empties it (live.js calls
// forgetArea), so the next read is fresh. Writers outside the API (the COSEC
// sync, scripts) are covered by each entry's short time limit.

const entries = new Map(); // "area|key" -> { areas, at, ttl, promise | body }
const generation = new Map(); // area -> number, bumped on every forget

const genOf = (area) => generation.get(area) || 0;
// Several areas: one number that changes when any of them is saved.
const gensOf = (areas) => areas.map(genOf).join(",");

// The value for (area, key): from memory when younger than ttlMs, else from
// load() (one load at a time per key; a failed load is not kept).
// keepOld: once older than ttlMs, still answer with the old value while a new
// one is read in the background (for data where a few minutes old is fine;
// forgetArea still drops it at once). Callers must not change the returned object.
export function memo(area, key, ttlMs, load, { keepOld = false } = {}) {
  const id = `${area}|${key}`;
  const hit = entries.get(id);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.promise;
  if (hit && keepOld && hit.ready) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      // The new value replaces this entry once it is read (see start).
      start(id, area, ttlMs, load).then(
        () => {},
        () => (hit.refreshing = false) // keep the old value; try again next time
      );
    }
    return hit.promise;
  }
  return start(id, area, ttlMs, load, true);
}

function start(id, area, ttlMs, load, replaceNow = false) {
  const gen = genOf(area);
  const promise = Promise.resolve().then(load);
  const entry = { areas: [area], at: Date.now(), ttl: ttlMs, promise, ready: false };
  if (replaceNow) entries.set(id, entry);
  promise.then(
    () => {
      entry.ready = true;
      // A save in this area while loading: what was read may be old already.
      if (genOf(area) !== gen) {
        if (entries.get(id) === entry) entries.delete(id);
      } else if (!replaceNow) {
        entries.set(id, entry);
      }
    },
    () => entries.get(id) === entry && entries.delete(id)
  );
  return promise;
}

// Something in this area was saved: drop what is cached for it.
export function forgetArea(area) {
  if (!area) return;
  generation.set(area, genOf(area) + 1);
  for (const [id, entry] of entries) if (entry.areas.includes(area)) entries.delete(id);
}

// Express middleware for a GET route: keep its JSON answer in memory for
// ttlMs, per user (so department-scoped answers stay apart) and per URL with
// its query. Put it after the login / permission checks. area: one area, or a
// list when saves in any of them change the answer.
export const cacheGet = (area, ttlMs) => (req, res, next) => {
  if (req.method !== "GET") return next();
  const areas = [].concat(area);
  const id = `${areas.join("+")}|get|${req.session?.userId || ""}|${req.session?.role || ""}|${req.originalUrl}`;
  const hit = entries.get(id);
  if (hit && Date.now() - hit.at < hit.ttl) {
    res.set("X-Cache", "hit");
    return res.type("json").send(hit.body);
  }
  const gen = gensOf(areas);
  const json = res.json.bind(res);
  res.json = (body) => {
    // Only good answers, and only if nothing in the area was saved meanwhile.
    if (res.statusCode === 200 && gensOf(areas) === gen) {
      entries.set(id, { areas, at: Date.now(), ttl: ttlMs, body: JSON.stringify(body) });
    }
    return json(body);
  };
  next();
};

// Old entries are dropped now and then, so memory does not grow.
setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of entries) if (now - entry.at >= entry.ttl) entries.delete(id);
}, 10 * 60 * 1000).unref();
