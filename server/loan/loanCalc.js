// Where an approved loan stands, worked out from its terms and what HR has
// recorded (no database here). No interest: the employee pays back exactly
// approvedAmount.
//
//   stage     "To pay"  approved, money not given yet
//             "Running" money given, balance left
//             "Closed"  fully paid back
//   schedule  one row per EMI month (and per extra payment), oldest first:
//             { month, type: "EMI" | "Extra", amount, status, balance, ... }
//             status: Paid, Part paid, Skipped, Not recorded (month over, HR has
//             recorded nothing), Due (this month), Upcoming.
//             balance: left after that row, on recorded rows only.
//             changed: true when HR changed that month's EMI (Change EMI).
//
// Months with nothing recorded are planned from the balance left, so a skipped,
// changed or part-paid EMI moves to the end and an extra payment ends the loan sooner.

export function addMonths(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Today in India, "YYYY-MM-DD".
export const todayIST = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export function loanState(loan, thisMonth = todayIST().slice(0, 7)) {
  if (loan.status !== "Approved") return null;
  const amount = Number(loan.approvedAmount) || 0;
  const emi = Math.max(Number(loan.approvedEmi) || 0, 1);
  const payments = loan.payments || [];
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  const balance = Math.max(amount - paid, 0);
  const stage = !loan.paidOn ? "To pay" : balance === 0 ? "Closed" : "Running";

  const emis = new Map(payments.filter((p) => p.kind === "EMI").map((p) => [p.month, p]));
  const skips = new Map((loan.skips || []).map((s) => [s.month, s]));
  const changes = new Map((loan.emiChanges || []).map((c) => [c.month, c]));
  const recorded = [...emis.keys(), ...skips.keys()].sort();
  const lastRecorded = recorded[recorded.length - 1] || "";

  const rows = [];
  let left = balance; // still to be planned
  for (let month = loan.startMonth; month && (left > 0 || month <= lastRecorded); month = addMonths(month, 1)) {
    const payment = emis.get(month);
    const skip = skips.get(month);
    const change = changes.get(month);
    if (payment) {
      rows.push({
        type: "EMI",
        month,
        amount: payment.amount,
        status: "Paid",
        paymentId: String(payment._id || ""),
        date: payment.date,
        mode: payment.mode,
        note: payment.note || change?.reason || ""
      });
    } else if (skip) {
      rows.push({ type: "EMI", month, amount: 0, status: "Skipped", note: skip.reason || "" });
    } else if (left > 0) {
      const due = Math.min(change?.amount ?? emi, left);
      left -= due;
      rows.push({ type: "EMI", month, amount: due, status: month < thisMonth ? "Not recorded" : month === thisMonth ? "Due" : "Upcoming", ...(change && { note: change.reason, changed: true }) });
    }
  }
  for (const p of payments.filter((x) => x.kind === "Extra")) {
    rows.push({ type: "Extra", month: p.date.slice(0, 7), amount: p.amount, status: "Paid", paymentId: String(p._id || ""), date: p.date, mode: p.mode, note: p.note || "" });
  }
  // By month; in one month the EMI comes before extra payments.
  rows.sort((a, b) => a.month.localeCompare(b.month) || a.type.localeCompare(b.type) || (a.date || "").localeCompare(b.date || ""));

  let running = amount;
  for (const row of rows) {
    if (row.status !== "Paid" && row.status !== "Skipped") continue;
    running -= row.amount;
    row.balance = running;
    if (row.type === "EMI" && row.status === "Paid" && row.amount < emi && running > 0) row.status = "Part paid";
  }

  const open = rows.filter((r) => ["Not recorded", "Due", "Upcoming"].includes(r.status));
  const missed = loan.paidOn ? open.filter((r) => r.status === "Not recorded") : [];
  return {
    stage,
    amount,
    emi,
    paid,
    balance,
    emisPaid: emis.size,
    emisLeft: open.length,
    nextMonth: open[0]?.month || "",
    lastMonth: rows[rows.length - 1]?.month || "",
    notRecorded: { count: missed.length, amount: missed.reduce((sum, r) => sum + r.amount, 0) },
    schedule: rows
  };
}
