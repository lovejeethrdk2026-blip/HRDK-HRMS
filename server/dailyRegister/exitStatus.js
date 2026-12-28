import Employee from "./models/Employee.js";
import EmployeeStatus from "./models/EmployeeStatus.js";
import { clearEmployeeMaster } from "./attendanceCache.js";
import { clearAwaySpans } from "./employeeCards.js";
import { notify } from "../live/live.js";

// Employees page > Exit / Rejoin / Undo exit carried over to HR's Active / Left
// (COSEC Employees page), so attendance, salary and the employee app stop after
// the last working day without marking the employee Left a second time.
// left: { on: "DD-MM-YYYY", exitType } after an Exit, null once they work here
// again. Answers "left", "active", or "missing" when the employee's ID is not
// on the COSEC master. Never writes to COSEC itself.
export async function carryExitOver(employee, left, by) {
  const employeeId = String(employee.initialsNo || employee.employeeId || "").trim();
  const master = await Employee.findOne({ employeeId }, { _id: 0, isActive: 1, leavingDate: 1 }).lean();
  if (!master) return "missing";

  const save = (fields) => EmployeeStatus.updateOne({ employeeId }, { $set: { employeeId, by, ...fields } }, { upsert: true });
  if (left) {
    await save({ status: "Left", leftOn: left.on, remark: `Exit: ${left.exitType}` });
  } else if (master.isActive === false || master.leavingDate) {
    // COSEC still says they left: HR's Active has to win over it.
    await save({ status: "Active", leftOn: "", remark: "Working again (Employees page)" });
  } else {
    await EmployeeStatus.deleteOne({ employeeId });
  }
  clearAwaySpans();
  notify("attendance"); // also drops the cached statuses
  clearEmployeeMaster();
  return left ? "left" : "active";
}
