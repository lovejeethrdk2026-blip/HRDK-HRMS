import { useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { useConfirm } from "../components/ConfirmDialog";
import EmployeePicker from "../components/EmployeePicker";
import Loader from "../components/Loader";
import { useLive } from "../api/live";
import { dmy, exportFnfExcel, inWords, printStatement, rupees, statusOf } from "../utils/fnfStatement";

// Payroll > F&F Settlement: the full and final settlement of every employee
// who left (Employees page > Exit). One row per exit; open it to see the
// figures worked out from the exit, Daily Register, leave balance, salary
// split and BC365 loan balance. HR (fnf.edit) may change the inputs and any
// amount (with a remark) and add lines; fnf.approve approves (figures frozen),
// sends back or marks paid. Print gives the statement the employee signs.
// For someone still working, an estimate for a chosen last working day.
// Server: server/fnf (/api/fnf); rules on F&F Rules (pages/FnfRules.jsx).

const STATUSES = ["Not started", "Draft", "Approved", "Paid"];
const PILL = { "Not started": "pill-muted", Draft: "pill-warn", Approved: "pill-accent", Paid: "pill-good", Estimate: "pill-muted" };
const EXIT_TYPES = ["Resigned", "Terminated", "Retired", "Absconding", "Death", "Contract end"];
const todayIso = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const errorText = (err) => err.response?.data?.message || err.message;
const blank = () => ({ inputs: { paidDays: "", encashDays: {}, noticeShortDays: "", loanBalance: "" }, overrides: {}, extras: [], notes: "" });
const isSet = (v) => v !== "" && v !== null && v !== undefined;

// The editable draft from a saved settlement (inputs "" = worked out).
function draftOf(data) {
  const s = data.settlement;
  if (!s) return blank();
  const i = s.inputs || {};
  const text = (v) => (isSet(v) ? String(v) : "");
  return {
    inputs: {
      paidDays: text(i.paidDays),
      encashDays: Object.fromEntries(Object.entries(i.encashDays || {}).map(([k, v]) => [k, text(v)])),
      noticeShortDays: text(i.noticeShortDays),
      loanBalance: text(i.loanBalance)
    },
    overrides: Object.fromEntries(Object.entries(s.overrides || {}).map(([k, o]) => [k, { amount: text(o.amount), remark: o.remark || "" }])),
    extras: (s.extras || []).map((x) => ({ ...x, amount: text(x.amount) })),
    notes: s.notes || ""
  };
}

// What goes to the server: numbers, blanks as null.
function payloadOf(draft) {
  const n = (v) => (isSet(v) ? Number(v) : null);
  return {
    inputs: {
      paidDays: n(draft.inputs.paidDays),
      encashDays: Object.fromEntries(Object.entries(draft.inputs.encashDays).filter(([, v]) => isSet(v)).map(([k, v]) => [k, Number(v)])),
      noticeShortDays: n(draft.inputs.noticeShortDays),
      loanBalance: n(draft.inputs.loanBalance)
    },
    overrides: Object.fromEntries(
      Object.entries(draft.overrides)
        .filter(([, o]) => isSet(o.amount))
        .map(([k, o]) => [k, { amount: Number(o.amount), remark: o.remark.trim() }])
    ),
    extras: draft.extras.map((x) => ({ id: x.id, side: x.side, label: x.label.trim(), amount: n(x.amount), remark: (x.remark || "").trim() })),
    notes: draft.notes
  };
}

// A problem that stops a save, or "".
function draftProblem(draft, lines) {
  for (const [key, o] of Object.entries(draft.overrides)) {
    if (isSet(o.amount) && !o.remark.trim()) return `Write why "${lines.find((l) => l.key === key)?.label || key}" was changed`;
  }
  for (const x of draft.extras) {
    if (!x.label.trim()) return "Give every added line a name";
    if (!isSet(x.amount)) return `Enter the amount of "${x.label}"`;
  }
  return "";
}

function MoneyInput({ value, placeholder, onChange, disabled, label }) {
  return (
    <input
      className="fnf-amount"
      type="number"
      min="0"
      step="1"
      inputMode="numeric"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={label}
    />
  );
}

// Mark paid: date and BC365 voucher / bank reference.
function PaidDialog({ onSave, onClose }) {
  const [paidOn, setPaidOn] = useState(todayIso());
  const [ref, setRef] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!paidOn) return setError("Pick the date it was paid");
    if (!ref.trim()) return setError("Enter the BC365 voucher or bank reference");
    setSaving(true);
    const message = await onSave({ paidOn: dmy(paidOn), paymentRef: ref.trim() });
    if (message) {
      setError(message);
      setSaving(false);
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card dept-modal loan-modal" role="dialog" aria-modal="true" aria-labelledby="fp-title" onSubmit={submit}>
        <h2 id="fp-title" className="dept-modal-title">Mark F&amp;F paid</h2>
        <div className="loan-fields">
          <div>
            <label className="dept-modal-label" htmlFor="fp-date">Paid on</label>
            <input id="fp-date" className="dept-modal-input" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} autoFocus />
          </div>
          <div style={{ gridColumn: "span 2" }}>
            <label className="dept-modal-label" htmlFor="fp-ref">BC365 voucher / bank reference</label>
            <input id="fp-ref" className="dept-modal-input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. BPV/26-27/0412" />
          </div>
        </div>
        {error && <p className="dept-modal-error" role="alert">{error}</p>}
        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Mark paid"}</button>
        </div>
      </form>
    </div>
  );
}

