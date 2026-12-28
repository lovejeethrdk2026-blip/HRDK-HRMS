// Attendance Register > Month summary: net salary = Day Salary total +
// incentive + Add-ons - Less-ons - the month's loan EMI. Worked out in HRMS only (no BC365).
//   lines: monthSummary()'s lines
//   emis:  rows of GET /api/loans/emis for the same month (employeeId = COSEC ID)
//   typed: loanId -> amount HR typed instead of the EMI
//   incentives: Map(COSEC ID -> { amount }); no PF or ESIC is cut on it
//   adjust: utils/payAdjust.js adjustmentsOf(); no PF or ESIC on Add-ons either
// -> Map(line id -> { loans: [{ loanId, status, open, cut, short, bad }], cut, net,
//                     lessons: [{ code, name, amount, cut }], lessonCut, lessonShort })
//   Less-ons are taken before an EMI not recorded yet, and only as far as the
//   pay goes: lessonShort is what could not be taken (HR adds it to a later month).
//   An EMI already recorded counts as recorded; a skipped one is 0. One not
//   recorded yet is cut only as far as the salary and incentive go (whole rupees), so net is
//   never below 0 because of it; the rest stays on the loan (short).
//   net is null when the employee's salary is not known.
const isOpen = (status) => ["Not recorded", "Due", "Upcoming"].includes(status);

export function loanCuts(lines, emis, typed = {}, incentives = new Map(), adjust = new Map()) {
  const byEmployee = new Map();
  for (const emi of emis) {
    const id = String(emi.employeeId);
    if (!byEmployee.has(id)) byEmployee.set(id, []);
    byEmployee.get(id).push(emi);
  }
  const result = new Map();
  for (const line of lines) {
    const rows = byEmployee.get(line.id) || [];
    const known = Boolean(line.inHand || line.amount);
    const { addTotal = 0, lessons: wantedLessons = [] } = adjust.get(line.id) || {};
    const earned = line.amount + (incentives.get(line.id)?.amount || 0) + addTotal;
    const recorded = rows.filter((r) => !isOpen(r.status)).reduce((sum, r) => sum + r.amount, 0);
    let left = Math.max(Math.floor(earned - recorded), 0);
    const lessons = wantedLessons.map((l) => {
      const taken = known ? Math.min(l.amount, left) : 0;
      left -= taken;
      return { ...l, cut: taken };
    });
    const lessonCut = lessons.reduce((sum, l) => sum + l.cut, 0);
    const lessonShort = known ? lessons.reduce((sum, l) => sum + l.amount - l.cut, 0) : 0;
    const loans = rows.map((r) => {
      if (!isOpen(r.status)) return { loanId: r.loanId, status: r.status, open: false, cut: r.amount, short: 0, bad: false };
      const wanted = Number(typed[r.loanId] ?? r.amount);
      const bad = !Number.isInteger(wanted) || wanted < 0 || wanted > r.balance;
      const cut = bad || !known ? 0 : Math.min(wanted, left);
      left -= cut;
      return { loanId: r.loanId, status: r.status, open: true, cut, short: bad || !known ? 0 : wanted - cut, bad };
    });
    const cut = loans.reduce((sum, l) => sum + l.cut, 0);
    result.set(line.id, { loans, cut, lessons, lessonCut, lessonShort, net: known ? earned - lessonCut - cut : null });
  }
  return result;
}
