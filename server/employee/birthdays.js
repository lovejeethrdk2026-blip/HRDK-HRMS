import EmployeeProfile from "./models/EmployeeProfile.js";
import CosecEmployee from "../dailyRegister/models/CosecEmployee.js";
import { registerScope, profileInScope } from "../dailyRegister/registerScope.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { memo } from "../utils/memo.js";
import { isWorkingOn, openExitOf } from "../utils/salaryFormulas.js";

// Dashboard > Today's birthdays. An employee's date of birth is the one on
// their HRMS record (Add Employee > Personal information); while that is blank,
// the COSEC (Matrix) employee master's, joined by Initials No. = COSEC ID.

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

// Map(COSEC ID -> "DD-MM-YYYY") from the COSEC master, kept 30 minutes.
const cosecBirthDates = () =>
  memo(
    "cosec",
    "birthDates",
    30 * 60 * 1000,
    async () => {
      const rows = await CosecEmployee.find({ dob: { $nin: ["", null] } }, { _id: 0, employeeId: 1, dob: 1 }).lean();
      return new Map(rows.map((row) => [String(row.employeeId), row.dob]));
    },
    { keepOld: true }
  );

// GET /api/employees/birthdays -> { date, employees: [{ employeeId, name,
// department, subDepartment }] }: active employees whose birthday is today,
// only the user's own department(s) when they are limited to some. The birth
// year is not sent.
export const todaysBirthdays = asyncHandler(async (req, res) => {
  const today = todayInIndia();
  const [profiles, cosec, scope] = await Promise.all([
    EmployeeProfile.find(
      {},
      { _id: 0, employeeId: 1, initialsNo: 1, name: 1, department: 1, subDepartment: 1, dob: 1, joiningDate: 1, exits: 1 }
    ).lean(),
    cosecBirthDates(),
    registerScope(req)
  ]);
  const ids = scope && new Set(scope.ids);
  const employees = profiles
    .filter((e) => isBirthday(e.dob || cosec.get(String(e.initialsNo ?? "").trim()), today))
    .filter((e) => !openExitOf(e) || isWorkingOn(e, today))
    .filter((e) => !scope || profileInScope(scope, ids, e))
    .map(({ employeeId, name, department, subDepartment }) => ({ employeeId, name, department, subDepartment }))
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json({ date: today, employees });
});
