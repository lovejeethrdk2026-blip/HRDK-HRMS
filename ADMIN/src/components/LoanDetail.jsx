import { useEffect, useState } from "react";
import api from "../api/axios";
import { loanState } from "@loanCalc";
import { useConfirm } from "./ConfirmDialog";
import LoanFormFields from "./LoanFormFields";
import { printLoanNoc } from "../utils/loanNoc";
import { printAdvanceLetter, printLoanForm } from "../utils/loanPrint";
import { dayText, EMI_PILL, errorText, monthText, rupees, STAGE_PILL, when } from "../utils/loanText";

// One approved loan (Employee Loan > Loans): what is left, the EMI schedule and
// what HR can record on it. The server works out the balance and the schedule
// (server/loan/loanCalc.js) and answers every save with the loan as it is now.

const dayOf = (at) => (at ? new Date(new Date(at).getTime() + 5.5 * 3600000).toISOString().slice(0, 10) : undefined);

// The money was given to the employee.
function PayoutForm({ loan, today, save, saving, onBack }) {
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState("Bank");
  const [reference, setReference] = useState("");
  const [startMonth, setStartMonth] = useState(loan.startMonth);
  return (
    <form
      className="loan-form"
      onSubmit={(e) => {
        e.preventDefault();
        save("post", "/payout", { date, mode, reference, startMonth });
      }}
    >
      <h3>Money given to employee</h3>
      <div className="loan-form-row">
        <label>
          Date
          <input className="dept-modal-input" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} required autoFocus />
        </label>
        <label>
          Paid by
          <select className="dept-modal-input" value={mode} onChange={(e) => setMode(e.target.value)}>
            {["Bank", "Cash", "Cheque"].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          UTR / cheque no.
          <input className="dept-modal-input" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
        </label>
        <label>
          First EMI month
          <input className="dept-modal-input" type="month" min={date.slice(0, 7)} value={startMonth} onChange={(e) => setStartMonth(e.target.value)} required />
        </label>
      </div>
      <FormButtons saving={saving} label={`Save ${rupees(loan.state.amount)} as given`} onBack={onBack} />
    </form>
  );
}

