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

// A master row { employeeId, isActive, leavingDate, ... } with HR's status
// applied: Left -> inactive from leftOn; Active -> active, no leaving date.
// The COSEC values stay in cosecActive / cosecLeavingDate.
export function withOurStatus(row, statuses) {
  const ours = statuses.get(String(row.employeeId));
  if (!ours) return row;
  return {
    ...row,
    cosecActive: row.isActive,
    cosecLeavingDate: row.leavingDate || "",
    isActive: ours.status !== "Left",
    leavingDate: ours.status === "Left" ? ours.leftOn || "" : ""
  };
}
