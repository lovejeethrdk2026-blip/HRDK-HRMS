import { useEffect, useState } from "react";
import { rupees, shareText } from "../utils/attendanceMarks";

// Attendance Register > Month summary: one row per employee for the picked
// month, from the same day rules as the day-by-day table
// (utils/attendanceMarks.js monthSummary). Saved marks win; a day nobody
// marked counts by its automatic mark.
//   summary: { lines, codes }   titles: mark code -> name (CL -> Casual Leave)
//   cuts: utils/loanCut.js loanCuts(), or null when loans are not shown
//   typed, onType(loanId, value): EMI amounts HR changed; canType: may change them
//   incentives: Map(id -> { amount, by }), or null when not shown
//   adjust: utils/payAdjust.js adjustmentsOf() (Add-on, Less-on columns), or null
//   onIncentive(id, amount): saves one; canIncentive: may change them
export default function MonthSummary({ summary, titles = {}, seeSalary, cuts = null, emis = [], typed = {}, onType, canType = false, incentives = null, adjust = null, onIncentive, canIncentive = false }) {
  const { lines, codes } = summary;
  const columns = [
    { key: "P", label: "P", title: "Present: marked P, or punched with no mark (working days)" },
    { key: "H/D", label: "H/D", title: "Half day" },
    { key: "OT", label: "OT", title: "Overtime days: paid double (1 + 1 extra day). Includes days typed in the month sheet's OT column." },
    { key: "A", label: "A", title: "Absent: marked A, or no punch and no mark" },
    ...codes.map((code) => ({ key: code, label: code, title: titles[code] || code })),
    { key: "WO", label: "Weekly off", title: "Weekly off not worked (paid)" },
    { key: "HO", label: "Holiday", title: "Company holiday not worked (paid)" }
  ];
  // OT typed in the month sheet's OT column counts as OT days too.
  const countOf = (line, key) => (line.counts[key] || 0) + (key === "OT" ? line.otAdded : 0);
  const sum = (pick) => lines.reduce((total, line) => total + (pick(line) || 0), 0);
  const emiOf = new Map(emis.map((r) => [r.loanId, r]));
  // What is really taken when the salary is less than the Less-ons (cuts), else the full amount.
  const lessonOf = (id) => cuts?.get(id)?.lessonCut ?? adjust?.get(id)?.lessonTotal ?? 0;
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
                  <th className="col-day-amount" title="Sum of the month's Day Salary: In Hand / Day × each day's paid share. Extra days (OT, off day worked) are paid without PF and ESIC cut.">Day Salary total</th>
                  {incentives && (
                    <th className="col-day-amount" title="Incentive for this month, typed by HR. No PF or ESIC is cut on it.">Incentive</th>
                  )}
                  {adjust && (
                    <>
                      <th className="col-day-amount" title="Set on Payroll > Add-on / Less-on. No PF or ESIC is cut on it.">Add-on</th>
                      <th className="col-day-amount" title="Set on Payroll > Add-on / Less-on. Never more than the salary.">Less-on</th>
                    </>
                  )}
                  {cuts && (
                    <>
                      <th className="col-day-amount" title="This month's EMI from Employee Loan. Never more than the salary: the rest stays on the loan.">Loan EMI</th>
                      <th className="col-day-amount" title="Day Salary total + Incentive + Add-on − Less-on − Loan EMI">Net salary</th>
                    </>
                  )}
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
                  <td key={c.key} className={`col-count${countOf(line, c.key) ? ` sum-${c.key === "A" ? "a" : "n"}` : " punch-empty"}`} title={c.key === "OT" && line.otAdded ? `${shareText(line.otAdded)} from the month sheet's OT column` : undefined}>
                    {show(countOf(line, c.key))}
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
                    <td className={`col-day-amount${line.inHand || line.amount ? "" : " punch-empty"}`}>
                      {line.inHand || line.amount ? rupees(line.amount) : "–"}
                      {line.extraAmount ? <small className="day-amount-sub">incl. extra days {rupees(line.extraAmount)}</small> : null}
                    </td>
                    {incentives && <IncentiveCell line={line} saved={incentives.get(line.id)} canEdit={canIncentive} onSave={onIncentive} />}
                    {adjust && <AdjustCells mine={adjust.get(line.id)} taken={lessonOf(line.id)} short={cuts?.get(line.id)?.lessonShort} />}
                    {cuts && <LoanCells line={line} cut={cuts.get(line.id)} emiOf={emiOf} typed={typed} onType={onType} canType={canType} />}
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
                  {show(sum((l) => countOf(l, c.key)))}
                </td>
              ))}
              <td className="col-count">{sum((l) => l.offWorked) || "–"}</td>
              <td className="col-count">{show(sum((l) => l.extra))}</td>
              <td className="col-count">{show(sum((l) => l.paid))}</td>
              {seeSalary && (
                <>
                  <td className="col-day-amount">{rupees(sum((l) => l.inHand))}</td>
                  <td className="col-day-amount">{rupees(sum((l) => l.amount))}</td>
                  {incentives && <td className="col-day-amount">{rupees(sum((l) => incentives.get(l.id)?.amount))}</td>}
                  {adjust && (
                    <>
                      <td className="col-day-amount">{rupees(sum((l) => adjust.get(l.id)?.addTotal))}</td>
                      <td className="col-day-amount">{rupees(sum((l) => lessonOf(l.id)))}</td>
                    </>
                  )}
                  {cuts && (
                    <>
                      <td className="col-day-amount">{rupees(sum((l) => cuts.get(l.id)?.cut))}</td>
                      <td className="col-day-amount">{rupees(sum((l) => cuts.get(l.id)?.net))}</td>
                    </>
                  )}
                </>
              )}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

