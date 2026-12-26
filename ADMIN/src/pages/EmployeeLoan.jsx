import { useEffect, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useLive } from "../api/live";
import LoanDetail from "../components/LoanDetail";
import LoanMonthEmis from "../components/LoanMonthEmis";
import LoanDashboard from "../components/LoanDashboard";
import LoanRegister from "../components/LoanRegister";
import { printAdvanceLetter } from "../utils/loanPrint";
import { errorText, monthText, rupees, STAGE_PILL, when } from "../utils/loanText";

// Employee Loan (its own top menu). The flow: the employee asks in the app; HR
// prints the advance letter, approves, fills the loan form (final amount,
// guarantor, cheques), gives the money, records the EMIs, and prints the NOC
// once nothing is left. Views:
//   Dashboard    totals, and what is waiting for HR (LoanDashboard.jsx).
//   Requests     what employees send from the app. HR approves (amount, months
//                and first EMI month can be changed), rejects with a reason the
//                employee sees, or cancels.
//   Loans        approved loans: fill the loan form, record the money given, see the balance and
//                schedule, skip a month, add an extra payment (LoanDetail.jsx).
//   Monthly EMI  record a month's EMIs together (LoanMonthEmis.jsx).
//   Register     the Staff Loan Register, on screen and as Excel (LoanRegister.jsx);
//                only for those who may approve, as it shows bank details.
// Balances are HRMS's own: no BC365, no interest. Server: server/loan
// (/api/loans); the app's side is /api/me/loans.
// (Employee Loan > Loans (BC365), the menu's other item, is the balances
// read from BC365 G/L 1602.)

const STATUSES = ["Pending", "Approved", "Rejected", "Cancelled"];
const PILL = { Pending: "pill-warn", Approved: "pill-good", Rejected: "pill-left", Cancelled: "pill-muted" };
const VIEWS = [
  ["dashboard", "Dashboard"],
  ["requests", "Requests"],
  ["loans", "Loans"],
  ["emis", "Monthly EMI"],
  ["register", "Register"]
];
const STAGES = ["To pay", "Running", "Closed"];
const STAGE_WORD = { "To pay": "Money not given" };

