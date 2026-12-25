import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import Employee from "./models/Employee.js";
import { memo } from "../utils/memo.js";

// Each employee's gender for the register rows (Dashboard's Male / Female
// filter): the HRMS record's (Add Employee), joined by Initials No. = COSEC ID,
// else the COSEC master copy's "M" / "F" ("N" there means not set).
// Kept 5 minutes in memory; an employee save empties it.

const COSEC_GENDER = { M: "Male", F: "Female" };

// Map(COSEC ID -> "Male" | "Female" | "Other"); no entry when not known.
export function employeeGenders() {
  return memo(
    "employees",
    "employeeGenders",
    5 * 60 * 1000,
    async () => {
      const [cosec, profiles] = await Promise.all([
        // Not in the Employee schema, but on the rows copied from COSEC.
        Employee.find({}, { _id: 0, employeeId: 1, gender: 1 }).lean(),
        EmployeeProfile.find({}, { _id: 0, initialsNo: 1, gender: 1 }).lean()
      ]);
      const genders = new Map();
      for (const row of cosec) {
        if (COSEC_GENDER[row.gender]) genders.set(String(row.employeeId), COSEC_GENDER[row.gender]);
      }
      for (const row of profiles) {
        const cosecId = String(row.initialsNo ?? "").trim();
        if (cosecId && row.gender) genders.set(cosecId, row.gender);
      }
      return genders;
    },
    { keepOld: true }
  );
}
