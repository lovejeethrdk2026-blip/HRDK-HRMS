import EmployeeProfile from "../employee/models/EmployeeProfile.js";

// What the registers read from the HRMS employee master: weekly off days and
// the list of COSEC IDs. Kept for CACHE_MS, so a register page costs no extra
// Atlas read; a change on the Employees page shows within that time.
const CACHE_MS = 60 * 1000;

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
