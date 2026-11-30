import { useEffect, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useLive } from "../api/live";

// Employee Loan (its own top menu): loan requests employees send from the
// employee app. HR approves (amount, months and first EMI month can be
// changed), rejects with a reason the employee sees, or cancels. Server:
// server/loan (/api/loans); the app's side is /api/me/loans.
// (Employee Loan > Loans (BC365), the menu's other item, is the balances
// read from BC365 G/L 1602.)

const STATUSES = ["Pending", "Approved", "Rejected", "Cancelled"];
const PILL = { Pending: "pill-warn", Approved: "pill-good", Rejected: "pill-left", Cancelled: "pill-muted" };
const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rupees = (n) => `₹ ${money.format(Number(n) || 0)}`;
const when = (d) => (d ? new Date(d).toLocaleDateString("en-GB").replace(/\//g, "-") : "–");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthText = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : "–");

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
      onDone(`Loan of ${rupees(a)} approved for ${loan.name}.`);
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
          Asked for {rupees(loan.amount)} over {loan.months} month{loan.months === 1 ? "" : "s"}. You can change it.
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

export default function EmployeeLoan() {
  const { can } = useAuth();
  const canDecide = can("loans.approve");
  const [data, setData] = useState(null); // { limits, nextMonth, requests }
  const [error, setError] = useState("");
  const [status, setStatus] = useState("Pending"); // "" = all
  const [search, setSearch] = useState("");
  const [approving, setApproving] = useState(null);
  const [noting, setNoting] = useState(null); // { loan, mode: "reject" | "cancel" }
  const [note, setNote] = useState("");

  async function load() {
    try {
      const { data: d } = await api.get("/loans/requests", { params: { status: "All" } });
      setData(d);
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

  const done = (message) => {
    setApproving(null);
    setNoting(null);
    setNote(message);
    load();
  };

  const q = search.trim().toLowerCase();
  const all = (data?.requests || []).filter(
    (r) => !q || r.employeeId.includes(q) || r.name.toLowerCase().includes(q) || String(r.code).toLowerCase().includes(q)
  );
  const count = (s) => all.filter((r) => r.status === s).length;
  const shown = status ? all.filter((r) => r.status === status) : all;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Employee Loan</h1>
          <p className="page-subtitle">Loan requests employees send from the app: approve, reject or cancel.</p>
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
            <div className="segmented" role="group" aria-label="Status">
              {[...STATUSES, ""].map((s) => (
                <button key={s || "all"} type="button" className={status === s ? "active" : undefined} aria-pressed={status === s} onClick={() => setStatus(s)}>
                  {s || "All"} <b>{s ? count(s) : all.length}</b>
                </button>
              ))}
            </div>
            <input className="loan-search" type="search" placeholder="Search ID, code or name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employee" />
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
                                  <button type="button" className="btn btn-primary" onClick={() => setApproving(r)}>
                                    Approve
                                  </button>
                                  <button type="button" className="btn btn-danger-outline" onClick={() => setNoting({ loan: r, mode: "reject" })}>
                                    Reject
                                  </button>
                                </>
                              )}
                              {approved && (
                                <button type="button" className="btn" onClick={() => setNoting({ loan: r, mode: "cancel" })}>
                                  Cancel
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

      {approving && (
        <ApproveDialog loan={approving} limits={data.limits} nextMonth={data.nextMonth} onDone={done} onClose={() => setApproving(null)} />
      )}
      {noting && <NoteDialog loan={noting.loan} mode={noting.mode} onDone={done} onClose={() => setNoting(null)} />}
    </div>
  );
}