// Add-on and Less-on of one employee, with what they are made of.
function AdjustCells({ mine, taken, short }) {
  const names = (list) => list.map((a) => `${a.name} ${rupees(a.amount)}`).join(", ");
  return (
    <>
      <td className={`col-day-amount${mine?.addTotal ? "" : " punch-empty"}`}>
        {mine?.addTotal ? rupees(mine.addTotal) : "–"}
        {mine?.addTotal ? <small className="day-amount-sub">{names(mine.addons)}</small> : null}
      </td>
      <td className={`col-day-amount${mine?.lessonTotal ? "" : " punch-empty"}`}>
        {mine?.lessonTotal ? rupees(taken) : "–"}
        {mine?.lessonTotal ? <small className="day-amount-sub">{names(mine.lessons)}</small> : null}
        {short ? <small className="day-amount-sub">{rupees(short)} not deducted: more than the salary</small> : null}
      </td>
    </>
  );
}

// Loan EMI and Net salary of one employee (one box per loan not recorded yet).
function LoanCells({ line, cut, emiOf, typed, onType, canType }) {
  const loans = cut?.loans || [];
  return (
    <>
      <td className={`col-day-amount${loans.length ? "" : " punch-empty"}`}>
        {loans.length === 0 && "–"}
        {loans.map((l) => (
          <div key={l.loanId}>
            {l.open && canType && cut.net !== null ? (
              <input
                className="loan-search loan-amount"
                type="number"
                min="0"
                max={emiOf.get(l.loanId)?.balance}
                step="1"
                aria-label={`Loan EMI of ${line.name || line.id}`}
                aria-invalid={l.bad || undefined}
                value={typed[l.loanId] ?? emiOf.get(l.loanId)?.amount ?? ""}
                onChange={(e) => onType(l.loanId, e.target.value)}
              />
            ) : (
              rupees(l.cut)
            )}
            <small className="day-amount-sub">
              {l.bad
                ? `Whole number, 0 to ${rupees(emiOf.get(l.loanId)?.balance || 0)}`
                : l.short
                  ? `only ${rupees(l.cut)} cut, ${rupees(l.short)} stays on the loan`
                  : l.open
                    ? `${emiOf.get(l.loanId)?.changed ? "changed EMI, " : ""}not recorded yet`
                    : l.status}
            </small>
          </div>
        ))}
      </td>
      <td className={`col-day-amount${cut && cut.net !== null ? "" : " punch-empty"}`}>{cut && cut.net !== null ? rupees(cut.net) : "–"}</td>
    </>
  );
}

// Incentive of one employee: saved on Enter or on leaving the box.
function IncentiveCell({ line, saved, canEdit, onSave }) {
  const amount = saved?.amount || 0;
  const [text, setText] = useState(amount ? String(amount) : "");
  useEffect(() => setText(amount ? String(amount) : ""), [amount]);
  const value = Number(text);
  const bad = !Number.isInteger(value) || value < 0 || value > 1000000;
  async function save() {
    if (bad || value === amount) return;
    if (!(await onSave(line.id, value))) setText(amount ? String(amount) : ""); // not saved: back to what is saved
  }
  return (
    <td className={`col-day-amount${amount || canEdit ? "" : " punch-empty"}`} title={saved?.by ? `Saved by ${saved.by}` : undefined}>
      {canEdit ? (
        <input
          className="loan-search loan-amount"
          type="number"
          min="0"
          max="1000000"
          step="1"
          placeholder="0"
          aria-label={`Incentive of ${line.name || line.id}`}
          aria-invalid={bad || undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      ) : amount ? (
        rupees(amount)
      ) : (
        "–"
      )}
      {bad && <small className="day-amount-sub">Not saved: whole number, 0 to 10,00,000</small>}
    </td>
  );
}
