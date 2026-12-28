// Derived figures for one attendance day record ({ pair1: { IN, OUT }, ... },
// times as "HH:mm:ss" wall-clock strings): the lunch break and total working time.
//
// One copy for both sides: the server uses it for the employee app's
// attendance (portal/me.controller.js), and the admin app imports this same
// file as "@attendanceStats" (ADMIN/vite.config.js) for the Daily Register and
// its Excel export. It lives in server/ so the server runs on its own when
// only this folder is deployed. Keep it plain JavaScript: no imports, no
// Node-only or browser-only APIs.

const PAIR_KEY = /^pair(\d+)$/;

// A full day is 9 hours with 1 hour of lunch in it, so 8 hours of Total Working.
export const FULL_DAY_HOURS = 9;
export const LUNCH_HOURS = 1;

// Lunch window: a punch OUT inside it counts as going for lunch.
export const LUNCH_START = "13:00:00";
export const LUNCH_END = "15:00:00";

// The record's pairs in order: [{ IN, OUT }, ...]
export function pairsOf(doc) {
  return Object.keys(doc)
    .filter((key) => PAIR_KEY.test(key))
    .map((key) => Number(key.match(PAIR_KEY)[1]))
    .sort((a, b) => a - b)
    .map((n) => doc[`pair${n}`] || {});
}

// The day's final punch, { time, type: "IN" | "OUT" }, or null when none.
// The register shows only the first pairs, so this keeps the leaving time
// visible on days with many punches.
export function lastPunch(doc) {
  let last = null;
  for (const pair of pairsOf(doc)) {
    if (pair.IN) last = { time: pair.IN, type: "IN" };
    if (pair.OUT) last = { time: pair.OUT, type: "OUT" };
  }
  return last;
}

// Every punch recorded for the day: gate IN/OUT across all pairs, plus
// punches at other machines (areaPunches).
export function punchCount(doc) {
  return pairsOf(doc).reduce((sum, pair) => sum + (pair.IN ? 1 : 0) + (pair.OUT ? 1 : 0), 0) + (doc.areaPunches?.length || 0);
}

// "11:02 LIBRARY, 14:30 G FOAM": punches at machines other than the gate.
export function areaPunchText(doc) {
  return (doc.areaPunches || []).map((punch) => `${hhmm(punch.time)} ${punch.device}`).join(", ");
}

function toSeconds(time) {
  if (typeof time !== "string") return null;
  const [h, m, s = "0"] = time.split(":");
  if (h === undefined || m === undefined || Number.isNaN(Number(h)) || Number.isNaN(Number(m))) return null;
  return Number(h) * 3600 + Number(m) * 60 + (Number(s) || 0);
}

// "HH:mm:ss" -> "HH:mm"
export function hhmm(time) {
  return typeof time === "string" ? time.slice(0, 5) : "";
}