// A payment besides the monthly EMI.
function ExtraForm({ loan, today, save, saving, onBack }) {
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState("Cash");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  return (
    <form
      className="loan-form"
      onSubmit={(e) => {
        e.preventDefault();
        save("post", "/payments", { date, mode, amount: Number(amount), note });
      }}
    >
      <h3>Extra payment</h3>
      <div className="loan-form-row">
        <label>
          Amount (₹)
          <input className="dept-modal-input" type="number" min="1" max={loan.state.balance} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />
        </label>
        <label>
          Date
          <input className="dept-modal-input" type="date" min={loan.paidOn} max={today} value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          Paid by
          <select className="dept-modal-input" value={mode} onChange={(e) => setMode(e.target.value)}>
            {["Cash", "Bank", "Cheque", "Salary"].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          Note
          <input className="dept-modal-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
        </label>
      </div>
      <button type="button" className="loan-link" onClick={() => setAmount(String(loan.state.balance))}>
        Full balance {rupees(loan.state.balance)}
      </button>
      <FormButtons saving={saving} label="Save payment" onBack={onBack} />
    </form>
  );
}

function SkipForm({ month, save, saving, onBack }) {
  const [reason, setReason] = useState("");
  return (
    <form
      className="loan-form"
      onSubmit={(e) => {
        e.preventDefault();
        save("post", "/skips", { month, reason });
      }}
    >
      <h3>Skip EMI of {monthText(month)}</h3>
      <div className="loan-form-row">
        <label className="loan-form-wide">
          Why (the employee sees this)
          <input className="dept-modal-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} required autoFocus />
        </label>
      </div>
      <p className="loan-form-note">This EMI moves to the end of the loan.</p>
      <FormButtons saving={saving} label="Skip this EMI" onBack={onBack} />
    </form>
  );
}

// Another amount for one month's EMI. Shows where the loan then ends, worked
// out by the server's own calculation.
function ChangeEmiForm({ loan, month, today, save, saving, onBack }) {
  const s = loan.state;
  const now = s.schedule.find((r) => r.type === "EMI" && r.month === month)?.amount || 0;
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const value = Number(amount);
  const before = s.schedule.filter((r) => r.type === "EMI" && r.balance === undefined && r.month < month).reduce((sum, r) => sum + r.amount, 0);
  const max = s.balance - before;
  const good = amount !== "" && Number.isInteger(value) && value >= 1 && value <= max && value !== now;
  const after = good
    ? loanState({ ...loan, emiChanges: [...(loan.emiChanges || []).filter((c) => c.month !== month), { month, amount: value, reason: "" }] }, today.slice(0, 7))
    : null;
  const last = after?.schedule.filter((r) => r.type === "EMI").pop();
  return (
    <form
      className="loan-form"
      onSubmit={(e) => {
        e.preventDefault();
        save("post", "/emi-changes", { month, amount: value, reason });
      }}
    >
      <h3>Change EMI of {monthText(month)}</h3>
      <div className="loan-form-row">
        <label>
          New EMI (now {rupees(now)})
          <input className="dept-modal-input" type="number" min="1" max={max} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />
        </label>
        <label className="loan-form-wide">
          Why (the employee sees this)
          <input className="dept-modal-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} required />
        </label>
      </div>
      <p className="loan-form-note">
        {after
          ? `${rupees(value)} is cut in ${monthText(month)}, the other months stay as they are. The loan then ends in ${monthText(after.lastMonth)} with ${rupees(last.amount)}${after.lastMonth === s.lastMonth ? "" : ` (now ${monthText(s.lastMonth)})`}.`
          : `Only this month changes; the difference moves to the end of the loan. From ₹ 1 to ${rupees(max)}. For no EMI at all, use Skip.`}
      </p>
      <FormButtons saving={saving} label="Save new EMI" onBack={onBack} />
    </form>
  );
}

// Both security cheques given back; the loan is closed.
function ChequesForm({ loan, today, save, saving, onBack }) {
  const [date, setDate] = useState(today);
  return (
    <form
      className="loan-form"
      onSubmit={(e) => {
        e.preventDefault();
        save("post", "/cheques", { returnedOn: date });
      }}
    >
      <h3>Security cheques returned</h3>
      <div className="loan-form-row">
        <label>
          Date
          <input className="dept-modal-input" type="date" min={dayOf(loan.closedAt)} max={today} value={date} onChange={(e) => setDate(e.target.value)} required autoFocus />
        </label>
      </div>
      <p className="loan-form-note">Both the employee&apos;s and the guarantor&apos;s cheque. Print the NOC first so the employee can sign for them.</p>
      <FormButtons saving={saving} label="Save as returned" onBack={onBack} />
    </form>
  );
}

function FormButtons({ saving, label, onBack }) {
  return (
    <div className="loan-form-actions">
      <button type="button" className="btn" onClick={onBack} disabled={saving}>
        Back
      </button>
      <button type="submit" className="btn btn-primary" disabled={saving}>
        {saving ? "Saving…" : label}
      </button>
    </div>
  );
}

export default function LoanDetail({ loan, today, limits, canEdit, startWithForm = false, onChanged, onCancelLoan, onClose }) {
  const confirm = useConfirm();
  const [form, setForm] = useState(startWithForm ? { kind: "form" } : null); // { kind: "form" | "payout" | "extra" | "skip" | "change" | "cheques", month }
  const [details, setDetails] = useState(null); // { form, employee, previous } for the loan form and the prints
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const s = loan.state;
  const missing = loan.formMissing || [];

  // Again after every save (updatedAt), so the prints show what was just saved.
  useEffect(() => {
    if (!canEdit) return undefined;
    let current = true;
    api
      .get(`/loans/requests/${loan._id}/details`)
      .then(({ data }) => current && setDetails(data))
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [canEdit, loan._id, loan.updatedAt]);

  const print = (paper) => setError(paper(details, today) ? "" : "Allow pop-ups for this site to print.");

  useEffect(() => {
    const onKey = (e) => {
      // The "Are you sure?" box on top handles its own Escape.
      if (e.key === "Escape" && !saving && !document.querySelector(".confirm-backdrop, [role='alertdialog']")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  async function save(method, path, body) {
    setSaving(true);
    setError("");
    try {
      const { data } = await api.request({ method, url: `/loans/requests/${loan._id}${path}`, data: body });
      setForm(null);
      onChanged(data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(title, message, path) {
    if (await confirm({ title, message, confirmLabel: "Remove", danger: true })) save("delete", path);
  }

  const FormBox = { form: LoanFormFields, payout: PayoutForm, extra: ExtraForm, skip: SkipForm, change: ChangeEmiForm, cheques: ChequesForm }[form?.kind];

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <div className="modal-card dept-modal loan-detail" role="dialog" aria-modal="true" aria-labelledby="ld-title">
        <div className="loan-detail-head">
          <div>
            <h2 id="ld-title">{loan.name || loan.employeeId}</h2>
            <p>
              {loan.loanNo ? `${loan.loanNo} · ` : ""}ID {loan.employeeId}
              {loan.code ? ` · ${loan.code}` : ""}
              {loan.department ? ` · ${loan.department}` : ""}
            </p>
          </div>
          <span className={`pill ${STAGE_PILL[s.stage]}`}>{s.stage === "To pay" ? "Money not given" : s.stage}</span>
        </div>

        <div className="loan-detail-body">
          <dl className="loan-facts">
            <div>
              <dt>Loan</dt>
              <dd>{rupees(s.amount)}</dd>
            </div>
            <div>
              <dt>Paid back</dt>
              <dd>{rupees(s.paid)}</dd>
            </div>
            <div className="is-main">
              <dt>Balance</dt>
              <dd>{rupees(s.balance)}</dd>
            </div>
            <div>
              <dt>EMI</dt>
              <dd>{rupees(s.emi)}</dd>
            </div>
            <div>
              <dt>{s.stage === "Closed" ? "Closed on" : "Last EMI"}</dt>
              <dd>{s.stage === "Closed" ? when(loan.closedAt) : monthText(s.lastMonth)}</dd>
            </div>
          </dl>
          <p className="loan-detail-note">
            {loan.paidOn
              ? `Given on ${dayText(loan.paidOn)} by ${loan.paidMode}${loan.paidRef ? ` (${loan.paidRef})` : ""}.`
              : missing.length
                ? `Approved. Next: complete the loan form. Still blank: ${missing.join(", ")}.`
                : "Loan form complete. The EMIs start counting once you record that the money was given."}
            {loan.reason ? ` Reason: ${loan.reason}` : ""}
            {loan.chequesReturnedOn ? ` Security cheques returned on ${dayText(loan.chequesReturnedOn)}.` : ""}
          </p>

          {error && (
            <p className="dept-modal-error" role="alert">
              {error}
            </p>
          )}

          {canEdit && form?.kind !== "form" && (
            <div className="loan-detail-actions">
              <span className="loan-print-label">Print</span>
              <button type="button" className="btn" disabled={!details} onClick={() => print(printAdvanceLetter)}>
                Advance letter
              </button>
              <button type="button" className="btn" disabled={!details} onClick={() => print(printLoanForm)}>
                Loan form
              </button>
              {s.stage === "Closed" && (
                <button type="button" className="btn btn-primary" disabled={!details} title="No Dues & Cheque Return Certificate in English and Hindi" onClick={() => print(printLoanNoc)}>
                  NOC
                </button>
              )}
            </div>
          )}

          {form?.kind === "form" && !details ? (
            <p className="loan-form-note">Loading the loan form…</p>
          ) : FormBox ? (
            <FormBox details={details} limits={limits} key={form.kind + (form.month || "")} loan={loan} today={today} month={form.month} save={save} saving={saving} onBack={() => setForm(null)} />
          ) : (
            canEdit && (
              <div className="loan-detail-actions">
                {!loan.chequesReturnedOn && (
                  <button type="button" className={missing.length && s.stage === "To pay" ? "btn btn-primary" : "btn"} onClick={() => setForm({ kind: "form" })}>
                    {missing.length ? "Fill loan form" : "Edit loan form"}
                  </button>
                )}
                {s.stage === "To pay" && (
                  <>
                    {!missing.length && (
                      <button type="button" className="btn btn-primary" onClick={() => setForm({ kind: "payout" })}>
                        Record money given
                      </button>
                    )}
                    <button type="button" className="btn btn-danger-outline" onClick={() => onCancelLoan(loan)}>
                      Cancel loan
                    </button>
                  </>
                )}
                {s.stage === "Running" && (
                  <button type="button" className="btn btn-primary" onClick={() => setForm({ kind: "extra" })}>
                    Add extra payment
                  </button>
                )}
                {s.stage === "Closed" && details?.form?.employeeCheque?.number && !loan.chequesReturnedOn && (
                  <button type="button" className="btn btn-primary" onClick={() => setForm({ kind: "cheques" })}>
                    Cheques returned
                  </button>
                )}
                {loan.chequesReturnedOn && (
                  <button type="button" className="btn" disabled={saving} onClick={() => save("post", "/cheques", { returnedOn: "" })}>
                    Undo cheques returned
                  </button>
                )}
                {loan.paidOn && !loan.payments.length && (
                  <button
                    type="button"
                    className="btn"
                    disabled={saving}
                    onClick={() => remove("Remove the payout?", "Use this only if it was entered by mistake. Skipped months are cleared too.", "/payout")}
                  >
                    Undo money given
                  </button>
                )}
              </div>
            )
          )}

          <div className="table-scroll loan-schedule">
            <table className="people-table emp-list-table loan-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="loan-num">Amount</th>
                  <th>Status</th>
                  <th className="loan-num">Balance after</th>
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {s.schedule.map((r) => (
                  <tr key={r.paymentId || `${r.type}-${r.month}`}>
                    <td>
                      {monthText(r.month)}
                      {r.type === "Extra" && <small className="loan-asked">extra payment</small>}
                    </td>
                    <td className="loan-num">{r.status === "Skipped" ? "–" : rupees(r.amount)}</td>
                    <td>
                      <span className={`pill ${EMI_PILL[r.status]}`}>{r.status}</span>
                      {r.date && (
                        <small className="loan-asked">
                          {dayText(r.date)}, {r.mode}
                        </small>
                      )}
                      {r.note && (
                        <small className="loan-asked" title={r.note}>
                          {r.note}
                        </small>
                      )}
                    </td>
                    <td className="loan-num">{r.balance === undefined ? "–" : rupees(r.balance)}</td>
                    {canEdit && (
                      <td className="loan-actions">
                        {r.paymentId && !loan.chequesReturnedOn && (
                          <button
                            type="button"
                            className="loan-link"
                            disabled={saving}
                            onClick={() =>
                              remove("Remove this payment?", `${rupees(r.amount)} for ${monthText(r.month)} goes back on ${loan.name}'s balance.`, `/payments/${r.paymentId}`)
                            }
                          >
                            Remove
                          </button>
                        )}
                        {r.status === "Skipped" && (
                          <button type="button" className="loan-link" disabled={saving} onClick={() => save("delete", `/skips/${r.month}`)}>
                            Undo skip
                          </button>
                        )}
                        {s.stage === "Running" && r.balance === undefined && (
                          <button type="button" className="loan-link" disabled={saving} onClick={() => setForm({ kind: "change", month: r.month })}>
                            Change EMI
                          </button>
                        )}
                        {r.changed && (
                          <button type="button" className="loan-link" disabled={saving} onClick={() => save("delete", `/emi-changes/${r.month}`)}>
                            Undo change
                          </button>
                        )}
                        {s.stage === "Running" && r.balance === undefined && (
                          <button type="button" className="loan-link" disabled={saving} onClick={() => setForm({ kind: "skip", month: r.month })}>
                            Skip
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {loan.history?.length > 0 && (
            <details className="loan-history">
              <summary>Who did what ({loan.history.length})</summary>
              <ul>
                {[...loan.history].reverse().map((h, i) => (
                  <li key={i}>
                    <span>{h.text}</span>
                    <small>
                      {h.by || "–"}, {when(h.at)}
                    </small>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
