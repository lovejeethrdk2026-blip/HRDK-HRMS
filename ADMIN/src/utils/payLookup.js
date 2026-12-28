import { employeeOn, salaryOn } from "@salary";
import { isoFromDisplay } from "./attendanceMarks";

// Shared by the Attendance Register and Monthly Salary pages.

// The mark a row shows: the saved one, else A for a day with no punch
// (Absent: not on leave, weekly off or holiday). Punches arriving later drop
// the automatic A.
export const markShown = (saved, kind) => saved?.mark ?? (kind === "Absent" ? "A" : "");

// payOf(id, "DD-MM-YYYY") -> { ctc, inHand, extraBase, parts } a month, or undefined
// (extraBase: in hand with the employee's PF and ESIC added back, what extra
// days are paid from; parts: what the in hand is made of): the pay
// the employee was on THAT day, from their pay history (Salary revisions,
// Bulk increment), so days before a raise's effective date use the old pay
// and days from it the new one. profiles: COSEC ID (Initials No.) -> employee
// master record. Worked out once per employee, month and pay in force.
export function payLookup(profiles) {
  const cache = new Map();
  return (id, display) => {
    const employee = profiles.get(String(id).trim());
    if (!employee) return undefined;
    const iso = isoFromDisplay(display);
    const on = employeeOn(employee, iso);
    const key = [employee.employeeId, iso.slice(0, 7), on.monthlyCtc, on.pfApplicable, on.esicApplicable, on.payVersion, on.state].join("|");
    if (!cache.has(key)) {
      const split = salaryOn(employee, iso);
      const ctc = Number(split.monthlyCtc);
      const inHand = Number(split.inHand) || 0;
      const n = (key) => Number(split[key]) || 0;
      const parts = {
        basic: n("basic"),
        hra: n("hra"),
        special: n("specialAllowance"),
        bonus: n("statutoryBonus"),
        pf: n("pfEmployee"),
        esic: n("esicEmployee"),
        pt: n("professionalTax")
      };
      cache.set(key, ctc > 0 ? { ctc, inHand, extraBase: inHand + parts.pf + parts.esic, parts } : undefined);
    }
    return cache.get(key);
  };
}
