import { useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { useLive } from "../api/live";
import Loader from "../components/Loader";
import { useConfirm } from "../components/ConfirmDialog";
import { isActive } from "../utils/employeeStatus";
import { isoOf, monthLabel, rupees } from "../utils/attendanceMarks";
import { downloadPayComponentTemplate, planPayComponents, readPayComponentSheet } from "../utils/importPayComponents";

// Payroll > Add-on / Less-on: HR's own extra pay (Add-on) and deductions
// (Less-on). "Employee amounts" gives a component to employees for one month or
// every month; "Components" is the list of codes and names. Monthly Salary and
// Attendance Register > Month summary count them in the net salary.
// Server: server/payComponents.
const thisMonth = () => isoOf(new Date()).slice(0, 7);
const errorText = (err) => err.response?.data?.message || err.message;
const TYPE = { addon: "Add-on", lesson: "Less-on" };
const cosecIdOf = (e) => String(e.initialsNo || e.employeeId || "").trim();
const monthsText = (a) => (a.to === a.from ? monthLabel(a.from) : a.to ? `${monthLabel(a.from)} to ${monthLabel(a.to)}` : `Every month from ${monthLabel(a.from)}`);

export default function PayComponents() {
  const { can } = useAuth();
  const canChange = can("attendance.mark");
  const confirm = useConfirm();
  const [view, setView] = useState("amounts");
  const [data, setData] = useState(null); // { components, amounts }
  const [employees, setEmployees] = useState([]);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [month, setMonth] = useState(thisMonth);
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState(null); // { kind: "give" | "component" | "rename" | "stop", item }

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.get("/pay-components/amounts"), api.get("/employees")])
      .then(([amounts, list]) => {
        if (cancelled) return;
        setData(amounts.data);
        setEmployees(Array.isArray(list.data) ? list.data : []);
        setError("");
      })
      .catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [reload]);
  useLive(["marks", "employees"], () => setReload((n) => n + 1));

  const people = useMemo(() => new Map(employees.map((e) => [cosecIdOf(e), e])), [employees]);
  const components = data?.components || [];
  const componentOf = new Map(components.map((c) => [c.code, c]));
  const q = search.trim().toLowerCase();
  const rows = (data?.amounts || []).filter(
    (a) =>
      (!month || (a.from <= month && (!a.to || a.to >= month))) &&
      (!code || a.code === code) &&
      (!q || [a.employeeId, people.get(a.employeeId)?.employeeId, people.get(a.employeeId)?.name].some((v) => String(v ?? "").toLowerCase().includes(q)))
  );
  const total = (type) => rows.filter((a) => componentOf.get(a.code)?.type === type).reduce((sum, a) => sum + a.amount, 0);

  function done(text) {
    setDialog(null);
    setNotice(text);
    setError("");
    setReload((n) => n + 1);
  }
  async function run(action, text) {
    setError("");
    setNotice("");
    try {
      await action();
      done(text);
    } catch (err) {
      setError(errorText(err));
    }
  }
  async function removeAmount(a) {
    const name = `${componentOf.get(a.code)?.name} of ${rupees(a.amount)} for ${people.get(a.employeeId)?.name || a.employeeId}`;
    const ok = await confirm({
      title: "Delete this amount?",
      message: `${name} (${monthsText(a)}) is taken out of every month it counts in. To end it from a month on and keep the earlier months, use Stop.`,
      confirmLabel: "Delete",
      danger: true
    });
    if (ok) run(() => api.delete(`/pay-components/amounts/${a.id}`), `${name} deleted.`);
  }
  // Download template / Upload amounts: the Excel way in, for many employees
  // and components at once (utils/importPayComponents.js). What it would save
  // is shown first; the server checks every row again.
  const uploadInput = useRef(null);
  const [busy, setBusy] = useState("");
  const sheetMonth = month || thisMonth();
  async function downloadTemplate() {
    setError("");
    setNotice("");
    setBusy("Preparing…");
    try {
      const list = employees
        .filter((e) => cosecIdOf(e) && isActive(e))
        .map((e) => ({ id: cosecIdOf(e), name: e.name || "" }))
        .sort((a, b) => a.name.localeCompare(b.name));
      await downloadPayComponentTemplate({ components: components.filter((c) => c.active), employees: list, month: sheetMonth });
      setNotice(`Template downloaded for ${monthLabel(sheetMonth)} with ${list.length} employees. Fill Component Code and Amount, then Upload amounts.`);
    } catch (err) {
      setError(`Template not downloaded: ${errorText(err)}`);
    } finally {
      setBusy("");
    }
  }
  async function readUpload(file) {
    if (!file) return;
    setError("");
    setNotice("");
    setBusy("Reading…");
    try {
      const sheetRows = await readPayComponentSheet(file);
      if (!sheetRows.length) throw new Error("no row has a component and an amount. Fill the template and upload it again.");
      const plan = planPayComponents(sheetRows, { components, people, amounts: data.amounts, month: sheetMonth });
      setDialog({ kind: "upload", item: plan });
    } catch (err) {
      setError(`Not uploaded: ${errorText(err)}`);
    } finally {
      setBusy("");
    }
  }

  async function removeComponent(c) {
    const ok = await confirm({ title: `Delete ${c.name}?`, message: "Nobody has been given it yet.", confirmLabel: "Delete", danger: true });
    if (ok) run(() => api.delete(`/pay-components/${c.code}`), `${c.name} deleted.`);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Add-on / Less-on</h1>
          <p className="page-subtitle">Extra pay and deductions per employee. They count in the net salary by themselves: Monthly Salary, Month summary and the bank file.</p>
        </div>
        {canChange && data && (
          <div className="page-header-actions">
            {view === "amounts" ? (
              <>
                <button type="button" className="btn" onClick={downloadTemplate} disabled={!!busy}>
                  Download template
                </button>
                <button type="button" className="btn" onClick={() => uploadInput.current?.click()} disabled={!!busy}>
                  {busy || "Upload amounts"}
                </button>
                <input
                  ref={uploadInput}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    readUpload(file);
                  }}
                />
                <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: "give" })}>
                  + Give to employees
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: "component" })}>
                + New component
              </button>
            )}
          </div>
        )}
      </div>

      <div className="loan-bar">
        <div className="segmented" role="group" aria-label="View">
          {[
            ["amounts", "Employee amounts"],
            ["components", "Components"]
          ].map(([key, label]) => (
            <button key={key} type="button" className={view === key ? "active" : undefined} aria-pressed={view === key} onClick={() => setView(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => (data ? setError("") : setReload((n) => n + 1))}>
            {data ? "Dismiss" : "Try again"}
          </button>
        </div>
      )}
      {notice && !error && (
        <div className="detail-banner" role="status">
          <span>{notice}</span>
        </div>
      )}
      {!data && !error && <Loader text="Loading…" />}

      {data && view === "amounts" && (
        <>
          <div className="filters">
            <div className="field-group">
              <label htmlFor="pc-month">Counts in month</label>
              <input id="pc-month" type="month" min="2000-01" value={month} onChange={(e) => setMonth(e.target.value)} />
            </div>
            <div className="field-group">
              <label htmlFor="pc-code">Component</label>
              <select id="pc-code" value={code} onChange={(e) => setCode(e.target.value)}>
                <option value="">All components</option>
                {components.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="pc-search">Search Employee</label>
              <input id="pc-search" type="search" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <p className="ar-note">
            {month ? `${monthLabel(month)}: ` : "All months, monthly amounts: "}Add-on {rupees(total("addon"))}, Less-on {rupees(total("lesson"))}. The full amount counts whatever the days worked. No PF or ESIC is cut on Add-ons.
          </p>
          <div className="card emp-list-card">
            {rows.length === 0 ? (
              <p className="state-panel">{data.amounts.length ? "No amounts match." : `No amounts yet.${canChange ? " Add them with + Give to employees." : ""}`}</p>
            ) : (
              <div className="table-scroll emp-list-scroll">
                <table className="people-table emp-list-table loan-table">
                  <thead>
                    <tr>
                      <th>Emp ID</th>
                      <th>Name</th>
                      <th>Component</th>
                      <th>Type</th>
                      <th className="loan-num">Amount a month</th>
                      <th>Months</th>
                      <th>Note</th>
                      {canChange && <th aria-label="Actions" />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => {
                      const c = componentOf.get(a.code);
                      const person = people.get(a.employeeId);
                      return (
                        <tr key={a.id}>
                          <td>
                            <span className="loan-who">
                              {person?.employeeId || a.employeeId}
                              {person && person.employeeId !== a.employeeId && <small>{a.employeeId}</small>}
                            </span>
                          </td>
                          <td>{person?.name || "–"}</td>
                          <td>{c?.name || a.code}</td>
                          <td>
                            <TypePill type={c?.type} />
                          </td>
                          <td className="loan-num">
                            <b>{rupees(a.amount)}</b>
                          </td>
                          <td>{monthsText(a)}</td>
                          <td className="loan-reason">
                            {a.note || "–"}
                            {a.by && <small className="loan-asked">by {a.by}</small>}
                          </td>
                          {canChange && (
                            <td className="loan-actions">
                              {a.to !== a.from && (
                                <button type="button" className="loan-link" onClick={() => setDialog({ kind: "stop", item: a })}>
                                  Stop
                                </button>
                              )}
                              <button type="button" className="loan-link" onClick={() => removeAmount(a)}>
                                Delete
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {data && view === "components" && (
        <>
          <p className="ar-note">Incentive and Loan Recovery are not in this list: Incentive is typed in Attendance Register &gt; Month summary, and Loan Recovery is the EMI from Employee Loan.</p>
          <div className="card emp-list-card">
            <div className="table-scroll emp-list-scroll">
              <table className="people-table emp-list-table loan-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Status</th>
                    {canChange && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {["addon", "lesson"].flatMap((type) =>
                    components
                      .filter((c) => c.type === type)
                      .map((c) => (
                        <tr key={c.code}>
                          <td>
                            <TypePill type={c.type} />
                          </td>
                          <td>{c.code}</td>
                          <td>{c.name}</td>
                          <td>{c.active ? "In use" : "Switched off"}</td>
                          {canChange && (
                            <td className="loan-actions">
                              <button type="button" className="loan-link" onClick={() => setDialog({ kind: "rename", item: c })}>
                                Rename
                              </button>
                              <button
                                type="button"
                                className="loan-link"
                                title={c.active ? "Not offered for new amounts; amounts already given still count" : undefined}
                                onClick={() => run(() => api.put(`/pay-components/${c.code}`, { active: !c.active }), c.active ? `${c.name} switched off. Amounts already given still count.` : `${c.name} switched on.`)}
                              >
                                {c.active ? "Switch off" : "Switch on"}
                              </button>
                              {!c.standard && !c.used && (
                                <button type="button" className="loan-link" onClick={() => removeComponent(c)}>
                                  Delete
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {dialog?.kind === "give" && <GiveDialog components={components.filter((c) => c.active)} employees={employees} onClose={() => setDialog(null)} onDone={done} onSaved={() => setReload((n) => n + 1)} />}
      {dialog?.kind === "upload" && <UploadDialog plan={dialog.item} onClose={() => setDialog(null)} onDone={done} onSaved={() => setReload((n) => n + 1)} />}
      {(dialog?.kind === "component" || dialog?.kind === "rename") && <ComponentDialog item={dialog.item} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "stop" && (
        <StopDialog item={dialog.item} title={`${componentOf.get(dialog.item.code)?.name}, ${people.get(dialog.item.employeeId)?.name || dialog.item.employeeId}`} onClose={() => setDialog(null)} onDone={done} />
      )}
    </div>
  );
}

const TypePill = ({ type }) => <span className={`pill ${type === "lesson" ? "pill-left" : "pill-good"}`}>{TYPE[type] || "–"}</span>;

// The frame of the three dialogs: form, error line, Cancel and save.
function Dialog({ title, note, saveLabel, onSave, onClose, disabled, wide, children }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <form className={`modal-card dept-modal loan-detail${wide ? " pc-upload" : ""}`} role="dialog" aria-modal="true" aria-labelledby="pc-title" onSubmit={submit}>
        <div className="loan-detail-head">
          <div>
            <h2 id="pc-title">{title}</h2>
            {note && <p>{note}</p>}
          </div>
        </div>
        <div className="loan-detail-body">
          {children}
          {error && (
            <p className="dept-modal-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || disabled}>
            {saving ? "Saving…" : saveLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

function ComponentDialog({ item, onClose, onDone }) {
  const [type, setType] = useState("addon");
  const [code, setCode] = useState("");
  const [name, setName] = useState(item?.name || "");
  async function save() {
    if (item) await api.put(`/pay-components/${item.code}`, { name });
    else await api.post("/pay-components", { type, code, name });
    onDone(item ? `${item.code} is now "${name.trim()}".` : `${name.trim()} added. Give it to employees under Employee amounts.`);
  }
  return (
    <Dialog title={item ? `Rename ${item.name}` : "New component"} note={item ? `Code ${item.code} stays the same.` : "Code and name must not be used already. The code and type cannot be changed later."} saveLabel={item ? "Save" : "Add component"} onSave={save} onClose={onClose} disabled={!name.trim() || (!item && !code.trim())}>
      <div className="loan-form-row">
        {!item && (
          <>
            <label>
              Type
              <select className="dept-modal-input" value={type} onChange={(e) => setType(e.target.value)}>
                <option value="addon">Add-on (adds to salary)</option>
                <option value="lesson">Less-on (deducted from salary)</option>
              </select>
            </label>
            <label>
              Code
              <input className="dept-modal-input" value={code} maxLength={30} placeholder="e.g. CANTEEN" onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[ -]/g, "_"))} />
            </label>
          </>
        )}
        <label>
          Name
          <input className="dept-modal-input" value={name} maxLength={60} placeholder="e.g. Canteen" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}

function StopDialog({ item, title, onClose, onDone }) {
  const now = thisMonth();
  const [to, setTo] = useState(now < item.from ? item.from : now);
  async function save() {
    await api.post(`/pay-components/amounts/${item.id}/stop`, { to });
    onDone(`${title}: last month is ${monthLabel(to)}.`);
  }
  return (
    <Dialog title={`Stop ${title}`} note={`${rupees(item.amount)} a month. ${monthsText(item)}.`} saveLabel="Stop" onSave={save} onClose={onClose} disabled={!to}>
      <div className="loan-form-row">
        <label>
          Last month it counts
          <input className="dept-modal-input" type="month" min={item.from} max={item.to || undefined} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
    </Dialog>
  );
}

// One component and amount for one or many employees.
function GiveDialog({ components, employees, onClose, onDone, onSaved }) {
  const [code, setCode] = useState("");
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState(thisMonth);
  const [repeat, setRepeat] = useState("once");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState(() => new Set()); // COSEC IDs
  const [department, setDepartment] = useState("");
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(null); // { saved, rows }

  const active = useMemo(
    () => employees.filter((e) => cosecIdOf(e) && (isActive(e) || picked.has(cosecIdOf(e)))).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [employees, picked]
  );
  const nameOf = (id) => employees.find((e) => cosecIdOf(e) === id)?.name || id;
  const departments = [...new Set(active.map((e) => e.department).filter(Boolean))].sort();
  const q = search.trim().toLowerCase();
  const shown = active.filter((e) => (!department || e.department === department) && (!q || [e.name, e.employeeId, cosecIdOf(e)].some((v) => String(v).toLowerCase().includes(q))));
  const allShown = shown.length > 0 && shown.every((e) => picked.has(cosecIdOf(e)));
  const component = components.find((c) => c.code === code);
  const money = Number(amount);
  const ready = component && Number.isInteger(money) && money > 0 && from && (repeat !== "until" || to) && picked.size > 0;

  function toggle(ids, on) {
    setPicked((old) => {
      const next = new Set(old);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  }
  async function save() {
    setFailed(null);
    const { data } = await api.post("/pay-components/amounts", {
      employeeIds: [...picked],
      code,
      amount: money,
      from,
      to: repeat === "once" ? from : repeat === "until" ? to : "",
      note
    });
    const text = `${component.name} of ${rupees(money)} given to ${data.saved} ${data.saved === 1 ? "employee" : "employees"}.`;
    if (!data.failed.length) return onDone(text);
    // Stay open with only the ones not saved picked.
    setFailed({ saved: data.saved, rows: data.failed });
    setPicked(new Set(data.failed.map((f) => f.employeeId)));
    onSaved();
  }

  return (
    <Dialog title="Give Add-on / Less-on" note="The same amount for every employee picked below." saveLabel={`Save for ${picked.size} ${picked.size === 1 ? "employee" : "employees"}`} onSave={save} onClose={onClose} disabled={!ready}>
      <div className="loan-form-row">
        <label>
          Component
          <select className="dept-modal-input" value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">Select…</option>
            {["addon", "lesson"].map((type) => (
              <optgroup key={type} label={TYPE[type]}>
                {components
                  .filter((c) => c.type === type)
                  .map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Amount a month (₹)
          <input className="dept-modal-input" type="number" min="1" max="1000000" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          Month
          <input className="dept-modal-input" type="month" min="2000-01" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          How long
          <select className="dept-modal-input" value={repeat} onChange={(e) => setRepeat(e.target.value)}>
            <option value="once">This month only</option>
            <option value="always">Every month until stopped</option>
            <option value="until">Every month up to…</option>
          </select>
        </label>
        {repeat === "until" && (
          <label>
            Last month
            <input className="dept-modal-input" type="month" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        )}
        <label>
          Note (optional)
          <input className="dept-modal-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {failed && (
        <div className="error-banner" role="alert">
          <span>
            {failed.saved ? `${failed.saved} saved. ` : ""}Not saved: {failed.rows.map((f) => `${nameOf(f.employeeId)} (${f.message})`).join("; ")}
          </span>
        </div>
      )}
      <div className="loan-form-row">
        <label>
          Department
          <select className="dept-modal-input" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {departments.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Search
          <input className="dept-modal-input" type="search" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>
      <div className="pc-people">
        <label className="pc-person">
          <input type="checkbox" checked={allShown} disabled={!shown.length} onChange={(e) => toggle(shown.map(cosecIdOf), e.target.checked)} />
          <b>All {shown.length} shown</b>
          <span>{picked.size} picked</span>
        </label>
        {shown.map((e) => {
          const id = cosecIdOf(e);
          return (
            <label key={id} className="pc-person">
              <input type="checkbox" checked={picked.has(id)} onChange={(ev) => toggle([id], ev.target.checked)} />
              {e.name}
              <span>{[e.employeeId, e.department].filter(Boolean).join(" · ")}</span>
            </label>
          );
        })}
      </div>
    </Dialog>
  );
}

// What an uploaded sheet would save, shown before anything is saved.
function UploadDialog({ plan, onClose, onDone, onSaved }) {
  const [items, setItems] = useState(plan.items);
  const [problems, setProblems] = useState(plan.problems);
  const total = (type) => items.filter((i) => i.type === type).reduce((sum, i) => sum + i.amount, 0);

  async function save() {
    let saved = 0;
    const failed = [];
    for (let at = 0; at < items.length; at += 500) {
      const { data } = await api.post("/pay-components/amounts/bulk", {
        items: items.slice(at, at + 500).map((i) => ({ row: i.at, employeeId: i.employeeId, code: i.code, amount: i.amount, from: i.from, to: i.to, note: i.note }))
      });
      saved += data.saved;
      failed.push(...data.failed);
    }
    const text = `${saved} ${saved === 1 ? "amount" : "amounts"} saved from the sheet. They are in Monthly Salary and Month summary.`;
    if (!failed.length) return onDone(text);
    // Stay open with only the rows the server would not take.
    const rows = new Set(failed.map((f) => f.row));
    setItems(items.filter((i) => rows.has(i.at)));
    setProblems(failed.map((f) => `Row ${f.row}, ${f.employeeId}: ${f.message}`));
    onSaved();
  }

  return (
    <Dialog
      title="Upload Add-on / Less-on"
      note={items.length ? "Check the rows below, then save. Nothing is saved until you do." : "No row can be saved. Fix the sheet and upload it again."}
      saveLabel={`Save ${items.length} ${items.length === 1 ? "amount" : "amounts"}`}
      onSave={save}
      onClose={onClose}
      disabled={!items.length}
      wide
    >
      {items.length > 0 && (
        <p className="ar-note">
          {items.length} {items.length === 1 ? "row" : "rows"} ready: Add-on {rupees(total("addon"))}, Less-on {rupees(total("lesson"))} a month.
          {problems.length ? ` ${problems.length} ${problems.length === 1 ? "row is" : "rows are"} left out, listed below.` : ""}
        </p>
      )}
      {items.length > 0 && (
        <div className="table-scroll pc-upload-rows">
          <table className="people-table emp-list-table loan-table">
            <thead>
              <tr>
                <th>Row</th>
                <th>Emp ID</th>
                <th>Name</th>
                <th>Component</th>
                <th>Type</th>
                <th className="loan-num">Amount a month</th>
                <th>Months</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={`${i.at}-${i.employeeId}-${i.code}`}>
                  <td>{i.at}</td>
                  <td>{i.employeeId}</td>
                  <td>{i.name || "–"}</td>
                  <td>{i.componentName}</td>
                  <td>
                    <TypePill type={i.type} />
                  </td>
                  <td className="loan-num">
                    <b>{rupees(i.amount)}</b>
                  </td>
                  <td>{monthsText(i)}</td>
                  <td className="loan-reason">{i.note || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {problems.length > 0 && (
        <div className="pc-problems">
          <b>
            {problems.length} {problems.length === 1 ? "row" : "rows"} not saved
          </b>
          <ul>
            {problems.map((text, at) => (
              <li key={at}>{text}</li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
