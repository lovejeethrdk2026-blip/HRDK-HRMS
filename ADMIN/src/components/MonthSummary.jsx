import { rupees, shareText } from "../utils/attendanceMarks";

// Attendance Register > Month summary: one row per employee for the picked
// month, from the same day rules as the day-by-day table
// (utils/attendanceMarks.js monthSummary). Saved marks win; a day nobody
// marked counts by its automatic mark.
//   summary: { lines, codes }   titles: mark code -> name (CL -> Casual Leave)
export default function MonthSummary({ summary, titles = {}, seeSalary }) {
  const { lines, codes } = summary;
  const columns = [
    { key: "P", label: "P", title: "Present: marked P, or punched with no mark (working days)" },
    { key: "H/D", label: "H/D", title: "Half day" },
    { key: "OT", label: "OT", title: "Overtime days: paid double (1 + 1 extra day)" },
    { key: "A", label: "A", title: "Absent: marked A, or no punch and no mark" },
    ...codes.map((code) => ({ key: code, label: code, title: titles[code] || code })),
    { key: "WO", label: "Weekly off", title: "Weekly off not worked (paid)" },
    { key: "HO", label: "Holiday", title: "Company holiday not worked (paid)" }
  ];
  const sum = (pick) => lines.reduce((total, line) => total + (pick(line) || 0), 0);
  const show = (n) => (n ? shareText(Math.round(n * 2) / 2) : "–");

  return (
    <div className="card card-table">
      <div className="table-scroll">
        <table className="att-table att-simple ar-table ar-summary">
          <thead>
            <tr>
              <th className="col-emp">Employee ID</th>
              <th className="col-name">Name</th>
              <th className="col-name">Department</th>
              <th className="col-name" title="COSEC Section (sub-department)">Section</th>
              <th className="col-status">Status</th>
              <th className="col-count" title="Days in the register for this month (up to today; a left employee up to the leaving date)">Days</th>
              {columns.map((c) => (
                <th key={c.key} className="col-count" title={c.title}>
                  {c.label}
                </th>
              ))}
              <th className="col-count" title="Weekly off or holiday worked (P or H/D): paid 1 + 1 extra day (H/D 1 + ½)">Off day worked</th>
              <th className="col-count" title="Extra days paid for weekly off / holiday worked and for OT days">Extra days</th>
              <th className="col-count" title="Days paid: P 1, H/D ½, OT 2, A 0, leave as its type pays, weekly off and holiday 1, off day worked 1 + extra">
                Paid days
              </th>
              {seeSalary && (
                <>
                  <th
                    className="col-day-amount"
                    title="Monthly in hand from the employee master (salary split, before income tax), on the month's last day. A raise during the month shows the old pay below; days before its effective date are paid at the old pay."
                  >
                    In Hand / Month
                  </th>
                  <th className="col-day-amount" title="Sum of the month's Day Salary: In Hand / Day × each day's paid share">Day Salary total</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id}>
                <td className="col-emp">{line.id}</td>
                <td className="col-name">{line.name || "–"}</td>
                <td className="col-name">{line.department || "–"}</td>
                <td className="col-name">{line.section || "–"}</td>
                <td className="col-status">
                  <span className={`pill ${line.status === "Inactive" ? "pill-left" : "pill-good"}`}>{line.status}</span>
                </td>
                <td className="col-count">{line.days}</td>
                {columns.map((c) => (
                  <td key={c.key} className={`col-count${line.counts[c.key] ? ` sum-${c.key === "A" ? "a" : "n"}` : " punch-empty"}`}>
                    {show(line.counts[c.key])}
                  </td>
                ))}
                <td className={`col-count${line.offWorked ? " sum-extra" : " punch-empty"}`}>{line.offWorked || "–"}</td>
                <td className={`col-count${line.extra ? " sum-extra" : " punch-empty"}`}>{show(line.extra)}</td>
                <td className="col-count sum-paid">{show(line.paid)}</td>
                {seeSalary && (
                  <>
                    <td
                      className={`col-day-amount${line.inHand ? "" : " punch-empty"}`}
                      title={line.inHandBefore ? `Pay changed this month: ${rupees(line.inHandBefore)} before, ${rupees(line.inHand)} after; each day is paid at its own day's pay` : undefined}
                    >
                      {line.inHand ? rupees(line.inHand) : "–"}
                      {line.inHandBefore ? <small className="day-amount-sub">was {rupees(line.inHandBefore)}</small> : null}
                    </td>
                    <td className={`col-day-amount${line.inHand || line.amount ? "" : " punch-empty"}`}>{line.inHand || line.amount ? rupees(line.amount) : "–"}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="ar-total-row">
              <td colSpan={5}>
                Total, {lines.length} {lines.length === 1 ? "employee" : "employees"}
              </td>
              <td className="col-count">{sum((l) => l.days)}</td>
              {columns.map((c) => (
                <td key={c.key} className="col-count">
                  {show(sum((l) => l.counts[c.key]))}
                </td>
              ))}
              <td className="col-count">{sum((l) => l.offWorked) || "–"}</td>
              <td className="col-count">{show(sum((l) => l.extra))}</td>
              <td className="col-count">{show(sum((l) => l.paid))}</td>
              {seeSalary && (
                <>
                  <td className="col-day-amount">{rupees(sum((l) => l.inHand))}</td>
                  <td className="col-day-amount">{rupees(sum((l) => l.amount))}</td>
                </>
              )}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
