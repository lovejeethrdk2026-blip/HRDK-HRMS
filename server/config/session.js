import session from "express-session";
import MongoStore from "connect-mongo";

// On Render the admin app is its own site (another *.onrender.com address), so
// the browser only keeps and sends the login cookie if it is SameSite=None +
// Secure. Render sets RENDER=true; CROSS_SITE_COOKIE=1 forces it elsewhere
// (needs https). Locally the admin goes through the Vite proxy, same site.
const crossSite = process.env.RENDER === "true" || process.env.CROSS_SITE_COOKIE === "1";

// Every API request needs its login session. Read from MongoDB each time, that
// was two trips to Atlas per request (read it, then write its new expiry) --
// often the slowest part of opening a page. Sessions are still saved in MongoDB
// (a server restart logs nobody out), but this server keeps the ones in use in
// memory:
// - a session is read from MongoDB at most once a minute (FRESH_MS), so a
//   change made to the sessions collection directly is seen within a minute;
//   users.controller.js also calls forgetUserSessions after logging a user
//   out everywhere, changing a password or a role, so those count at once;
// - the rolling 8-hour expiry is written back at most every TOUCH_MS instead
//   of on every request.
const FRESH_MS = 60 * 1000;
const TOUCH_MS = 10 * 60 * 1000;

class CachedMongoStore extends MongoStore {
  // sid -> { json, userId, at (read or saved), wroteAt (expiry last written) }
  memory = new Map();

  remember(sid, sess, wroteAt) {
    this.memory.set(sid, { json: JSON.stringify(sess), userId: sess?.userId, at: Date.now(), wroteAt });
  }

  get(sid, callback) {
    const hit = this.memory.get(sid);
    if (hit && Date.now() - hit.at < FRESH_MS) {
      const sess = JSON.parse(hit.json);
      // past its expiry: gone, like MongoStore (which only finds unexpired ones)
      if (sess.cookie?.expires && new Date(sess.cookie.expires) <= new Date()) {
        this.memory.delete(sid);
        return callback(null, null);
      }
      return callback(null, sess);
    }
    super.get(sid, (error, sess) => {
      if (error) return callback(error);
      if (sess) this.remember(sid, sess, hit?.wroteAt || 0);
      else this.memory.delete(sid);
      callback(null, sess);
    });
  }

  set(sid, sess, callback = () => {}) {
    this.memory.delete(sid);
    super.set(sid, sess, (error) => {
      if (!error) this.remember(sid, sess, Date.now());
      callback(error);
    });
  }

  destroy(sid, callback = () => {}) {
    this.memory.delete(sid);
    super.destroy(sid, callback);
  }

  // A request on an unchanged session: new expiry in memory now, in MongoDB
  // only every TOUCH_MS.
  touch(sid, sess, callback = () => {}) {
    const hit = this.memory.get(sid);
    if (hit && Date.now() - hit.wroteAt < TOUCH_MS) {
      hit.json = JSON.stringify(sess);
      return callback(null);
    }
    super.touch(sid, sess, (error) => {
      if (error) {
        this.memory.delete(sid);
        return callback(error);
      }
      this.remember(sid, sess, Date.now());
      callback(null);
    });
  }

  // Sessions of this user (all, or all but one) must be read from MongoDB again.
  forgetUser(userId, exceptSid) {
    for (const [sid, entry] of this.memory) {
      if (String(entry.userId) === String(userId) && sid !== exceptSid) this.memory.delete(sid);
    }
  }
}

const store = new CachedMongoStore({
  mongoUrl: process.env.MONGO_URI,
  stringify: false // save the session as an object, so we can find a user's sessions (logout all devices)
});

// After the sessions collection was changed directly for this user (logout
// everywhere, new password, new role, user deleted).
export const forgetUserSessions = (userId, exceptSid) => store.forgetUser(userId, exceptSid);

// Login sessions, saved in MongoDB so a server restart does not log anyone out.
const sessionMiddleware = session({
  proxy: crossSite, // behind Render's https proxy: trust X-Forwarded-Proto for the Secure cookie
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true, // every request gives the session 8 fresh hours (like a refresh)
  store,
  cookie: {
    httpOnly: true,
    ...(crossSite ? { sameSite: "none", secure: true } : {}),
    maxAge: 1000 * 60 * 60 * 8 // 8 hours
  }
});

export default sessionMiddleware;

// For tests and tools.
export { store as sessionStore };
