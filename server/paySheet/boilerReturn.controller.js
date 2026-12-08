import { fetchPaySheet, monthPieces, scopePayRows, PaySheetError } from "./paySheet.controller.js";

// Pay Sheet > Boiler Return (Factories / Boiler Act audit data): for one
// calendar year, every employee paid in it, with BC365's card details and each
// month's Gross, Net, PF, PT, ESIC and IT deduction from Pay Sheet 1 (asked
// one month at a time, as the Pay Sheet pages do, so they share its cache).
// Present / absent / OT days are not in BC365, so they are not here.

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

// GET /api/paysheets/boiler-return?year=2026
// -> { year, months: ["2026-01", ...], employees: [{ empCode, name, gender, salaryType,
//      joiningDate, leftDate, months: { "2026-01": { gross, net, pf, pt, esic, it } } }] }
// months lists those already started (India time); an employee's month with
// no Pay Sheet row is left out of their months. Only the user's own Daily
// Register department, as on the Pay Sheet pages.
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

    const byCode = new Map();
    for (const row of myPay) {
      if (!row.empCode) continue; // "(No employee)" lines
      let employee = byCode.get(row.empCode);
      if (!employee) {
        const card = cardByCode.get(row.empCode) || {};
        employee = {
          empCode: row.empCode,
          name: card.name || row.employeeName || "",
          gender: card.gender || "",
          salaryType: card.salaryType || row.salaryType || "",
          joiningDate: card.joiningDate || "",
          leftDate: card.leftDate || "",
          months: {}
        };
        byCode.set(row.empCode, employee);
      }
      const month = (employee.months[row.month] ||= Object.fromEntries(Object.keys(AMOUNTS).map((k) => [k, 0])));
      for (const [key, field] of Object.entries(AMOUNTS)) month[key] = round(month[key] + (Number(row[field]) || 0));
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