// seconds -> "H:MM"
export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || seconds < 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}`;
}

// Lunch = the first time out (an OUT punch until the next IN) that overlaps
// the 13:00–15:00 window; a break that starts before 13:00 or ends after
// 15:00 still counts in full. An OUT inside the window with no IN after it
// is a lunch that has not ended yet (in: "", minutes: null). null when no
// break touches the window.
export function lunchBreak(doc) {
  const start = toSeconds(LUNCH_START);
  const end = toSeconds(LUNCH_END);

  const punches = pairsOf(doc)
    .flatMap((pair) => [
      { time: pair.IN, type: "IN" },
      { time: pair.OUT, type: "OUT" }
    ])
    .map((punch) => ({ ...punch, seconds: toSeconds(punch.time) }))
    .filter((punch) => punch.seconds !== null)
    .sort((a, b) => a.seconds - b.seconds);

  for (let i = 0; i < punches.length; i++) {
    const out = punches[i];
    if (out.type !== "OUT" || out.seconds > end) continue;

    // The break ends at the very next punch, which must be an IN. If the next
    // punch is another OUT, the employee came back without an ENTRY punch,
    // so this OUT says nothing about the lunch length.
    const next = punches[i + 1];
    if (next && next.type !== "IN") continue;
    const back = next;
    if (!back) {
      if (out.seconds >= start) return { out: out.time, in: "", minutes: null };
      continue;
    }
    if (back.seconds < start) continue;

    return { out: out.time, in: back.time, minutes: Math.round((back.seconds - out.seconds) / 60) };
  }
  return null;
}

// ---------- IN / OUT from the gate machines ----------

// True when the row's IN/OUT came from the ENTRY / EXIT machines (server
// dailyRegister/devices.js); false when they were guessed by alternating.
export const directionKnown = (doc) => doc.direction === "device";

// "DD-MM-YYYY" -> YYYYMMDD
const dayNumber = (date) => {
  const [d, m, y] = String(date || "").split("-");
  return Number(`${y}${m}${d}`);
};

// Is the row's day finished, so an IN without an OUT is a
// missed EXIT punch rather than someone still inside?
export function dayIsOver(doc) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const today = Number(`${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`);
  return dayNumber(doc.Date) < today;
}

// Gate punches that are missing on a direction-known row:
// entry: an EXIT with no ENTRY before it (came back in without punching);
// exit: an ENTRY with no EXIT after it (left without punching), not counting
// the last one while the day is still running.
export function missedPunches(doc) {
  if (!directionKnown(doc)) return { entry: 0, exit: 0 };
  const pairs = pairsOf(doc);
  let entry = 0;
  let exit = 0;
  pairs.forEach((pair, i) => {
    if (pair.OUT && !pair.IN) entry++;
    if (pair.IN && !pair.OUT && (i < pairs.length - 1 || dayIsOver(doc))) exit++;
  });
  return { entry, exit };
}

// "No ENTRY ×2, No EXIT" or "".
export function missedText(doc) {
  const { entry, exit } = missedPunches(doc);
  const part = (n, label) => (n ? `${label}${n > 1 ? ` ×${n}` : ""}` : "");
  return [part(entry, "No ENTRY"), part(exit, "No EXIT")].filter(Boolean).join(", ");
}

// Time spent outside between leaving (EXIT) and coming back (next ENTRY),
// only where both punches exist, NOT counting the lunch time 13:00-15:00:
// going out for lunch inside that window is allowed. Out 12:30 -> back 15:30
// is 1:00 outside (12:30-13:00 and 15:00-15:30). null on a guessed row.
export function outsideSeconds(doc) {
  if (!directionKnown(doc)) return null;
  const pairs = pairsOf(doc);
  const lunchFrom = toSeconds(LUNCH_START);
  const lunchTo = toSeconds(LUNCH_END);
  let seconds = 0;
  for (let i = 0; i < pairs.length - 1; i++) {
    const outAt = toSeconds(pairs[i].OUT);
    const backAt = toSeconds(pairs[i + 1].IN);
    if (outAt === null || backAt === null) continue;
    if (backAt < outAt) continue;
    const lunch = Math.max(0, Math.min(backAt, lunchTo) - Math.max(outAt, lunchFrom));
    seconds += backAt - outAt - lunch;
  }
  return seconds;
}

// Time out during the 13:00-15:00 lunch window (EXIT -> next ENTRY), the part
// Outside leaves out. null on a guessed row.
export function lunchOutSeconds(doc) {
  if (!directionKnown(doc)) return null;
  const pairs = pairsOf(doc);
  const lunchFrom = toSeconds(LUNCH_START);
  const lunchTo = toSeconds(LUNCH_END);
  let seconds = 0;
  for (let i = 0; i < pairs.length - 1; i++) {
    const outAt = toSeconds(pairs[i].OUT);
    const backAt = toSeconds(pairs[i + 1].IN);
    if (outAt === null || backAt === null || backAt < outAt) continue;
    seconds += Math.max(0, Math.min(backAt, lunchTo) - Math.max(outAt, lunchFrom));
  }
  return seconds;
}

// Time between gate punches that can't be called inside or outside because a
// punch is missing: EXIT followed by another EXIT (came back without an ENTRY
// punch), or ENTRY followed by another ENTRY. With Total Working and Outside
// it adds up to the time from the first to the last gate punch. null on a
// guessed row.
export function unaccountedSeconds(doc) {
  if (!directionKnown(doc)) return null;
  const pairs = pairsOf(doc);
  let seconds = 0;
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i].OUT && pairs[i + 1].IN) continue; // that gap is Outside
    const from = toSeconds(pairs[i].OUT || pairs[i].IN);
    const to = toSeconds(pairs[i + 1].IN || pairs[i + 1].OUT);
    if (from === null || to === null) continue;
    if (to >= from) seconds += to - from;
  }
  return seconds;
}

// "1:01", "0:00", or "" on a guessed row.
export function unaccountedText(doc) {
  const seconds = unaccountedSeconds(doc);
  return seconds === null ? "" : formatDuration(seconds);
}

// "1:25", "0:00", or "" on a guessed row.
export function outsideText(doc) {
  const seconds = outsideSeconds(doc);
  return seconds === null ? "" : formatDuration(seconds);
}

// Sum of every completed IN -> OUT pair. open: an IN without an OUT yet --
// on a direction-known row only while its day is still running (after that
// it is a missed EXIT, missedPunches).
export function totalWorking(doc) {
  let seconds = 0;
  let open = false;
  const pairs = pairsOf(doc);

  pairs.forEach((pair, i) => {
    const inAt = toSeconds(pair.IN);
    const outAt = toSeconds(pair.OUT);
    if (inAt === null) return;
    if (outAt === null) {
      if (!directionKnown(doc) || (i === pairs.length - 1 && !dayIsOver(doc))) open = true;
      return;
    }
    if (outAt >= inAt) seconds += outAt - inAt;
  });

  // Unaccounted (missed-punch) gaps count as worked: the EXIT face reader
  // sits on the way to the washroom and logs false EXITs, so an EXIT -> EXIT
  // gap is the employee still inside.
  seconds += unaccountedSeconds(doc) || 0;

  return { seconds, open, hasAny: seconds > 0 || open };
}

// Break length only: "45m", "1h 11m"; "not back" while the break is still
// on; "" when no break touches the lunch window.
export function lunchText(doc) {
  const lunch = lunchBreak(doc);
  if (!lunch) return "";
  if (lunch.minutes === null) return "not back";
  const h = Math.floor(lunch.minutes / 60);
  const m = lunch.minutes % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

// "13:02 – 13:47" (or "13:02 – …" when only one punch is in the window).
export function lunchRange(doc) {
  const lunch = lunchBreak(doc);
  if (!lunch) return "";
  return `${hhmm(lunch.out)} – ${lunch.in ? hhmm(lunch.in) : "…"}`;
}

// ---------- Full day ----------

// Seconds of work that make a full day, the same for everyone
// (HR, 2026-12-28): FULL_DAY_HOURS at work less LUNCH_HOURS.
export const FULL_DAY_SECONDS = (FULL_DAY_HOURS - LUNCH_HOURS) * 3600;

// "8:00": the work every row is measured against.
export const fullDayText = () => formatDuration(FULL_DAY_SECONDS);

// Worked time against a full day (FULL_DAY_SECONDS): "+0:30" over,
// "-1:15" short, "0:00" exactly; "" while still clocked in (the day isn't
// over) or nothing to add up. Total Working already includes Unaccounted.
export function vsFullDayText(doc) {
  const total = totalWorking(doc);
  if (!total.hasAny || total.open) return "";
  const diff = total.seconds - FULL_DAY_SECONDS;
  const text = formatDuration(Math.abs(diff));
  if (diff > 0) return `+${text}`;
  return diff < 0 ? `-${text}` : text;
}

// "8:15", "5:20 (in)" while still clocked in, "" when nothing to add up.
export function totalWorkingText(doc) {
  const total = totalWorking(doc);
  if (!total.hasAny) return "";
  const text = formatDuration(total.seconds);
  return total.open ? `${text} (in)` : text;
}

// Breaks that start in lunch time: every EXIT between 13:00 and 15:00, to the
// ENTRY that follows it, counted in full (13:50 -> 15:20 is 1:30). An EXIT
// with no ENTRY after it is "not back" while the day runs; on a finished day,
// or when the next punch is another EXIT (missed ENTRY), its length is unknown
// and it is left out. [{ out, in, seconds }] with in "" / seconds null when
// not back.
export function lunchBreaks(doc) {
  const from = toSeconds(LUNCH_START);
  const to = toSeconds(LUNCH_END);
  const pairs = pairsOf(doc);
  const breaks = [];
  pairs.forEach((pair, i) => {
    const out = toSeconds(pair.OUT);
    if (out === null || out < from || out > to) return;
    const next = pairs[i + 1];
    const back = toSeconds(next?.IN);
    if (back !== null && back >= out) breaks.push({ out: pair.OUT, in: next.IN, seconds: back - out });
    else if (!next && !dayIsOver(doc)) breaks.push({ out: pair.OUT, in: "", seconds: null });
  });
  return breaks;
}

// "45m", "1h 05m", "not back" (still out), or "" with no lunch break.
export function lunchTimeText(doc) {
  const breaks = lunchBreaks(doc);
  if (!breaks.length) return "";
  const total = breaks.reduce((sum, b) => sum + (b.seconds || 0), 0);
  const minutes = Math.round(total / 60);
  const h = Math.floor(minutes / 60);
  const text = h ? `${h}h ${String(minutes % 60).padStart(2, "0")}m` : minutes || !total ? `${minutes}m` : "<1m";
  const open = breaks.some((b) => b.seconds === null);
  if (open && !total) return "not back";
  return open ? `${text} + out` : text;
}

// "13:02–13:55, 14:10–…" for a tooltip.
export function lunchBreaksRange(doc) {
  return lunchBreaks(doc)
    .map((b) => `${hhmm(b.out)}–${b.in ? hhmm(b.in) : "…"}`)
    .join(", ");
}

// Every time the employee went out of the gate (EXIT -> next ENTRY) apart from
// lunch: each break's time outside the 13:00-15:00 window, the same rule as
// outsideSeconds. A break wholly inside lunch time is left out (Lunch Time Out
// shows it). The last EXIT with no ENTRY yet on a running day is still out
// (in "", seconds null). [] on a guessed row.
export function outsideBreaks(doc) {
  if (!directionKnown(doc)) return [];
  const lunchFrom = toSeconds(LUNCH_START);
  const lunchTo = toSeconds(LUNCH_END);
  const pairs = pairsOf(doc);
  const breaks = [];
  pairs.forEach((pair, i) => {
    const out = toSeconds(pair.OUT);
    if (out === null) return;
    const next = pairs[i + 1];
    const back = toSeconds(next?.IN);
    if (back === null) {
      const inLunch = out >= lunchFrom && out <= lunchTo;
      if (!next && !dayIsOver(doc) && !inLunch) breaks.push({ out: pair.OUT, in: "", seconds: null });
      return;
    }
    if (back < out) return;
    const seconds = back - out - Math.max(0, Math.min(back, lunchTo) - Math.max(out, lunchFrom));
    if (seconds > 0) breaks.push({ out: pair.OUT, in: next.IN, seconds });
  });
  return breaks;
}

// "45m", "1h 05m", "out now" (still outside), or "" with no break.
export function outsideTimeText(doc) {
  const breaks = outsideBreaks(doc);
  if (!breaks.length) return "";
  const total = breaks.reduce((sum, b) => sum + (b.seconds || 0), 0);
  const minutes = Math.round(total / 60);
  const h = Math.floor(minutes / 60);
  const text = h ? `${h}h ${String(minutes % 60).padStart(2, "0")}m` : minutes || !total ? `${minutes}m` : "<1m";
  const open = breaks.some((b) => b.seconds === null);
  if (open && !total) return "out now";
  return open ? `${text} + out now` : text;
}

// "11:34–11:43, 12:28–12:37" for a tooltip.
export function outsideBreaksRange(doc) {
  return outsideBreaks(doc)
    .map((b) => `${hhmm(b.out)}–${b.in ? hhmm(b.in) : "…"}`)
    .join(", ");
}

// How many times the employee went out during lunch time (13:00-15:00):
// OUT punches whose time falls inside the window.
export function lunchOutCount(doc) {
  return pairsOf(doc).filter((pair) => pair.OUT && pair.OUT >= LUNCH_START && pair.OUT <= LUNCH_END).length;
}
