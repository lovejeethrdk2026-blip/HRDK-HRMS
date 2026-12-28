import EmployeeStatus from "./models/EmployeeStatus.js";
import { memo } from "../utils/memo.js";

// HR's own Active / Left (models/EmployeeStatus.js) laid over the COSEC
// master's isActive / leavingDate. Every place that asks "does this employee
// still work here?" reads the master through withOurStatus, so one switch on
// the COSEC Employees page changes the Attendance Register, Daily Register,
// leave lists and the employee app alike.

// Map(COSEC ID -> { status, leftOn, remark, by, updatedAt }). Kept in memory
// (utils/memo.js) until a save under /api/attendance clears it.
export function ourStatuses() {
  return memo("attendance", "ourStatuses", 10 * 60 * 1000, async () => {
    const rows = await EmployeeStatus.find({}, { _id: 0, __v: 0, createdAt: 0 }).lean();
    return new Map(rows.map((row) => [String(row.employeeId), row]));
  });
}

// Today in India as "YYYY-MM-DD".
const today = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

// Left on a day still to come (an Exit saved during the notice period): they
// work here until that day is over. leftOn is "DD-MM-YYYY".
const stillWorking = (leftOn) => Boolean(leftOn) && leftOn.split("-").reverse().join("-") >= today();

// A master row { employeeId, isActive, leavingDate, ... } with HR's status
// applied: Left -> inactive from the day after leftOn; Active -> active, no leaving date.
// The COSEC values stay in cosecActive / cosecLeavingDate.
export function withOurStatus(row, statuses) {
  const ours = statuses.get(String(row.employeeId));
  if (!ours) return row;
  const left = ours.status === "Left" && !stillWorking(ours.leftOn);
  return {
    ...row,
    cosecActive: row.isActive,
    cosecLeavingDate: row.leavingDate || "",
    isActive: !left,
    leavingDate: left ? ours.leftOn || "" : ""
  };
}
