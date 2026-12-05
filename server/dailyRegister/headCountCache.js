import Attendance from "./models/Attendance.js";
import { monthRecords } from "./attendanceCache.js";
import { forgetArea, memo } from "../utils/memo.js";

// Dashboard head count (GET /api/attendance/headcount): how many employees
// punched on each day of a financial year. Counting the whole year in MongoDB
// on every Dashboard visit and every live refresh took 0.8-3 s. Now:
// - this month is counted from the Daily Register's month cache
//   (attendanceCache.js), which the attendance watcher keeps current, so
//   today's count grows as punches arrive;
// - the earlier months are counted in MongoDB once and kept YEAR_TTL_MS
//   (utils/memo.js, area "pastDays", shared with the Latest view); the watcher drops them when a day
//   outside this month changes (applyHeadCountChange).

const YEAR_TTL_MS = 30 * 60 * 1000;
const PAIR_KEY = /^pair\d+$/;
const DAY = /^(\d{2})-(\d{2})-(\d{4})$/;

// This month in India: { mm: "12", yyyy: "2026", fy: 2026 }
function thisMonth() {
  const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const month = now.getUTCMonth() + 1;
  const yyyy = now.getUTCFullYear();
  return { mm: String(month).padStart(2, "0"), yyyy: String(yyyy), fy: month >= 4 ? yyyy : yyyy - 1 };
}

// Any pairN with an IN or OUT time (same test as the MongoDB count below).
const filled = (value) => value != null && String(value).length > 0;
function punched(doc) {
  return Object.keys(doc).some((key) => PAIR_KEY.test(key) && (filled(doc[key]?.IN) || filled(doc[key]?.OUT)));
}

// { "DD-MM-YYYY": n } over the whole financial year, counted in MongoDB;
// ids: only those employees (or null for everyone).
async function countInDb(fy, ids) {
  const rows = await Attendance.aggregate([
    {
      $match: {
        ...(ids && { ID: { $in: ids } }),
        Date: { $regex: `^(\\d{2}-(0[4-9]|1[0-2])-${fy}|\\d{2}-0[1-3]-${fy + 1})$` }
      }
    },
    {
      $project: {
        ID: 1,
        Date: 1,
        // Any pairN key with an IN or OUT time counts as a punch.
        punched: {
          $anyElementTrue: [
            {
              $map: {
                input: {
                  $filter: {
                    input: { $objectToArray: "$$ROOT" },
                    cond: { $regexMatch: { input: "$$this.k", regex: /^pair\d+$/ } }
                  }
                },
                in: {
                  $or: [
                    { $gt: [{ $strLenCP: { $ifNull: [{ $toString: "$$this.v.IN" }, ""] } }, 0] },
                    { $gt: [{ $strLenCP: { $ifNull: [{ $toString: "$$this.v.OUT" }, ""] } }, 0] }
                  ]
                }
              }
            }
          ]
        }
      }
    },
    { $match: { punched: true } },
    { $group: { _id: "$Date", ids: { $addToSet: "$ID" } } },
    { $project: { _id: 0, date: "$_id", count: { $size: "$ids" } } }
  ]);
  const counts = {};
  for (const row of rows) counts[row.date] = row.count;
  return counts;
}

// { "DD-MM-YYYY": n } for financial year fy; ids (optional array of COSEC IDs):
// count only those employees (a user limited to some departments).
export async function headCounts(fy, ids = null) {
  const key = `${fy}|${ids ? [...ids].sort().join(",") : "all"}`;
  const now = thisMonth();
  const live = fy === now.fy;
  const [stored, records] = await Promise.all([
    memo("pastDays", key, YEAR_TTL_MS, () => countInDb(fy, ids), { keepOld: true }),
    live ? monthRecords(now.mm, now.yyyy) : null
  ]);
  if (!live) return stored;

  // This month's days from the month cache instead.
  const wanted = ids ? new Set(ids.map(String)) : null;
  const byDate = new Map();
  for (const record of records) {
    if (wanted && !wanted.has(String(record.ID))) continue;
    if (!punched(record)) continue;
    if (!byDate.has(record.Date)) byDate.set(record.Date, new Set());
    byDate.get(record.Date).add(String(record.ID));
  }
  const counts = {};
  const monthPart = `-${now.mm}-${now.yyyy}`;
  for (const [date, n] of Object.entries(stored)) if (!date.endsWith(monthPart)) counts[date] = n;
  for (const [date, punchedIds] of byDate) counts[date] = punchedIds.size;
  return counts;
}

// A change stream event on attendance_days: a day before this month changed
// (or a record was deleted), so the stored counts may be off.
export function applyHeadCountChange(change) {
  if (change.operationType === "delete") return forgetArea("pastDays");
  const m = DAY.exec(String(change.fullDocument?.Date ?? ""));
  if (!m) return;
  const now = thisMonth();
  if (m[2] !== now.mm || m[3] !== now.yyyy) forgetArea("pastDays");
}

// The watcher stopped: changes may have been missed.
export function clearHeadCountCache() {
  forgetArea("pastDays");
}

// Count this financial year ahead, so the first Dashboard visit is quick.
export function warmHeadCounts() {
  headCounts(thisMonth().fy).catch((error) => console.error("Head count warm-up failed:", error.message));
}
