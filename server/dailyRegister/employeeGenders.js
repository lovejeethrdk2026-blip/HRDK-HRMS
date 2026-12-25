import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { memo } from "../utils/memo.js";

// Each employee's gender for the register rows (Dashboard's Male / Female
// filter), from the HRMS employee records only (Employees page), joined by
// Initials No. = COSEC ID. COSEC's (Matrix) own gender is not used: HR's
// choice, 2026-12-25.
// Kept 5 minutes in memory; an employee save empties it.

// Map(COSEC ID -> "Male" | "Female" | "Other"); no entry when not known.
export function employeeGenders() {
  return memo(
    "employees",
    "employeeGenders",
    5 * 60 * 1000,
    async () => {
      const profiles = await EmployeeProfile.find({}, { _id: 0, initialsNo: 1, gender: 1 }).lean();
      const genders = new Map();
      for (const row of profiles) {
        const cosecId = String(row.initialsNo ?? "").trim();
        if (cosecId && row.gender) genders.set(cosecId, row.gender);
      }
      return genders;
    },
    { keepOld: true }
  );
}
