import { monthText, rupees } from "../utils/loanText";

// Employee Loan > Dashboard: the totals of the office's Loan Dashboard sheet,
// and what is waiting for HR. Worked out from the loans the page already has.
// onGo(view, filter): opens that list.
export default function LoanDashboard({ requests, today, onGo }) {
  const thisMonth = today.slice(0, 7);
  const loans = requests.filter((r) => r.state);
  const given = loans.filter((r) => r.paidOn);
  const active = given.filter((r) => r.state.stage === "Running");
  const closed = given.filter((r) => r.state.stage === "Closed");
  const sum = (list, value) => list.reduce((total, r) => total + value(r), 0);
  const emiRows = given.flatMap((r) => r.state.schedule.filter((row) => row.type === "EMI" && row.month === thisMonth && row.status !== "Skipped"));
  const emiIn = emiRows.filter((row) => row.balance !== undefined);
  const plain = (list) => list.reduce((total, row) => total + row.amount, 0);

  const totals = [
    ["Balance still due", rupees(sum(active, (r) => r.state.balance)), true],
    ["Active loans", active.length],
    ["Closed loans", closed.length],
    ["Loans given in all", given.length],
    ["Total amount lent", rupees(sum(given, (r) => r.state.amount))],
    ["Paid back", rupees(sum(given, (r) => r.state.paid))],
    [`EMI of ${monthText(thisMonth)}`, rupees(plain(emiRows))],
    ["Recorded so far", rupees(plain(emiIn))],
    ["Staff with a previous loan outstanding", new Set(active.filter((r) => r.previousOutstanding).map((r) => r.employeeId)).size]
  ];
  const waiting = [
    ["Requests to approve or reject", requests.filter((r) => r.status === "Pending").length, "requests", "Pending"],
    ["Approved, loan form not complete", loans.filter((r) => r.state.stage === "To pay" && r.formMissing.length).length, "loans", "To pay"],
    ["Form complete, money not given", loans.filter((r) => r.state.stage === "To pay" && !r.formMissing.length).length, "loans", "To pay"],
    ["Loans with past EMIs not recorded", active.filter((r) => r.state.notRecorded.count).length, "loans", "Running"],
    ["Closed, security cheques not returned", closed.filter((r) => !r.formMissing.length && !r.chequesReturnedOn).length, "loans", "Closed"]
  ];

  return (
    <>
      <dl className="loan-dash">
        {totals.map(([label, value, main]) => (
          <div key={label} className={main ? "card is-main" : "card"}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <h2 className="loan-dash-title">Waiting for HR</h2>
      <ul className="card loan-waiting">
        {waiting.map(([label, count, view, filter]) => (
          <li key={label}>
            <button type="button" disabled={!count} onClick={() => onGo(view, filter)}>
              <span>{label}</span>
              <b>{count}</b>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
