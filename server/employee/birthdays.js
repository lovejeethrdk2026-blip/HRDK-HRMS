import EmployeeProfile from "./models/EmployeeProfile.js";
import { registerScope, profileInScope } from "../dailyRegister/registerScope.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { isWorkingOn, openExitOf } from "../utils/salaryFormulas.js";

// Dashboard > Today's birthdays, by the date of birth on the HRMS employee
// record (Add Employee > Personal information). COSEC's (Matrix) dates are not
// used: HR's choice, 2026-12-25. An employee with none filled is not listed.

// Today in India as "YYYY-MM-DD" (Render's clock is UTC).
const todayInIndia = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

// Is "DD-MM-YYYY" a birthday on `iso` ("YYYY-MM-DD")? Someone born on
// 29 February has it on 28 February in other years.
export function isBirthday(dob, iso) {
  const m = /^(\d{2})-(\d{2})-\d{4}$/.exec(String(dob ?? "").trim());
  if (!m) return false;
  const [year, month, day] = iso.split("-");
  if (m[2] === month && m[1] === day) return true;
  const leap = new Date(Date.UTC(Number(year), 1, 29)).getUTCMonth() === 1;
  return !leap && m[1] === "29" && m[2] === "02" && month === "02" && day === "28";
}

// GET /api/employees/birthdays -> { date, employees: [{ employeeId, name,
// department, subDepartment }] }: active employees whose birthday is today,
// only the user's own department(s) when they are limited to some. The birth
// year is not sent.
export const todaysBirthdays = asyncHandler(async (req, res) => {
  const today = todayInIndia();
  const [profiles, scope] = await Promise.all([
    EmployeeProfile.find(
      {},
      { _id: 0, employeeId: 1, initialsNo: 1, name: 1, department: 1, subDepartment: 1, dob: 1, joiningDate: 1, exits: 1 }
    ).lean(),
    registerScope(req)
  ]);
  const ids = scope && new Set(scope.ids);
  const employees = profiles
    .filter((e) => isBirthday(e.dob, today))
    .filter((e) => !openExitOf(e) || isWorkingOn(e, today))
    .filter((e) => !scope || profileInScope(scope, ids, e))
    .map(({ employeeId, name, department, subDepartment }) => ({ employeeId, name, department, subDepartment }))
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json({ date: today, employees });
});
