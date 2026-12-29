// Checks the salary rows the Monthly Salary page sends before they are saved
// (salary.route.js): the sums add up, and incentive, Add-ons, Less-ons and loan
// EMI are the ones HRMS has now. A page left open while someone changed one of
// them would otherwise save old figures.
//   cardOf:     Map(COSEC ID -> employee card)
//   incentives: [{ employeeId, amount }], amounts: [{ employeeId, code, amount }] of the month
//   loans:      Map(COSEC ID -> { cut, open })
// -> { rows } ready to save, or { problem } to show.

const MAX_ROWS = 5000;
const DAYS = ["paidDays", "extraDays", "otAdded", "offWorked"];
const EARNED = ["basic", "hra", "special", "bonus", "other", "ot", "incentive"];
const CUT = ["pf", "esic", "pt"];
const REST = ["inHand", "inHandBefore", "gross", "deductions", "lessonShort", "loan"];
// Up to half a rupee that HR's own Pay Formulas leave over is not shown as
// "Other" on the page, and every part is rounded to the paisa.
const CLOSE = 0.6;

const paisa = (n) => Math.round(n * 100) / 100;
const text = (value) => String(value ?? "").trim().slice(0, 200);
const near = (a, b) => Math.abs(a - b) <= CLOSE;
const sumOf = (list, key) => list.reduce((sum, item) => sum + item[key], 0);

const byEmployee = (list) => {
  const map = new Map();
  for (const item of list) map.set(item.employeeId, [...(map.get(item.employeeId) || []), item]);
  return map;
};
// The same components with the same amounts, in any order.
const signature = (list) => list.map((a) => `${a.code}:${a.amount}`).sort().join("|");

export function checkRows(sent, { cardOf, incentives, amounts, loans }) {
  if (!Array.isArray(sent) || !sent.length) return { problem: "There is no salary to save" };
  if (sent.length > MAX_ROWS) return { problem: "Too many employees at once" };
  const incentiveOf = new Map(incentives.map((i) => [i.employeeId, i.amount]));
  const amountsOf = byEmployee(amounts);
  const seen = new Set();
  const rows = [];
  const open = [];

  for (const item of sent) {
    const employeeId = text(item?.employeeId);
    const who = `${text(item?.name) || employeeId} (${employeeId})`;
    if (!cardOf.has(employeeId)) return { problem: `${who} has no employee card in HRMS` };
    if (seen.has(employeeId)) return { problem: `${who} is in the list twice` };
    seen.add(employeeId);

    const row = { employeeId, name: text(item.name), department: text(item.department), section: text(item.section), status: text(item.status), known: item.known === true };
    for (const key of [...DAYS, ...EARNED, ...CUT, ...REST]) {
      const n = Number(item[key] ?? 0);
      // Only "Other" may take money off (HR's own Pay Formulas).
      if (!Number.isFinite(n) || (n < 0 && key !== "other")) return { problem: `${who}: ${key} is not an amount` };
      row[key] = paisa(n);
    }
    row.counts = (Array.isArray(item.counts) ? item.counts : []).map((c) => ({ code: text(c?.code), days: Number(c?.days) || 0 }));
    row.addons = (Array.isArray(item.addons) ? item.addons : []).map((a) => ({ code: text(a?.code), name: text(a?.name), amount: Number(a?.amount) }));
    row.lessons = (Array.isArray(item.lessons) ? item.lessons : []).map((l) => ({ code: text(l?.code), name: text(l?.name), amount: Number(l?.amount), cut: Number(l?.cut) }));
    if (row.lessons.some((l) => !(l.cut >= 0 && l.cut <= l.amount))) return { problem: `${who}: a Less-on is more than its amount` };

    const loan = loans.get(employeeId);
    if (loan?.open) open.push(who);
    const changed =
      (row.incentive !== (incentiveOf.get(employeeId) || 0) && "incentive") ||
      (signature([...row.addons, ...row.lessons]) !== signature(amountsOf.get(employeeId) || []) && "Add-on / Less-on") ||
      (!loan?.open && !near(row.loan, loan?.cut || 0) && "loan EMI");
    if (changed) return { problem: `The ${changed} of ${who} was just changed. Reload the page and check the salary again.` };

    if (row.known) {
      row.net = paisa(Number(item.net));
      const gross = EARNED.reduce((sum, key) => sum + row[key], 0) + sumOf(row.addons, "amount");
      const deductions = CUT.reduce((sum, key) => sum + row[key], 0) + sumOf(row.lessons, "cut") + row.loan;
      if (item.net == null || !Number.isFinite(row.net) || !near(gross, row.gross) || !near(deductions, row.deductions) || !near(row.gross - row.deductions, row.net)) {
        return { problem: `The salary of ${who} does not add up, so nothing was saved` };
      }
    } else {
      row.net = null;
    }
    rows.push(row);
  }
  if (open.length) {
    return { problem: `Record or skip the loan EMI first (Attendance Register > Month summary): ${open.slice(0, 5).join(", ")}${open.length > 5 ? ` and ${open.length - 5} more` : ""}` };
  }
  return { rows };
}