// Approve: HR may change the amount and months; EMI follows (rounded up).
function ApproveDialog({ loan, limits, nextMonth, onDone, onClose }) {
  const [amount, setAmount] = useState(String(loan.amount));
  const [months, setMonths] = useState(String(loan.months));
  const [startMonth, setStartMonth] = useState(nextMonth);
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const a = Number(amount);
  const m = Number(months);
  const emi = a > 0 && m > 0 ? Math.ceil(a / m) : 0;

  async function submit(e) {
    e.preventDefault();
    if (!Number.isInteger(a) || a < limits.minAmount || a > limits.maxAmount) {
      return setError(`Amount: a whole number from ${rupees(limits.minAmount)} to ${rupees(limits.maxAmount)}`);
    }
    if (!Number.isInteger(m) || m < 1 || m > limits.maxMonths) return setError(`Months: 1 to ${limits.maxMonths}`);
    if (!startMonth) return setError("Pick the first EMI month");
    setSaving(true);
    setError("");
    try {
      await api.post(`/loans/requests/${loan._id}/decision`, { status: "Approved", amount: a, months: m, startMonth, remarks });
      onDone(`Loan of ${rupees(a)} approved for ${loan.name}. Now fill the loan form.`, loan._id);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card dept-modal loan-modal" role="dialog" aria-modal="true" aria-labelledby="la-title" onSubmit={submit}>
        <h2 id="la-title" className="dept-modal-title">
          Approve loan for {loan.name}
        </h2>
        <p className="cp-note">
          Asked for {rupees(loan.amount)} over {loan.months} month{loan.months === 1 ? "" : "s"}. You can change it here, and again in the loan form.
        </p>
        <div className="loan-fields">
          <div>
            <label className="dept-modal-label" htmlFor="la-amount">
              Amount (₹)
            </label>
            <input id="la-amount" className="dept-modal-input" type="number" min={limits.minAmount} max={limits.maxAmount} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </div>
          <div>
            <label className="dept-modal-label" htmlFor="la-months">
              Months
            </label>
            <input id="la-months" className="dept-modal-input" type="number" min="1" max={limits.maxMonths} step="1" value={months} onChange={(e) => setMonths(e.target.value)} />
          </div>
          <div>
            <label className="dept-modal-label" htmlFor="la-start">
              First EMI month
            </label>
            <input id="la-start" className="dept-modal-input" type="month" value={startMonth} onChange={(e) => setStartMonth(e.target.value)} />
          </div>
        </div>
        <p className="loan-emi">
          EMI <b>{emi ? rupees(emi) : "–"}</b> a month{emi && m > 1 && a - emi * (m - 1) !== emi ? ` (last EMI ${rupees(a - emi * (m - 1))})` : ""}
        </p>
        <label className="dept-modal-label" htmlFor="la-remarks">
          Note to the employee (optional)
        </label>
        <input id="la-remarks" className="dept-modal-input" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Amount reduced to 2 months' salary" />
        {error && (
          <p className="dept-modal-error" role="alert">
            {error}
          </p>
        )}
        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Approve"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Reject (reason required, the employee sees it) or cancel (note optional).
function NoteDialog({ loan, mode, onDone, onClose }) {
  const reject = mode === "reject";
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    if (reject && !remarks.trim()) return setError("Write why; the employee sees it in the app");
    setSaving(true);
    setError("");
    try {
      if (reject) await api.post(`/loans/requests/${loan._id}/decision`, { status: "Rejected", remarks: remarks.trim() });
      else await api.post(`/loans/requests/${loan._id}/cancel`, { remarks: remarks.trim() });
      onDone(`${loan.name}'s loan request ${reject ? "rejected" : "cancelled"}.`);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card dept-modal loan-modal" role="dialog" aria-modal="true" aria-labelledby="ln-title" onSubmit={submit}>
        <h2 id="ln-title" className="dept-modal-title">
          {reject ? "Reject" : "Cancel"} {loan.name}&apos;s loan request?
        </h2>
        <p className="cp-note">
          {rupees(loan.approvedAmount ?? loan.amount)} over {loan.approvedMonths ?? loan.months} month
          {(loan.approvedMonths ?? loan.months) === 1 ? "" : "s"}. The employee sees this in the app.
        </p>
        <label className="dept-modal-label" htmlFor="ln-remarks">
          {reject ? "Why not approved" : "Note (optional)"}
        </label>
        <input id="ln-remarks" className="dept-modal-input" value={remarks} onChange={(e) => setRemarks(e.target.value)} autoFocus />
        {error && (
          <p className="dept-modal-error" role="alert">
            {error}
          </p>
        )}
        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            Back
          </button>
          <button type="submit" className="btn btn-danger" disabled={saving}>
            {saving ? "Saving…" : reject ? "Reject" : "Cancel loan"}
          </button>
        </div>
      </form>
    </div>
  );
}

function LoansTable({ loans, onOpen }) {
  if (!loans.length) {
    return (
      <div className="card">
        <p className="state-panel">No loans here. Approved requests show under Money not given first.</p>
      </div>
    );
  }
  return (
    <div className="card emp-list-card">
      <div className="table-scroll emp-list-scroll">
        <table className="people-table emp-list-table loan-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Department</th>
              <th className="loan-num">Loan</th>
              <th className="loan-num">EMI</th>
              <th className="loan-num">Paid back</th>
              <th className="loan-num">Balance</th>
              <th>Next EMI</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {loans.map((r) => {
              const s = r.state;
              return (
                <tr key={r._id}>
                  <td>
                    <span className="loan-who">
                      <b>{r.name || "–"}</b>
                      <small>
                        {r.loanNo ? `${r.loanNo} · ` : ""}ID {r.employeeId}
                        {r.code ? ` · ${r.code}` : ""}
                      </small>
                    </span>
                  </td>
                  <td>{r.department || "–"}</td>
                  <td className="loan-num">{rupees(s.amount)}</td>
                  <td className="loan-num">{rupees(s.emi)}</td>
                  <td className="loan-num">
                    {rupees(s.paid)}
                    <small className="loan-asked">
                      {s.emisPaid} EMI{s.emisPaid === 1 ? "" : "s"}
                    </small>
                  </td>
                  <td className="loan-num">
                    <b>{rupees(s.balance)}</b>
                    {s.emisLeft > 0 && <small className="loan-asked">{s.emisLeft} left</small>}
                  </td>
                  <td>
                    {monthText(s.nextMonth)}
                    {s.notRecorded.count > 0 && <small className="loan-asked">{s.notRecorded.count} past not recorded</small>}
                  </td>
                  <td>
                    <span className={`pill ${STAGE_PILL[s.stage]}`}>{STAGE_WORD[s.stage] || s.stage}</span>
                    {s.stage === "To pay" && <small className="loan-asked">{r.formMissing.length ? "Loan form not complete" : "Loan form complete"}</small>}
                    {r.chequesReturnedOn && <small className="loan-asked">Cheques returned</small>}
                  </td>
                  <td className="loan-actions">
                    <button type="button" className="btn" onClick={() => onOpen(r._id)}>
                      Open
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function EmployeeLoan() {
  const { can } = useAuth();
  const canDecide = can("loans.approve");
  const [data, setData] = useState(null); // { limits, nextMonth, requests }
  const [error, setError] = useState("");
  const [view, setView] = useState("requests"); // VIEWS
  const [status, setStatus] = useState("Pending"); // "" = all
  const [stage, setStage] = useState("Running"); // "" = all
  const [openId, setOpenId] = useState(""); // loan shown in LoanDetail
  const [formId, setFormId] = useState(""); // just approved: LoanDetail opens on its loan form
  const [search, setSearch] = useState("");
  const [approving, setApproving] = useState(null);
  const [noting, setNoting] = useState(null); // { loan, mode: "reject" | "cancel" }
  const [note, setNote] = useState("");

  async function load() {
    try {
      const { data: d } = await api.get("/loans/requests", { params: { status: "All" } });
      setData({ ...d, version: Date.now() });
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  // A new request from the app, or a decision on another screen.
  useLive(["loans"], load);

  // The letter of a request, before it is approved.
  async function printLetter(loan) {
    try {
      const { data: details } = await api.get(`/loans/requests/${loan._id}/details`);
      setError(printAdvanceLetter(details, data.today) ? "" : "Allow pop-ups for this site to print the advance letter.");
    } catch (err) {
      setError(errorText(err));
    }
  }

  // approvedId: the loan just approved, opened on its loan form.
  const done = (message, approvedId = "") => {
    setApproving(null);
    setNoting(null);
    setOpenId(approvedId);
    setFormId(approvedId);
    setNote(message);
    load();
  };

  const q = search.trim().toLowerCase();
  const all = (data?.requests || []).filter(
    (r) => !q || r.employeeId.includes(q) || String(r.loanNo || "").toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || String(r.code).toLowerCase().includes(q)
  );
  const count = (s) => all.filter((r) => r.status === s).length;
  const shown = status ? all.filter((r) => r.status === status) : all;

  const loans = all.filter((r) => r.state);
  const shownLoans = stage ? loans.filter((r) => r.state.stage === stage) : loans;
  const given = loans.filter((r) => r.paidOn);
  const add = (list, key) => list.reduce((sum, r) => sum + r.state[key], 0);
  const missed = given.filter((r) => r.state.notRecorded.count);
  const openLoan = openId ? (data?.requests || []).find((r) => r._id === openId && r.state) : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Employee Loan</h1>
          <p className="page-subtitle">Requests, loan forms, EMIs and NOC. Kept in HRMS only, not linked to BC365.</p>
        </div>
      </div>

      {note && (
        <div className="detail-banner" role="status">
          <span>{note}</span>
        </div>
      )}
      {error && (
        <div className="error-banner">
          <span>{error}</span>
          <button className="btn" onClick={load}>
            Retry
          </button>
        </div>
      )}
      {!data && !error && <Loader text="Loading loan requests…" />}

      {data && (
        <>
          <div className="loan-bar">
            <div className="segmented" role="group" aria-label="View">
              {VIEWS.filter(([key]) => key !== "register" || canDecide).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={view === key ? "active" : undefined}
                  aria-pressed={view === key}
                  onClick={() => {
                    setView(key);
                    setNote("");
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <input className="loan-search" type="search" placeholder="Search loan no., ID, code or name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employee" />
          </div>

          {view === "dashboard" && (
            <LoanDashboard
              requests={all}
              today={data.today}
              onGo={(to, filter) => {
                setView(to);
                if (to === "requests") setStatus(filter);
                else setStage(filter);
              }}
            />
          )}

          {view === "register" && canDecide && <LoanRegister today={data.today} search={search} version={data.version} onOpenLoan={setOpenId} />}

          {view === "emis" && (
            <LoanMonthEmis
              today={data.today}
              canEdit={canDecide}
              search={search}
              onOpenLoan={setOpenId}
              onSaved={(message) => {
                setNote(message);
                load();
              }}
            />
          )}

          {view === "loans" && (
            <>
              <dl className="loan-facts loan-totals">
                <div className="is-main">
                  <dt>Balance to come back</dt>
                  <dd>{rupees(add(given, "balance"))}</dd>
                </div>
                <div>
                  <dt>Given in all</dt>
                  <dd>{rupees(add(given, "amount"))}</dd>
                </div>
                <div>
                  <dt>Paid back</dt>
                  <dd>{rupees(add(given, "paid"))}</dd>
                </div>
                <div>
                  <dt>Past EMIs not recorded</dt>
                  <dd>{missed.length ? `${missed.length} loan${missed.length === 1 ? "" : "s"}` : "None"}</dd>
                </div>
              </dl>
              <div className="loan-bar">
                <div className="segmented" role="group" aria-label="Loan stage">
                  {[...STAGES, ""].map((key) => (
                    <button key={key || "all"} type="button" className={stage === key ? "active" : undefined} aria-pressed={stage === key} onClick={() => setStage(key)}>
                      {STAGE_WORD[key] || key || "All"} <b>{key ? loans.filter((r) => r.state.stage === key).length : loans.length}</b>
                    </button>
                  ))}
                </div>
              </div>
              <LoansTable loans={shownLoans} onOpen={setOpenId} />
            </>
          )}

          {view === "requests" && (
            <>
              <div className="loan-bar">
                <div className="segmented" role="group" aria-label="Status">
                  {[...STATUSES, ""].map((s) => (
                    <button key={s || "all"} type="button" className={status === s ? "active" : undefined} aria-pressed={status === s} onClick={() => setStatus(s)}>
                      {s || "All"} <b>{s ? count(s) : all.length}</b>
                    </button>
                  ))}
                </div>
              </div>

              {shown.length === 0 ? (
                <div className="card">
                  <p className="state-panel">
                    {status === "Pending" ? "No loan requests waiting. New ones from the employee app show here." : "No loan requests here."}
                  </p>
                </div>
              ) : (
                <div className="card emp-list-card">
                  <div className="table-scroll emp-list-scroll">
                    <table className="people-table emp-list-table loan-table">
                      <thead>
                        <tr>
                          <th>Asked on</th>
                          <th>Employee</th>
                          <th>Department</th>
                          <th className="loan-num">Amount</th>
                          <th className="loan-num">Months</th>
                          <th className="loan-num">EMI</th>
                          <th>Reason</th>
                          <th>Status</th>
                          {canDecide && <th aria-label="Actions" />}
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => {
                          const approved = r.status === "Approved";
                          const changed = approved && (r.approvedAmount !== r.amount || r.approvedMonths !== r.months);
                          return (
                            <tr key={r._id}>
                              <td>{when(r.createdAt)}</td>
                              <td>
                                <span className="loan-who">
                                  <b>{r.name || "–"}</b>
                                  <small>
                                    ID {r.employeeId}
                                    {r.code ? ` · ${r.code}` : ""}
                                  </small>
                                </span>
                              </td>
                              <td>
                                <span className="loan-who">
                                  {r.department || "–"}
                                  {r.section ? <small>{r.section}</small> : null}
                                </span>
                              </td>
                              <td className="loan-num">
                                {rupees(approved ? r.approvedAmount : r.amount)}
                                {changed && <small className="loan-asked">asked {rupees(r.amount)}</small>}
                              </td>
                              <td className="loan-num">
                                {approved ? r.approvedMonths : r.months}
                                {changed && r.approvedMonths !== r.months && <small className="loan-asked">asked {r.months}</small>}
                              </td>
                              <td className="loan-num">
                                {rupees(approved ? r.approvedEmi : r.emi)}
                                {approved && <small className="loan-asked">from {monthText(r.startMonth)}</small>}
                              </td>
                              <td className="loan-reason">{r.reason || "–"}</td>
                              <td>
                                <span className={`pill ${PILL[r.status] || "pill-muted"}`}>{r.status}</span>
                                {r.remarks && <small className="loan-asked" title={r.remarks}>{r.remarks}</small>}
                                {r.decidedBy && <small className="loan-asked">by {r.decidedBy}{r.decidedAt ? `, ${when(r.decidedAt)}` : ""}</small>}
                              </td>
                              {canDecide && (
                                <td className="loan-actions">
                                  {r.status === "Pending" && (
                                    <>
                                      <button type="button" className="btn" onClick={() => printLetter(r)}>
                                        Letter
                                      </button>
                                      <button type="button" className="btn btn-primary" onClick={() => setApproving(r)}>
                                        Approve
                                      </button>
                                      <button type="button" className="btn btn-danger-outline" onClick={() => setNoting({ loan: r, mode: "reject" })}>
                                        Reject
                                      </button>
                                    </>
                                  )}
                                  {approved && (
                                    <button type="button" className="btn" onClick={() => setOpenId(r._id)}>
                                      Open loan
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {openLoan && !noting && (
        <LoanDetail
          key={openLoan._id}
          loan={openLoan}
          today={data.today}
          limits={data.limits}
          canEdit={canDecide}
          startWithForm={formId === openLoan._id}
          onClose={() => {
            setOpenId("");
            setFormId("");
          }}
          onCancelLoan={(loan) => setNoting({ loan, mode: "cancel" })}
          onChanged={(loan) => setData((d) => ({ ...d, version: Date.now(), requests: d.requests.map((x) => (x._id === loan._id ? { ...x, ...loan } : x)) }))}
        />
      )}
      {approving && (
        <ApproveDialog loan={approving} limits={data.limits} nextMonth={data.nextMonth} onDone={done} onClose={() => setApproving(null)} />
      )}
      {noting && <NoteDialog loan={noting.loan} mode={noting.mode} onDone={done} onClose={() => setNoting(null)} />}
    </div>
  );
}
