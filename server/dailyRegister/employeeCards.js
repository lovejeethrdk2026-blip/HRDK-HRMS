import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { sortableDate } from "../utils/salaryFormulas.js";

// What the registers read from the HRMS employee master: weekly off days and
// the list of COSEC IDs. Kept for CACHE_MS, so a register page costs no extra
// Atlas read; a change on the Employees page shows within that time.
const CACHE_MS = 60 * 1000;
const DMY = /^\d{2}-\d{2}-\d{4}$/;

let offCache = null; // { at, offs: Map(COSEC ID or employeeId -> "Sunday" ... "Saturday") }

// Map(COSEC ID or employeeId -> weekly off day) of employees whose Weekly off
// is filled on the master (Add Employee). The Attendance Register shows that
// day as "Weekly off" instead of "Absent".
export async function employeeWeeklyOffs() {
  if (offCache && Date.now() - offCache.at < CACHE_MS) return offCache.offs;
  const rows = await EmployeeProfile.find(
    { weeklyOff: { $nin: ["", null] } },
    { _id: 0, employeeId: 1, initialsNo: 1, weeklyOff: 1 }
  ).lean();
  const offs = new Map();
  for (const row of rows) {
    const cosecId = String(row.initialsNo ?? "").trim();
    if (cosecId) offs.set(cosecId, row.weeklyOff);
    offs.set(String(row.employeeId), row.weeklyOff);
  }
  offCache = { at: Date.now(), offs };
  return offs;
}

let awayCache = null; // { at, away: Map(COSEC ID -> [{ after, before }]) }

// Map(COSEC ID -> [{ after, before }]): the days that are not the employee's,
// as "YYYY-MM-DD" bounds (both left out; after "" = from the start): before the
// joining date, and between an Exit's last working day and the Rejoin. The
// Attendance Register gives them no absent, weekly off or holiday rows there,
// so those days are not paid. No readable joining date = nothing left out.
export async function awaySpans() {
  if (awayCache && Date.now() - awayCache.at < CACHE_MS) return awayCache.away;
  const rows = await EmployeeProfile.find({}, { _id: 0, employeeId: 1, initialsNo: 1, joiningDate: 1, exits: 1 }).lean();
  const away = new Map();
  for (const row of rows) {
    const spans = (row.exits || [])
      .filter((exit) => exit.rejoinDate)
      .map((exit) => ({ after: sortableDate(exit.lastWorkingDay), before: sortableDate(exit.rejoinDate) }));
    if (DMY.test(row.joiningDate || "")) spans.push({ after: "", before: sortableDate(row.joiningDate) });
    if (spans.length) away.set(String(row.initialsNo || row.employeeId || "").trim(), spans);
  }
  awayCache = { at: Date.now(), away };
  return away;
}

// After a Rejoin: read the spans again on next use.
export function clearAwaySpans() {
  awayCache = null;
}

let cardCache = null; // { at, ids: Set(COSEC ID) }

// Set of the COSEC IDs (Matrix ID, initialsNo; the employee code when a card
// has none) of everyone on the HRMS employee master (Employees page). The
// Attendance Register lists only these, not the whole COSEC machine list
// (HR, 2026-12-26).
export async function cardCosecIds() {
  if (cardCache && Date.now() - cardCache.at < CACHE_MS) return cardCache.ids;
  const rows = await EmployeeProfile.find({}, { _id: 0, employeeId: 1, initialsNo: 1 }).lean();
  const ids = new Set(rows.map((row) => String(row.initialsNo || row.employeeId || "").trim()).filter(Boolean));
  cardCache = { at: Date.now(), ids };
  return ids;
}
