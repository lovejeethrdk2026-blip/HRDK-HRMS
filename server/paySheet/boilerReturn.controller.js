import { fetchPaySheet, monthPieces, scopePayRows, PaySheetError } from "./paySheet.controller.js";
import { employeeMaster } from "../dailyRegister/attendanceCache.js";

// Pay Sheet > Boiler Return (Factories / Boiler Act audit data): for one
// calendar year, every employee who worked in it, with BC365's card details
// and each month's Gross, Net, PF, PT, ESIC and IT deduction from Pay Sheet 1
// (asked one month at a time, as the Pay Sheet pages do, so they share its
// cache). Department is COSEC's (the Daily Register's employee master; BC365
// has none), matched by the card's Initials No. = COSEC ID, so it is today's
// department. Present / absent / OT days are not in BC365, so they are not here.
// Pay Sheet's "(No Employee)" lines (reversal vouchers BC365 posted with no
// employee, e.g. SAL/2526/033 in March 2026) belong to nobody and are left out.

const round = (n) => Math.round(n * 100) / 100;

// Boiler Return column -> Pay Sheet 1 field. WAGES and SALARY rows of one
// month (an employee who moved between them) are added up.
const AMOUNTS = {
  gross: "totalEarnings",
  net: "netAmount",
  pf: "pfEmployee",
  pt: "professionalTax",
  esic: "esiEmployee",
  it: "tdsOnSalary"
};

const thisYear = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCFullYear();

// A real employee's code, not Pay Sheet's "(No Employee)" bucket.
const isEmployeeCode = (code) => Boolean(code) && !String(code).startsWith("(");

// Was this BC365 card employed at some point of the year, as far as the card
// tells? Active: joined by the year's end (a blank joining date can't tell).
// Inactive: left on or after the year's start, and not joined after its end.
function employedInYear(card, year) {
  const joined = card.joiningDate || "";
  if (card.status === "Active") return Boolean(joined) && joined <= `${year}-12-31`;
  return Boolean(card.leftDate) && card.leftDate >= `${year}-01-01` && (!joined || joined <= `${year}-12-31`);
}

// GET /api/paysheets/boiler-return?year=2026
// -> { year, months: ["2026-01", ...], employees: [{ empCode, name, gender, department,
//      salaryType, joiningDate, leftDate, months: { "2026-01": { gross, net, pf, pt, esic, it } } }] }
// Employees: everyone with a Pay Sheet row in the year, plus BC365 cards
// employed in it (employedInYear) with no pay posted yet, e.g. a November
// joiner before November's salary is booked. months lists those already
// started (India time); an employee's month with no Pay Sheet row is left out
// of their months. Only the user's own Daily Register department, as on the
// Pay Sheet pages.
async function getBoilerReturn(req, res) {
  const year = Number(req.query.year);
  if (!/^\d{4}$/.test(String(req.query.year ?? "")) || year < 2020 || year > thisYear()) {
    return res.status(400).json({ message: `year must be 2020-${thisYear()}` });
  }

  try {
    const pieces = monthPieces(`${year}-01-01`, `${year}-12-31`);
    const cards = await fetchPaySheet("employees", "", "");

    // A few months at a time, so BC365 is not hit with a whole year at once.
    const payRows = [];
    for (let i = 0; i < pieces.length; i += 4) {
      const batch = pieces.slice(i, i + 4);
      const parts = await Promise.all(batch.map(([from, to]) => fetchPaySheet(1, from, to)));
      parts.forEach((rows, j) => {
        const month = batch[j][0].slice(0, 7);
        for (const row of Array.isArray(rows) ? rows : []) payRows.push({ ...row, month });
      });
    }

    const [myCards, myPay] = await Promise.all([
      scopePayRows(req, Array.isArray(cards) ? cards : []),
      scopePayRows(req, payRows)
    ]);
    const cardByCode = new Map(myCards.map((card) => [card.empCode, card]));
    const cosec = await employeeMaster();

    const byCode = new Map();
    const entryFor = (empCode, row = {}) => {
      if (!byCode.has(empCode)) {
        const card = cardByCode.get(empCode) || {};
        const cosecId = String(card.initials ?? row.initials ?? "").trim();
        byCode.set(empCode, {
          empCode,
          name: card.name || row.employeeName || "",
          gender: card.gender || "",
          department: (cosecId && cosec.get(cosecId)?.department) || "",
          salaryType: card.salaryType || row.salaryType || "",
          joiningDate: card.joiningDate || "",
          leftDate: card.leftDate || "",
          months: {}
        });
      }
      return byCode.get(empCode);
    };
    for (const row of myPay) {
      if (!isEmployeeCode(row.empCode)) continue;
      const employee = entryFor(row.empCode, row);
      const month = (employee.months[row.month] ||= Object.fromEntries(Object.keys(AMOUNTS).map((k) => [k, 0])));
      for (const [key, field] of Object.entries(AMOUNTS)) month[key] = round(month[key] + (Number(row[field]) || 0));
    }

    for (const card of myCards) {
      if (isEmployeeCode(card.empCode) && !byCode.has(card.empCode) && employedInYear(card, year)) entryFor(card.empCode);
    }

    const employees = [...byCode.values()].sort((a, b) =>
      a.empCode.localeCompare(b.empCode, undefined, { numeric: true })
    );
    res.json({ year, months: pieces.map(([from]) => from.slice(0, 7)), employees });
  } catch (error) {
    res.status(error instanceof PaySheetError ? 502 : 500).json({ message: error.message });
  }
}

export { getBoilerReturn };