// Send back: what needs changing (required).
function SendBackDialog({ onSave, onClose }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!note.trim()) return setError("Write what needs changing");
    setSaving(true);
    const message = await onSave({ note: note.trim() });
    if (message) {
      setError(message);
      setSaving(false);
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card dept-modal loan-modal" role="dialog" aria-modal="true" aria-labelledby="fb-title" onSubmit={submit}>
        <h2 id="fb-title" className="dept-modal-title">Send back to HR</h2>
        <p className="cp-note">The F&amp;F goes back to Draft; the figures are worked out again when it is opened.</p>
        <label className="dept-modal-label" htmlFor="fb-note">What needs changing</label>
        <input id="fb-note" className="dept-modal-input" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        {error && <p className="dept-modal-error" role="alert">{error}</p>}
        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Send back"}</button>
        </div>
      </form>
    </div>
  );
}

// One settlement: figures, inputs, actions.
function SettlementView({ target, onBack }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(blank);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(""); // "paid" | "back"

  async function load() {
    try {
      const params = { lwd: target.lwd, ...(target.estimate || {}) };
      const { data: d } = await api.get(`/fnf/${encodeURIComponent(target.employeeId)}`, { params });
      setData(d);
      setDraft(draftOf(d));
      setDirty(false);
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.employeeId, target.lwd]);
  // Someone else saved or approved it: reload, unless this screen has unsaved edits.
  useLive(["fnf"], () => !dirty && load());

  const status = data ? statusOf(data) : "";
  const editable = Boolean(data && !data.estimate && !data.frozen && can("fnf.edit") && (!data.settlement || data.settlement.status === "Draft"));

  // Lines as shown: the server's worked-out amounts with this screen's changes on top.
  const lines = useMemo(() => {
    if (!data) return [];
    if (!editable) return data.result.lines;
    const base = data.result.lines
      .filter((l) => !l.extra)
      .map((l) => {
        const o = draft.overrides[l.key];
        const edited = Boolean(o && isSet(o.amount));
        return { ...l, amount: edited ? Math.round(Number(o.amount)) : l.auto, edited, remark: o?.remark || "" };
      });
    const extras = draft.extras.map((x) => ({
      key: `x:${x.id}`,
      id: x.id,
      side: x.side,
      label: x.label,
      detail: "Added by HR",
      auto: 0,
      amount: Math.round(Number(x.amount) || 0),
      edited: true,
      remark: x.remark || "",
      extra: true
    }));
    return [...base, ...extras];
  }, [data, draft, editable]);
  const totals = useMemo(() => {
    const sum = (side) => lines.filter((l) => l.side === side).reduce((s, l) => s + l.amount, 0);
    const earnings = sum("earning");
    const deductions = sum("deduction");
    return { earnings, deductions, net: earnings - deductions };
  }, [lines]);
  const view = data ? { ...data, result: { ...data.result, lines, totals } } : null;

  const change = (fn) => {
    setDraft((d) => {
      const next = JSON.parse(JSON.stringify(d));
      fn(next);
      return next;
    });
    setDirty(true);
    setNote("");
  };

  async function act(run, done) {
    setBusy(true);
    setError("");
    try {
      const { data: d } = await run();
      if (d?.result) {
        setData(d);
        setDraft(draftOf(d));
        setDirty(false);
      }
      setNote(done);
      return "";
    } catch (err) {
      setError(errorText(err));
      return errorText(err);
    } finally {
      setBusy(false);
    }
  }
  const lwd = data?.exit.lastWorkingDay;
  const path = `/fnf/${encodeURIComponent(target.employeeId)}`;

  function save() {
    const problem = draftProblem(draft, lines);
    if (problem) return setError(problem);
    act(() => api.put(path, { lastWorkingDay: lwd, ...payloadOf(draft) }), "Draft saved. Figures worked out again with your inputs.");
  }
  async function approve() {
    const ok = await confirm({
      title: `Approve F&F of ${data.employee.name}?`,
      message: `Net ${totals.net >= 0 ? "payable" : "recoverable"} ${rupees(Math.abs(totals.net))}. The figures are frozen; only Send back opens them again.`,
      confirmLabel: "Approve"
    });
    if (ok) act(() => api.post(`${path}/approve`, { lastWorkingDay: lwd }), "Approved. Figures are frozen.");
  }
  async function discard() {
    const ok = await confirm({ title: "Delete this draft?", message: "Inputs, changed amounts and added lines are lost. The exit stays.", confirmLabel: "Delete draft", danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(path, { params: { lwd } });
      onBack();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div>
        <button type="button" className="btn btn-ghost fnf-back" onClick={onBack}>← All settlements</button>
        {error ? (
          <div className="error-banner"><span>{error}</span><button className="btn" onClick={load}>Retry</button></div>
        ) : (
          <Loader text="Working out the F&F…" />
        )}
      </div>
    );
  }

  const { employee: e, exit, result } = data;
  const f = result.facts;
  const s = data.settlement;
  const earn = lines.filter((l) => l.side === "earning");
  const ded = lines.filter((l) => l.side === "deduction");
  const encashCodes = Object.keys(f.leave || {});

  const addExtra = (side) =>
    change((d) => d.extras.push({ id: Math.random().toString(36).slice(2, 10), side, label: "", amount: "", remark: "" }));

  const table = (title, list, side) => (
    <div className="card fnf-lines">
      <h3 className="tax-h3">{title}</h3>
      <div className="table-scroll">
        <table className="people-table fnf-table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="tax-num">Worked out</th>
              <th className="tax-num">Amount</th>
              {editable && <th>Why changed</th>}
            </tr>
          </thead>
          <tbody>
            {list.map((l) => (
              <tr key={l.key} className={l.edited ? "fnf-edited" : undefined}>
                <td>
                  {l.extra && editable ? (
                    <input
                      className="fnf-text"
                      value={l.label}
                      placeholder={side === "earning" ? "e.g. Incentive due" : "e.g. Laptop not returned"}
                      onChange={(ev) => change((d) => (d.extras.find((x) => x.id === l.id).label = ev.target.value))}
                      aria-label="Line name"
                    />
                  ) : (
                    <b>{l.label}</b>
                  )}
                  <small className="fnf-detail">{l.detail}</small>
                  {!editable && l.remark && <small className="fnf-remark">Changed: {l.remark}</small>}
                </td>
                <td className="tax-num tax-muted">{l.extra ? "–" : rupees(l.auto)}</td>
                <td className="tax-num">
                  {editable ? (
                    l.extra ? (
                      <MoneyInput
                        value={draft.extras.find((x) => x.id === l.id).amount}
                        placeholder="0"
                        label={`${l.label || "Line"} amount`}
                        onChange={(v) => change((d) => (d.extras.find((x) => x.id === l.id).amount = v))}
                      />
                    ) : (
                      <MoneyInput
                        value={draft.overrides[l.key]?.amount ?? ""}
                        placeholder={String(l.auto)}
                        label={`${l.label} amount`}
                        onChange={(v) =>
                          change((d) => {
                            if (v === "") delete d.overrides[l.key];
                            else d.overrides[l.key] = { amount: v, remark: d.overrides[l.key]?.remark || "" };
                          })
                        }
                      />
                    )
                  ) : (
                    <b>{rupees(l.amount)}</b>
                  )}
                </td>
                {editable && (
                  <td>
                    {(l.extra || l.edited) && (
                      <span className="fnf-why">
                        <input
                          className="fnf-text"
                          value={l.remark}
                          placeholder={l.extra ? "Note (optional)" : "Why changed (required)"}
                          onChange={(ev) =>
                            change((d) => {
                              if (l.extra) d.extras.find((x) => x.id === l.id).remark = ev.target.value;
                              else d.overrides[l.key].remark = ev.target.value;
                            })
                          }
                          aria-label="Why changed"
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => change((d) => (l.extra ? (d.extras = d.extras.filter((x) => x.id !== l.id)) : delete d.overrides[l.key]))}
                          title={l.extra ? "Remove this line" : "Back to the worked-out amount"}
                        >
                          {l.extra ? "Remove" : "Reset"}
                        </button>
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
            <tr className="tax-strong">
              <td>Total {side === "earning" ? "earnings" : "deductions"}</td>
              <td />
              <td className="tax-num">{rupees(side === "earning" ? totals.earnings : totals.deductions)}</td>
              {editable && <td />}
            </tr>
          </tbody>
        </table>
      </div>
      {editable && (
        <button type="button" className="btn btn-sm tax-add" onClick={() => addExtra(side)}>
          + Add {side === "earning" ? "earning" : "deduction"}
        </button>
      )}
    </div>
  );

  return (
    <div>
      <button type="button" className="btn btn-ghost fnf-back" onClick={onBack}>← All settlements</button>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {e.name} <span className={`pill ${PILL[status] || "pill-muted"}`}>{status}</span>
          </h1>
          <p className="page-subtitle">
            {e.employeeId}
            {e.cosecId !== e.employeeId ? ` · ID ${e.cosecId}` : ""} · {e.department || "–"}
            {e.designation ? ` · ${e.designation}` : ""} · joined {e.joiningDate || "–"}
          </p>
        </div>
        <div className="page-header-actions tax-actions">
          <button type="button" className="btn" onClick={() => printStatement(view) || setError("Allow pop-ups for this site to print")}>Print statement</button>
          <button type="button" className="btn" onClick={() => exportFnfExcel(view)}>Excel</button>
        </div>
      </div>

      {data.estimate && (
        <div className="detail-banner" role="status">
          <span>Estimate for a last working day of {exit.lastWorkingDay} ({exit.exitType}, notice {exit.noticeServed === "Yes" ? "served" : exit.noticeServed === "Waived" ? "waived" : "not served"}). Nothing is saved; a real F&F starts once the exit is entered on the Employees page.</span>
        </div>
      )}
      {note && <div className="detail-banner" role="status"><span>{note}</span></div>}
      {error && <div className="error-banner" role="alert"><span>{error}</span></div>}
      {result.warnings.length > 0 && (
        <ul className="tax-flags">
          {result.warnings.map((w) => <li key={w} className="tax-flag tax-flag-warn">{w}</li>)}
        </ul>
      )}
      {exit.rejoinDate && (
        <ul className="tax-flags"><li className="tax-flag">Rejoined on {exit.rejoinDate}. This F&F is for the exit on {exit.lastWorkingDay}.</li></ul>
      )}

      <div className="tax-tds-strip fnf-strip">
        <div><span>Exit</span><b>{exit.exitType || "–"}</b><small>last day {exit.lastWorkingDay}</small></div>
        <div><span>Service</span><b>{f.serviceText}</b><small>gratuity {f.gratuityEligible ? `${f.gratuityYears} yrs` : "not due"}</small></div>
        <div><span>Monthly gross / basic</span><b>{rupees(f.monthlyGross)}</b><small>basic {rupees(f.monthlyBasic)}</small></div>
        <div><span>Notice</span><b>{exit.noticeServed || "–"}</b><small>{exit.resignationDate ? `resigned ${exit.resignationDate}` : "no resignation date"}</small></div>
        <div className="tax-tds-main"><span>Pay by</span><b>{dmy(f.payBy)}</b><small>{data.rules.payWithinDays} working days after last day</small></div>
      </div>

      {editable && (
        <div className="card fnf-inputs">
          <h3 className="tax-h3">Inputs <small>blank = worked out (shown in grey)</small></h3>
          <div className="fnf-input-grid">
            <label>
              <span>Paid days in exit month</span>
              <input className="detail-input" type="number" min="0" max="31" step="0.5" value={draft.inputs.paidDays} placeholder={String(f.exitMonth.paidAuto)} onChange={(ev) => change((d) => (d.inputs.paidDays = ev.target.value))} />
              <small>
                present {f.exitMonth.present}, weekly off {f.exitMonth.weeklyOff}, holiday {f.exitMonth.holiday}, leave {f.exitMonth.leave}, absent {f.exitMonth.absent}
              </small>
            </label>
            {encashCodes.map((code) => (
              <label key={code}>
                <span>{code} days to pay</span>
                <input className="detail-input" type="number" min="0" step="0.5" value={draft.inputs.encashDays[code] ?? ""} placeholder={String(f.leave[code].autoDays)} onChange={(ev) => change((d) => (d.inputs.encashDays[code] = ev.target.value))} />
                <small>earned {f.leave[code].earned}, taken {f.leave[code].used}, left {f.leave[code].left}</small>
              </label>
            ))}
            <label>
              <span>Notice days not served</span>
              <input className="detail-input" type="number" min="0" step="1" value={draft.inputs.noticeShortDays} placeholder={String(f.notice.shortAuto)} onChange={(ev) => change((d) => (d.inputs.noticeShortDays = ev.target.value))} />
              <small>{f.notice.applies ? `${f.notice.required} needed, ${f.notice.served} served` : "no recovery for this exit type"}</small>
            </label>
            <label>
              <span>Loan / advance balance (₹)</span>
              <input className="detail-input" type="number" min="0" step="1" value={draft.inputs.loanBalance} placeholder={String(f.loan.auto)} onChange={(ev) => change((d) => (d.inputs.loanBalance = ev.target.value))} />
              <small>{f.loan.note}</small>
            </label>
          </div>
          {dirty && <p className="fnf-hint">Changed inputs take effect on Save draft (figures are worked out again).</p>}
        </div>
      )}

      <div className="fnf-sides">
        {table("Earnings", earn, "earning")}
        {table("Deductions", ded, "deduction")}
      </div>

      <div className={`card fnf-net ${totals.net < 0 ? "is-minus" : ""}`}>
        <div>
          <span>{totals.net >= 0 ? "Net payable to the employee" : "Net recoverable from the employee"}</span>
          <small>Rupees {inWords(totals.net)} only</small>
        </div>
        <b>{rupees(Math.abs(totals.net))}</b>
      </div>

      {(editable || s?.notes) && (
        <div className="card fnf-notes">
          <h3 className="tax-h3">Notes</h3>
          {editable ? (
            <textarea className="detail-input fnf-textarea" rows="2" value={draft.notes} onChange={(ev) => change((d) => (d.notes = ev.target.value))} placeholder="Printed on the statement (optional)" />
          ) : (
            <p className="fnf-note-text">{s.notes}</p>
          )}
        </div>
      )}

      {!data.estimate && (
        <div className="fnf-actions">
          {editable && (
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
              {busy ? "Saving…" : s ? "Save draft" : "Start F&F (save draft)"}
            </button>
          )}
          {s?.status === "Draft" && can("fnf.approve") && (
            <button type="button" className="btn btn-approve" onClick={approve} disabled={busy || dirty} title={dirty ? "Save the draft first" : undefined}>
              Approve
            </button>
          )}
          {s?.status === "Approved" && can("fnf.approve") && (
            <>
              <button type="button" className="btn btn-primary" onClick={() => setDialog("paid")} disabled={busy}>Mark paid</button>
              <button type="button" className="btn" onClick={() => setDialog("back")} disabled={busy}>Send back</button>
            </>
          )}
          {s?.status === "Draft" && can("fnf.edit") && (
            <button type="button" className="btn btn-danger-outline" onClick={discard} disabled={busy}>Delete draft</button>
          )}
          {!s && !can("fnf.edit") && <span className="tax-muted">Not started yet.</span>}
          {s?.status === "Paid" && <span className="tax-muted">Paid on {s.paidOn} ({s.paymentRef}) by {s.paidBy}.</span>}
        </div>
      )}

      {s?.history?.length > 0 && (
        <div className="card fnf-history">
          <h3 className="tax-h3">History</h3>
          <ul>
            {s.history.map((h, n) => (
              <li key={n}>
                <b>{h.action}</b> by {h.by || "–"}, {new Date(h.at).toLocaleString("en-GB")}
                {h.note ? ` — ${h.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      {dialog === "paid" && (
        <PaidDialog
          onClose={() => setDialog("")}
          onSave={async (body) => {
            const message = await act(() => api.post(`${path}/paid`, { lastWorkingDay: lwd, ...body }), "Marked paid.");
            if (!message) setDialog("");
            return message;
          }}
        />
      )}
      {dialog === "back" && (
        <SendBackDialog
          onClose={() => setDialog("")}
          onSave={async (body) => {
            const message = await act(() => api.post(`${path}/send-back`, { lastWorkingDay: lwd, ...body }), "Sent back to Draft.");
            if (!message) setDialog("");
            return message;
          }}
        />
      )}
    </div>
  );
}

// Estimate for someone still working: pick the employee (type-ahead), then
// the exit as it would be entered (exit type, resignation, last working day,
// notice). Opens the settlement screen as an estimate; nothing is saved.
function EstimateCard({ working, onOpen }) {
  const [employee, setEmployee] = useState(null);
  const [exitType, setExitType] = useState("Resigned");
  const [resigned, setResigned] = useState("");
  const [lwd, setLwd] = useState("");
  const [noticeServed, setNoticeServed] = useState("Yes");
  const [error, setError] = useState("");
  const change = (set) => (e) => {
    set(e.target.value);
    setError("");
  };
  function submit(e) {
    e.preventDefault();
    if (!employee) return setError("Pick the employee first.");
    if (!lwd) return setError("Pick the last working day.");
    if (resigned && resigned > lwd) return setError("The last working day can't be before the resignation date.");
    setError("");
    onOpen({
      employeeId: employee.employeeId,
      lwd: dmy(lwd),
      estimate: { exitType, noticeServed, ...(resigned ? { resignationDate: dmy(resigned) } : {}) }
    });
  }
  return (
    <form className="card fnf-estimate" onSubmit={submit} noValidate>
      <div className="fnf-estimate-head">
        <span className="fnf-estimate-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2" />
            <path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01" />
          </svg>
        </span>
        <div>
          <h3>Estimate F&amp;F for someone still working</h3>
          <p>Try a last working day to see what the employee would get. Nothing is saved.</p>
        </div>
      </div>

      <div className="fnf-estimate-grid">
        <div className="fnf-field fnf-field-wide">
          <label htmlFor="fnf-est-employee">Employee</label>
          <EmployeePicker
            id="fnf-est-employee"
            employees={working}
            value={employee}
            onChange={(picked) => {
              setEmployee(picked);
              setError("");
            }}
            placeholder={`Type a name, code, ID or department (${working.length} working)`}
          />
        </div>
        <label className="fnf-field">
          <span>Exit type</span>
          <select className="detail-input" value={exitType} onChange={change(setExitType)}>
            {EXIT_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="fnf-field">
          <span>
            Resigned on <small>optional</small>
          </span>
          <input className="detail-input" type="date" value={resigned} max={lwd || undefined} onChange={change(setResigned)} />
        </label>
        <label className="fnf-field">
          <span>Last working day</span>
          <input className="detail-input" type="date" value={lwd} min={resigned || undefined} onChange={change(setLwd)} aria-invalid={error.startsWith("Pick the last") || undefined} />
        </label>
        <label className="fnf-field">
          <span>Notice served</span>
          <select className="detail-input" value={noticeServed} onChange={change(setNoticeServed)}>
            {["Yes", "No", "Waived"].map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <button type="submit" className="btn btn-primary fnf-estimate-go">Show estimate</button>
      </div>
      {error && <p className="fnf-estimate-error" role="alert">{error}</p>}
    </form>
  );
}

export default function FnfSettlement({ onNavigate }) {
  const [data, setData] = useState(null); // { rows, working, payWithinDays }
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(null); // { employeeId, lwd, estimate? }

  async function load() {
    try {
      const { data: d } = await api.get("/fnf");
      setData(d);
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }
  useEffect(() => {
    load();
  }, []);
  useLive(["fnf", "employees"], () => !open && load());

  if (open) {
    return (
      <SettlementView
        key={`${open.employeeId}|${open.lwd}`}
        target={open}
        onBack={() => {
          setOpen(null);
          load();
        }}
      />
    );
  }

  const q = search.trim().toLowerCase();
  const all = (data?.rows || []).filter(
    (r) => !q || r.name.toLowerCase().includes(q) || r.employeeId.toLowerCase().includes(q) || String(r.cosecId).includes(q)
  );
  const count = (st) => all.filter((r) => r.status === st).length;
  const shown = status ? all.filter((r) => r.status === status) : all;
  const today = todayIso();

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">F&amp;F Settlement</h1>
          <p className="page-subtitle">
            Full and final settlement of employees who left (Employees page › Exit). Pay within {data?.payWithinDays ?? 2} working days of the last working day.
          </p>
        </div>
      </div>

      {error && (
        <div className="error-banner">
          <span>{error}</span>
          <button className="btn" onClick={load}>Retry</button>
        </div>
      )}
      {!data && !error && <Loader text="Loading settlements…" />}

      {data && data.rows.length === 0 && (
        <div className="card fnf-empty">
          <span className="fnf-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
              <path d="M9 16l-4-4 4-4" />
              <path d="M5 12h10" />
            </svg>
          </span>
          <div className="fnf-empty-text">
            <h3>No one has left yet</h3>
            <p>
              When an exit is entered on the Employees page (Edit › Exit), the employee shows up here for F&amp;F. To see what
              someone still working would get, use the estimate below.
            </p>
          </div>
          {onNavigate && (
            <button type="button" className="btn" onClick={() => onNavigate("employees")}>
              Go to Employees
            </button>
          )}
        </div>
      )}

      {data && data.rows.length > 0 && (
        <>
          <div className="loan-bar">
            <div className="segmented" role="group" aria-label="Status">
              {["", ...STATUSES].map((st) => (
                <button key={st || "all"} type="button" className={status === st ? "active" : undefined} aria-pressed={status === st} onClick={() => setStatus(st)}>
                  {st || "All"} <b>{st ? count(st) : all.length}</b>
                </button>
              ))}
            </div>
            <input className="loan-search" type="search" placeholder="Search name, code or ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employee" />
          </div>

          {shown.length === 0 ? (
            <div className="card">
              <p className="state-panel">No settlements match.</p>
            </div>
          ) : (
            <div className="card emp-list-card">
              <div className="table-scroll emp-list-scroll">
                <table className="people-table emp-list-table loan-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Department</th>
                      <th>Exit</th>
                      <th>Pay by</th>
                      <th>Status</th>
                      <th className="loan-num">Net</th>
                      <th aria-label="Open" />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const payIso = r.payBy ? r.payBy.split("-").reverse().join("-") : "";
                      const late = r.status !== "Paid" && payIso && payIso < today && !r.rejoinDate;
                      return (
                        <tr key={`${r.employeeId}|${r.lastWorkingDay}`} className="tax-row" tabIndex={0} onClick={() => setOpen({ employeeId: r.employeeId, lwd: r.lastWorkingDay })} onKeyDown={(e) => e.key === "Enter" && setOpen({ employeeId: r.employeeId, lwd: r.lastWorkingDay })}>
                          <td>
                            <span className="loan-who">
                              <b>{r.name}</b>
                              <small>{r.employeeId}{r.cosecId !== r.employeeId ? ` · ID ${r.cosecId}` : ""}</small>
                            </span>
                          </td>
                          <td>{r.department || "–"}</td>
                          <td>
                            <span className="loan-who">
                              {r.exitType || "–"} · {r.lastWorkingDay}
                              <small>
                                {r.resignationDate ? `resigned ${r.resignationDate}` : "no resignation date"} · notice {r.noticeServed || "–"}
                                {r.rejoinDate ? ` · rejoined ${r.rejoinDate}` : ""}
                              </small>
                            </span>
                          </td>
                          <td className={late ? "tax-bad" : undefined}>{r.payBy || "–"}{late ? " (late)" : ""}</td>
                          <td>
                            <span className={`pill ${PILL[r.status] || "pill-muted"}`}>{r.status}</span>
                            {r.paidOn && <small className="loan-asked">paid {r.paidOn}</small>}
                          </td>
                          <td className="loan-num">{r.net == null ? "–" : rupees(r.net)}</td>
                          <td className="loan-actions">
                            <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setOpen({ employeeId: r.employeeId, lwd: r.lastWorkingDay }); }}>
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
          )}
        </>
      )}

      {data && <EstimateCard working={data.working} onOpen={setOpen} />}
    </div>
  );
}
