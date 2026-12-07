import { AttendanceMark, FIXED_MARKS } from "../attendanceMarks/models/AttendanceMark.js";
import { LeaveApplication } from "./models/Leave.js";

// Day-by-day view of leave: which dates an application covers, and the
// approved leave the Daily Register shows on each employee's day.

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const isIsoDate = (value) => ISO.test(String(value ?? "")) && !Number.isNaN(Date.parse(value));

// "YYYY-MM-DD" -> "DD-MM-YYYY" (the Daily Register's Date)
export const toDisplayDate = (iso) => iso.split("-").reverse().join("-");

// Financial year of a "YYYY-MM-DD" date: 2026 = April 2026 .. March 2027.
export function fyOf(iso) {
  const [y, m] = iso.split("-").map(Number);
  return m >= 4 ? y : y - 1;
}

// Every working day an application covers: [{ date: "YYYY-MM-DD", value }],
// Sundays (the weekly off) left out; value 0.5 for a half day, else 1.
export function leaveDays({ fromDate, toDate, halfDay }) {
  const days = [];
  const end = new Date(`${toDate}T00:00:00Z`);
  for (let d = new Date(`${fromDate}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0) continue;
    days.push({ date: d.toISOString().slice(0, 10), value: halfDay ? 0.5 : 1 });
  }
  return days;
}

// ---------- leave clicked in the Attendance Register ----------
// A leave type code picked as a day's mark (PL, CL ...) is taken from that
// leave's balance like an application: 1 day per mark, in the financial year
// of its date. A day an application (Pending or Approved) already covers is
// not taken again: each day counts once.

// The saved leave marks matching `filter` (employeeId, date): [{ employeeId, date, mark }].
export const registerLeaveMarks = (filter) =>
  AttendanceMark.find({ ...filter, mark: { $nin: ["", ...FIXED_MARKS] } }, { _id: 0, employeeId: 1, date: 1, mark: 1 }).lean();

// Map("employeeId|CODE" -> days) from those marks, leaving out days covered
// by `apps` ([{ employeeId, fromDate, toDate }], Sundays in the range too).
export function registerLeaveUse(marks, apps = []) {
  const covered = new Map(); // employeeId -> [[fromDate, toDate]]
  for (const app of apps) {
    const id = String(app.employeeId);
    if (!covered.has(id)) covered.set(id, []);
    covered.get(id).push([app.fromDate, app.toDate]);
  }
  const use = new Map();
  for (const { employeeId, date, mark } of marks) {
    const id = String(employeeId);
    if ((covered.get(id) || []).some(([from, to]) => date >= from && date <= to)) continue;
    const key = `${id}|${mark}`;
    use.set(key, (use.get(key) || 0) + 1);
  }
  return use;
}

// ---------- approved leave for the Daily Register ----------

const CACHE_MS = 60 * 1000;
let cache = null; // { at, byDay: Map("ID|DD-MM-YYYY" -> { type, half }) }
let loading = null;

function load() {
  loading ??= LeaveApplication.find(
    { status: "Approved" },
    { _id: 0, employeeId: 1, type: 1, fromDate: 1, toDate: 1, halfDay: 1 }
  )
    .lean()
    .then((rows) => {
      const byDay = new Map();
      for (const row of rows) {
        for (const { date } of leaveDays(row)) {
          byDay.set(`${row.employeeId}|${toDisplayDate(date)}`, { type: row.type, half: Boolean(row.halfDay) });
        }
      }
      cache = { at: Date.now(), byDay };
      return byDay;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

// Map("employeeId|DD-MM-YYYY" -> { type: "CL", half: false }) of approved leave days.
export async function approvedLeaveDays() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.byDay;
  return load();
}

// After an application is approved, cancelled or changed.
export function clearLeaveCache() {
  cache = null;
}
