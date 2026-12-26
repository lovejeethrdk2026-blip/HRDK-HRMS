import { useCallback, useEffect, useRef, useState } from "react";
import api from "../api/axios";
import Loader from "./Loader";
import { useLive } from "../api/live";
import { EMI_PILL, errorText, monthText, rupees } from "../utils/loanText";

// Employee Loan > Monthly EMI: every loan with an EMI in the picked month. HR
// ticks the ones cut from salary (the amount can be changed) and records them
// together. Server: GET / POST /api/loans/emis.
const isOpen = (row) => ["Not recorded", "Due"].includes(row.status);

export default function LoanMonthEmis({ today, canEdit, search, onSaved, onOpenLoan }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState(null); // { month, canRecord, rows }
  const [amounts, setAmounts] = useState({}); // loanId -> typed amount
  const [off, setOff] = useState(() => new Set()); // loanIds unticked
  const [date, setDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState([]);
  const wanted = useRef(month);

  const load = useCallback(async () => {
    wanted.current = month;
    try {
      const { data: d } = await api.get("/loans/emis", { params: { month } });
      if (wanted.current !== month) return; // another month was picked meanwhile
      setData(d);
      setError("");
    } catch (err) {
      if (wanted.current === month) setError(errorText(err));
    }
  }, [month]);
  useEffect(() => {
    load();
  }, [load]);
  useLive(["loans"], load);

  function pickMonth(value) {
    if (!value) return;
    setMonth(value);
    setData(null);
    setAmounts({});
    setOff(new Set());
    setFailed([]);
  }

  const q = search.trim().toLowerCase();
  const rows = (data?.rows || []).filter((r) => !q || [r.employeeId, r.name, r.code].some((v) => String(v).toLowerCase().includes(q)));
  const canRecord = canEdit && data?.canRecord;
  const amountOf = (r) => Number(amounts[r.loanId] ?? r.amount);
  const open = canRecord ? rows.filter(isOpen) : [];
  const ticked = open.filter((r) => !off.has(r.loanId));
  const bad = ticked.filter((r) => !Number.isInteger(amountOf(r)) || amountOf(r) < 1 || amountOf(r) > r.balance);
  const total = ticked.reduce((sum, r) => sum + (amountOf(r) || 0), 0);

  function tick(ids, on) {
    setOff((old) => {
      const next = new Set(old);
      ids.forEach((id) => (on ? next.delete(id) : next.add(id)));
      return next;
    });
  }

  async function record() {
    if (bad.length) return setError(`Check the amount for ${bad[0].name}: a whole number up to the balance ${rupees(bad[0].balance)}`);
    setSaving(true);
    setError("");
    setFailed([]);
    try {
      const { data: d } = await api.post("/loans/emis", { month, date, rows: ticked.map((r) => ({ loanId: r.loanId, amount: amountOf(r) })) });
      setFailed(d.failed);
      setAmounts({});
      await load();
      onSaved(d.saved ? `${d.saved} EMI${d.saved === 1 ? "" : "s"} recorded for ${monthText(month)}: ${rupees(d.total)}.` : "");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="loan-bar">
        <label className="loan-inline">
          Salary month
          <input className="loan-search" type="month" value={month} onChange={(e) => pickMonth(e.target.value)} />
        </label>
        {open.length > 0 && (
          <div className="loan-record">
            <label className="loan-inline">
              Cut on
              <input className="loan-search" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primary" onClick={record} disabled={saving || !ticked.length || !date}>
              {saving ? "Saving…" : `Record ${ticked.length} EMI${ticked.length === 1 ? "" : "s"} · ${rupees(total)}`}
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}
      {failed.length > 0 && (
        <div className="error-banner" role="alert">
          <span>Not recorded: {failed.map((f) => `${f.name || "unknown loan"} (${f.message})`).join("; ")}</span>
        </div>
      )}
      {!data && !error && <Loader text="Loading EMIs…" />}

      {data && !data.canRecord && rows.length > 0 && (
        <p className="loan-hint">This month has not started. You can see the EMIs but not record them yet.</p>
      )}
      {data && rows.length === 0 && (
        <div className="card">
          <p className="state-panel">No EMIs in {monthText(month)}. Loans show here once the money is recorded as given.</p>
        </div>
      )}
      {data && rows.length > 0 && (
        <div className="card emp-list-card">
          <div className="table-scroll emp-list-scroll">
            <table className="people-table emp-list-table loan-table">
              <thead>
                <tr>
                  {canRecord && (
                    <th className="loan-tick">
                      <input
                        type="checkbox"
                        aria-label="Tick all"
                        disabled={!open.length}
                        checked={open.length > 0 && ticked.length === open.length}
                        onChange={(e) => tick(open.map((r) => r.loanId), e.target.checked)}
                      />
                    </th>
                  )}
                  <th>Employee</th>
                  <th>Department</th>
                  <th className="loan-num">EMI</th>
                  <th>Status</th>
                  <th className="loan-num">Balance now</th>
                  <th>Earlier months</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const editable = canRecord && isOpen(r);
                  return (
                    <tr key={r.loanId}>
                      {canRecord && (
                        <td className="loan-tick">
                          {editable && (
                            <input type="checkbox" aria-label={`Record EMI of ${r.name}`} checked={!off.has(r.loanId)} onChange={(e) => tick([r.loanId], e.target.checked)} />
                          )}
                        </td>
                      )}
                      <td>
                        <button type="button" className="loan-link loan-who" onClick={() => onOpenLoan(r.loanId)}>
                          <b>{r.name || "–"}</b>
                          <small>
                            ID {r.employeeId}
                            {r.code ? ` · ${r.code}` : ""}
                          </small>
                        </button>
                      </td>
                      <td>{r.department || "–"}</td>
                      <td className="loan-num">
                        {editable ? (
                          <input
                            className="loan-search loan-amount"
                            type="number"
                            min="1"
                            max={r.balance}
                            step="1"
                            aria-label={`EMI amount of ${r.name}`}
                            value={amounts[r.loanId] ?? r.amount}
                            onChange={(e) => setAmounts((old) => ({ ...old, [r.loanId]: e.target.value }))}
                          />
                        ) : r.status === "Skipped" ? (
                          "–"
                        ) : (
                          rupees(r.amount)
                        )}
                      </td>
                      <td>
                        <span className={`pill ${EMI_PILL[r.status]}`}>{r.status}</span>
                        {r.note && <small className="loan-asked" title={r.note}>{r.note}</small>}
                      </td>
                      <td className="loan-num">{rupees(r.balance)}</td>
                      <td>{r.earlier.count ? `${r.earlier.count} not recorded, ${rupees(r.earlier.amount)}` : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
