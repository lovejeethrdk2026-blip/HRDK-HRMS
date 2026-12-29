import { useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import { useConfirm } from "./ConfirmDialog";
import { displayFromIso, isoOf, monthLabel, rupees } from "../utils/attendanceMarks";
import { bankRows, exportBankFile } from "../utils/bankFile";
import { payStateOf, rowsToSave } from "../utils/monthlySalary";

// Payroll > Monthly Salary: Save salary, the HDFC bank file, and Paid / Failed.
// All three work on the salary saved on the server (server/salary); each save
// answers with the whole month, handed to onSaved(answer, message).

const errorText = (err) => err.response?.data?.message || err.message;
const people = (n) => `${n} ${n === 1 ? "employee" : "employees"}`;
const sum = (rows) => rows.reduce((total, r) => total + (r.net || 0), 0);

function Dialog({ title, note, busy, onClose, actions, children }) {
  useEffect(() => {
    // Escape in the "Are you sure?" box on top closes only that box.
    const onKey = (e) => e.key === "Escape" && !busy && !document.querySelector(".confirm-backdrop") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal-card dept-modal loan-detail" role="dialog" aria-modal="true" aria-labelledby="sp-title">
        <div className="loan-detail-head">
          <div>
            <h2 id="sp-title">{title}</h2>
            <p>{note}</p>
          </div>
        </div>
        <div className="loan-detail-body">{children}</div>
        <div className="dept-modal-actions">{actions}</div>
      </div>
    </div>
  );
}

function Facts({ items }) {
  return (
    <dl className="loan-facts">
      {items.map(([label, value], i) => (
        <div key={label} className={i === 0 ? "is-main" : undefined}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// People with a reason next to their name.
function Reasons({ title, items }) {
  if (!items.length) return null;
  return (
    <table className="people-table loan-table">
      <thead>
        <tr>
          <th>{title}</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {items.map((s) => (
          <tr key={`${s.id}${s.reason}`}>
            <td>
              {s.name || s.id} ({s.id})
            </td>
            <td>{s.reason}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Works the salary out once more from fresh data before it can be saved, so a
// page left open does not save old figures. shown: the rows on the page.
export function SaveSalary({ month, shown, freshRows, onSaved, onClose }) {
  const [rows, setRows] = useState(null);
  const [loans, setLoans] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Promise.all([freshRows(), api.get("/loans/requests", { params: { status: "Approved" } })])
      .then(([fresh, { data }]) => {
        if (cancelled) return;
        setRows(fresh);
        setLoans(data.requests);
      })
      .catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      cancelled = true;
    };
    // Once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const looks = useMemo(() => {
    if (!rows) return [];
    // One who left still owes: there may be no later salary to take it from.
    const owed = new Map();
    for (const loan of loans) if (loan.state?.stage === "Running") owed.set(loan.employeeId, (owed.get(loan.employeeId) || 0) + loan.state.balance);
    return [
      ...rows.filter((r) => r.status === "Inactive" && owed.get(r.id)).map((r) => ({ id: r.id, name: r.name, reason: `Left, and still owes ${rupees(owed.get(r.id))} on a loan` })),
      ...rows.filter((r) => r.lessonShort).map((r) => ({ id: r.id, name: r.name, reason: `Less-on of ${rupees(r.lessonShort)} could not be deducted` })),
      ...bankRows(rows).skipped
    ];
  }, [rows, loans]);
  const changed = rows && (rows.length !== shown.length || Math.abs(sum(rows) - sum(shown)) >= 0.01);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(`/salary/${month}`, { rows: rowsToSave(rows) });
      onSaved(data, `Salary of ${monthLabel(month)} saved for ${people(data.saved.rows.length)}.`);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Save salary"
      note={`${monthLabel(month)}, every department. The filters on the page are not used.`}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !rows?.length}>
            {busy ? "Saving…" : "Save salary"}
          </button>
        </>
      }
    >
      {!rows && !error && <p className="loan-detail-note">Working the salary out once more…</p>}
      {rows && (
        <>
          <Facts
            items={[
              ["Net salary", rupees(sum(rows))],
              ["Employees", rows.length]
            ]}
          />
          {changed && (
            <div className="error-banner" role="alert">
              <span>These figures are newer than the ones on the page (the page showed {rupees(sum(shown))}). Cancel to check them first.</span>
            </div>
          )}
          <p className="loan-detail-note">
            Once saved, these figures and bank accounts stay as they are, and the month cannot be reopened. Until someone is marked Paid, an admin can delete the saved salary and make it again.
          </p>
          <Reasons title="Check before saving" items={looks} />
        </>
      )}
      {error && (
        <p className="dept-modal-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

// The bank file: who will be paid, how much in all, who is left out and why.
// Someone already marked Paid is never in it.
export function BankFile({ rows, all, month, files, onSaved, onClose }) {
  const failedRows = rows.filter((r) => payStateOf(r) === "Failed");
  const [who, setWho] = useState("To pay");
  const [date, setDate] = useState(() => isoOf(new Date()));
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const mine = who === "Failed" ? failedRows : rows.filter((r) => ["To pay", "Nothing to pay"].includes(payStateOf(r)));
  const { ready, skipped, total } = bankRows(mine);
  const last = files[files.length - 1];

  async function run(work) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  // The file is noted on the server first: a file nobody knows of could be paid twice.
  const download = () =>
    run(async () => {
      const { data } = await api.post(`/salary/${month}/files`, { ids: ready.map((r) => r.id) });
      await exportBankFile(ready, { month, date, part: who === "Failed" ? "Failed" : "" });
      onSaved(data, `Bank file made for ${people(ready.length)}, ${rupees(total)}. After the bank has paid, use Mark Paid / Failed.`);
      onClose();
    });
  const refreshBank = () =>
    run(async () => {
      const { data } = await api.post(`/salary/${month}/bank`, { ids: mine.map((r) => r.id) });
      onSaved(data, "");
      setNote("Bank details taken from the employee cards again.");
    });

  return (
    <Dialog
      title="HDFC bank file"
      note={`Saved net salary of ${monthLabel(month)}`}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !ready.length || !date} onClick={download}>
            Download Excel
          </button>
        </>
      }
    >
      {last && who === "To pay" && ready.length > 0 && (
        <div className="error-banner" role="alert">
          <span>
            A bank file was already made on {new Date(last.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
            {last.by ? ` by ${last.by}` : ""} ({people(last.count)}, {rupees(last.total)}). If it was uploaded to HDFC, mark those employees Paid first: a second file would pay them again.
          </span>
        </div>
      )}
      <Facts
        items={[
          ["Total to pay", rupees(total)],
          ["Employees", ready.length],
          ["Left out", skipped.length]
        ]}
      />
      <p className="loan-detail-note">
        TDS is not deducted in these amounts. Employees marked Paid are not included.
        {rows.length < all ? ` Only the ${rows.length} employees your filters show are considered, of ${all}.` : ""}
      </p>
      <div className="filters">
        <div className="field-group">
          <label htmlFor="bf-who">Who</label>
          <select id="bf-who" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="To pay">Not paid yet</option>
            <option value="Failed">Failed only ({failedRows.length})</option>
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="bf-date">Payment date</label>
          <input id="bf-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <Reasons title="Left out" items={skipped} />
      {mine.length > 0 && (
        <p className="loan-detail-note">
          Corrected a bank account on an employee card?{" "}
          <button type="button" className="loan-link" onClick={refreshBank} disabled={busy}>
            Take bank details from the cards again
          </button>
        </p>
      )}
      {note && <p className="loan-detail-note" role="status">{note}</p>}
      {error && (
        <p className="dept-modal-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

// Tick employees and mark them Paid (date, bank reference) or Failed (reason).
export function Payments({ rows, month, isAdmin, onSaved, onClose }) {
  const confirm = useConfirm();
  const [view, setView] = useState("To pay");
  const [ticked, setTicked] = useState(() => new Set());
  const [search, setSearch] = useState("");
  const [date, setDate] = useState(() => isoOf(new Date()));
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => payStateOf(r) === view && (!q || [r.id, r.code, r.name].some((v) => String(v).toLowerCase().includes(q))));
  const picked = shown.filter((r) => ticked.has(r.id)); // only rows on screen count
  const allTicked = shown.length > 0 && picked.length === shown.length;
  const toggle = (id) =>
    setTicked((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  async function mark(status) {
    const ok = await confirm({
      title: `${status ? `Mark ${people(picked.length)} ${status}` : `Take back the mark of ${people(picked.length)}`}?`,
      message:
        status === "Paid"
          ? `${rupees(sum(picked))} paid on ${displayFromIso(date)}. The saved salary is then locked and they are left out of every later bank file.`
          : status === "Failed"
            ? `${rupees(sum(picked))} did not reach them. They can be put in a new bank file (Failed only).`
            : "They count as not paid again and can be put in a bank file. Only for a mark made by mistake.",
      confirmLabel: status ? `Mark ${status}` : "Take back"
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const { data } = await api.post(`/salary/${month}/payments`, { ids: picked.map((r) => r.id), status, date, ref, reason });
      const message = `${people(picked.length)} ${status ? `marked ${status}` : "back to not paid"}.`;
      onSaved(data, message);
      setNote(message);
      setTicked(new Set());
      setReason("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Mark Paid / Failed"
      note={`Saved salary of ${monthLabel(month)}. Mark what the bank has done; no money is sent from here.`}
      busy={busy}
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Close
        </button>
      }
    >
      <div className="segmented" role="group" aria-label="Payment">
        {["To pay", "Paid", "Failed"].map((state) => (
          <button
            key={state}
            type="button"
            className={view === state ? "active" : undefined}
            aria-pressed={view === state}
            onClick={() => {
              setView(state);
              setTicked(new Set());
            }}
          >
            {state} <b>{rows.filter((r) => payStateOf(r) === state).length}</b>
          </button>
        ))}
      </div>
      <div className="filters">
        <div className="field-group">
          <label htmlFor="pm-search">Search Employee</label>
          <input id="pm-search" type="search" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {view !== "Paid" && (
          <>
            <div className="field-group">
              <label htmlFor="pm-date">Paid on</label>
              <input id="pm-date" type="date" max={isoOf(new Date())} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field-group">
              <label htmlFor="pm-ref">Bank reference</label>
              <input id="pm-ref" maxLength={60} placeholder="Optional" value={ref} onChange={(e) => setRef(e.target.value)} />
            </div>
          </>
        )}
        {view !== "Failed" && (
          <div className="field-group">
            <label htmlFor="pm-reason">Reason, if failed</label>
            <input id="pm-reason" maxLength={200} placeholder="e.g. Wrong account number" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
      </div>
      <div className="loan-detail-actions">
        {view !== "Paid" && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !picked.length || !date} onClick={() => mark("Paid")}>
            Mark Paid
          </button>
        )}
        {view !== "Failed" && (
          <button type="button" className="btn btn-sm" disabled={busy || !picked.length || !reason.trim()} onClick={() => mark("Failed")}>
            Mark Failed
          </button>
        )}
        {view !== "To pay" && isAdmin && (
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy || !picked.length} onClick={() => mark("")}>
            Marked by mistake
          </button>
        )}
        <span className="loan-asked">{picked.length ? `${picked.length} ticked, ${rupees(sum(picked))}` : "Tick employees below"}</span>
      </div>
      {error && (
        <p className="dept-modal-error" role="alert">
          {error}
        </p>
      )}
      {note && <p className="loan-detail-note" role="status">{note}</p>}
      {shown.length === 0 ? (
        <p className="state-panel">No employees here.</p>
      ) : (
        <table className="people-table loan-table">
          <thead>
            <tr>
              <th className="lv-tick-col">
                <input type="checkbox" className="lv-tick" checked={allTicked} onChange={() => setTicked(allTicked ? new Set() : new Set(shown.map((r) => r.id)))} aria-label="Tick every employee shown" />
              </th>
              <th>Employee</th>
              <th className="loan-num">Net salary</th>
              <th>{view === "Paid" ? "Paid on" : view === "Failed" ? "Reason" : "Account"}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="lv-tick-col">
                  <input type="checkbox" className="lv-tick" checked={ticked.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Tick ${r.name || r.id}`} />
                </td>
                <td>
                  {r.name || r.id} ({r.code || r.id})
                </td>
                <td className="loan-num">{rupees(r.net)}</td>
                <td>
                  {view === "Paid" ? [displayFromIso(r.payment.date), r.payment.ref].filter(Boolean).join(", ") : view === "Failed" ? r.payment.reason : r.bank.accountNo || "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}
