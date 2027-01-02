import { useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { useConfirm } from "../components/ConfirmDialog";
import EmployeePicker from "../components/EmployeePicker";
import Loader from "../components/Loader";
import { useLive } from "../api/live";
import { downloadLeaveSheet, planLeaveSheet, readLeaveSheet } from "../utils/leaveBalanceSheet";

// Leave: apply leave for an employee, approve / reject / cancel it, see each
// employee's balance per financial year (April to March) and set up the leave
// types. PL, CL, SL and LWP are built in (HR sets their days a year); HR can
// add more types beside them. Sundays are not counted as leave days. Approved
// leave shows in the Daily Register on that employee's day.
// Server: server/leave (GET/POST /api/leave/...).

const STATUSES = ["Pending", "Approved", "Rejected", "Cancelled", "All"];
const STATUS_PILL = { Pending: "lv-st-pending", Approved: "lv-st-approved", Rejected: "lv-st-rejected", Cancelled: "lv-st-cancelled" };
// Colour family per built-in type; added types share a neutral one.
const TYPE_TONE = { PL: "gold", CL: "teal", SL: "green", LWP: "red" };
const tone = (code) => TYPE_TONE[code] || "grey";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-11-08" -> "8 Nov 2026" (year left out when withYear is false)
const niceDate = (iso, withYear = true) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${withYear ? ` ${y}` : ""}`;
};
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const currentFy = () => {
  const d = new Date();
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
};
const fyOfIso = (iso) => (Number(iso.slice(5, 7)) >= 4 ? Number(iso.slice(0, 4)) : Number(iso.slice(0, 4)) - 1);
const fyLabel = (fy) => `${fy}-${String(fy + 1).slice(2)}`;
const errorText = (err) => err.response?.data?.message || err.message;
const initials = (name) =>
  String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Sundays are the weekly off; mirrors server leave/leaveDays.js.
function countDays(from, to, half) {
  if (!from || !to || to < from) return 0;
  let n = 0;
  const end = new Date(`${to}T00:00:00Z`);
  for (let d = new Date(`${from}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0) n += half ? 0.5 : 1;
  }
  return n;
}

// "12 Nov → 14 Nov 2026" or "8 Nov 2026"
function dateRange(from, to) {
  if (!to || to === from) return niceDate(from);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${niceDate(from, !sameYear)} → ${niceDate(to)}`;
}

// A popup: dark backdrop, card, Escape closes it.
function Modal({ title, subtitle, onClose, busy, wide, children, footer, onSubmit }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="lvm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className={`lvm ${wide ? "lvm-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lvm-title"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
      >
        <header className="lvm-head">
          <div>
            <h2 id="lvm-title">{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="lvm-close" aria-label="Close" onClick={onClose} disabled={busy}>
            ×
          </button>
        </header>
        <div className="lvm-body">{children}</div>
        {footer && <footer className="lvm-foot">{footer}</footer>}
      </form>
    </div>
  );
}

// Each view is its own item in the Leave menu (App.jsx: leave, leaveTypes,
// leaveSetup, leaveBalances).
const VIEWS = {
  requests: {
    title: "Leave",
    subtitle: "Apply and approve leave. Sundays are not counted."
  },
  types: {
    title: "Leave Types",
    subtitle: "Every kind of leave: its code, pay, default days a year and whether it is an Attendance Register mark."
  },
  setup: {
    title: "Employee Leave Setup",
    subtitle: "Each employee's own days a year of each leave. Blank = the leave type's default; 0 = the employee doesn't get it."
  },
  balances: {
    title: "Leave Balances",
    subtitle: "What each employee has left this financial year (April–March). Sundays are not counted."
  }
};

export default function Leave({ view = "requests" }) {
  const { can } = useAuth();
  const page = VIEWS[view] || VIEWS.requests;
  const [types, setTypes] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [apps, setApps] = useState(null); // every application, all statuses
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");

  async function loadTypes() {
    const { data } = await api.get("/leave/types");
    setTypes(data.types);
  }
  async function loadApps() {
    try {
      const { data } = await api.get("/leave/applications", { params: { status: "All" } });
      setApps(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(errorText(err));
    }
  }

  // Live refresh: an employee applied / cancelled in the app, or another HR
  // user approved.
  useLive(["leave"], () => {
    if (view === "requests") loadApps();
    loadTypes().catch(() => {});
  });

  useEffect(() => {
    loadTypes().catch((err) => setError(errorText(err)));
    if (view === "requests") loadApps();
    api
      .get("/leave/employees")
      .then(({ data }) => setEmployees(Array.isArray(data) ? data : []))
      .catch((err) => setError(errorText(err)));
  }, []);

  // Top cards: what needs a decision, who is away today, this month's leave.
  const today = todayIso();
  const month = today.slice(0, 7);
  const summary = useMemo(() => {
    const list = apps || [];
    const approved = list.filter((a) => a.status === "Approved");
    return {
      pending: list.filter((a) => a.status === "Pending").length,
      awayToday: approved.filter((a) => a.fromDate <= today && a.toDate >= today),
      monthDays: approved.filter((a) => a.fromDate.slice(0, 7) === month || a.toDate.slice(0, 7) === month).reduce((s, a) => s + a.days, 0)
    };
  }, [apps, today, month]);

  return (
    <div className="lv-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{page.title}</h1>
          <p className="page-subtitle">{page.subtitle}</p>
        </div>
        {view === "requests" && can("leave.apply") && (
          <div className="page-header-actions">
            <button type="button" className="btn btn-primary" onClick={() => setApplying(true)}>
              + Apply leave
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}

      {view === "requests" && (
      <div className="lv-stats">
        <div className="lv-stat lv-stat-pending">
          <span>Waiting for approval</span>
          <b>{apps ? summary.pending : "–"}</b>
          <small>{summary.pending ? "Decide them below" : "Nothing pending"}</small>
        </div>
        <div className="lv-stat">
          <span>On leave today</span>
          <b>{apps ? summary.awayToday.length : "–"}</b>
          <small title={summary.awayToday.map((a) => a.name).join(", ")}>
            {summary.awayToday.length ? summary.awayToday.slice(0, 3).map((a) => a.name.split(" ")[0]).join(", ") + (summary.awayToday.length > 3 ? "…" : "") : "Everyone in"}
          </small>
        </div>
        <div className="lv-stat">
          <span>Approved this month</span>
          <b>{apps ? summary.monthDays : "–"}</b>
          <small>leave days in {MONTHS[Number(month.slice(5)) - 1]}</small>
        </div>
      </div>
      )}

      {view === "requests" && <Applications apps={apps} types={types} can={can} onChanged={loadApps} onError={setError} />}
      {view === "balances" && <Balances employees={employees} can={can} />}
      {view === "types" && <LeaveTypes types={types} onSaved={setTypes} can={can} />}
      {view === "setup" && <EmployeeLeaveSetup types={types} employees={employees} can={can} />}

      {applying && (
        <ApplyDialog
          types={types.filter((t) => t.active)}
          employees={employees}
          onClose={() => setApplying(false)}
          onSaved={() => {
            setApplying(false);
            loadApps();
          }}
        />
      )}
    </div>
  );
}

// ---------- Requests ----------

function Applications({ apps, types, can, onChanged, onError }) {
  const confirm = useConfirm();
  const [status, setStatus] = useState("Pending");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");

  const typeName = (code) => types.find((t) => t.code === code)?.name || code;
  const q = search.trim().toLowerCase();
  const counts = Object.fromEntries(STATUSES.map((s) => [s, (apps || []).filter((a) => s === "All" || a.status === s).length]));
  const shown = (apps || [])
    .filter((r) => status === "All" || r.status === status)
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.employeeId.includes(q) || (r.department || "").toLowerCase().includes(q))
    .sort((a, b) => (status === "Pending" ? a.fromDate.localeCompare(b.fromDate) : b.fromDate.localeCompare(a.fromDate)));

  async function act(row, action) {
    const labels = { Approved: "Approve", Rejected: "Reject", cancel: "Cancel" };
    const sure = await confirm({
      title: `${labels[action]} ${typeName(row.type)} for ${row.name}?`,
      message: `${dateRange(row.fromDate, row.toDate)}, ${plural(row.days, "day")}.${
        action === "cancel" && row.status === "Approved" ? " The days go back to the balance and leave the Daily Register." : ""
      }`,
      confirmLabel: labels[action],
      danger: action !== "Approved"
    });
    if (!sure) return;
    setBusy(row._id);
    try {
      if (action === "cancel") await api.post(`/leave/applications/${row._id}/cancel`);
      else await api.post(`/leave/applications/${row._id}/decision`, { status: action });
      await onChanged();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="lv-panel">
      <div className="lv-toolbar">
        <div className="lv-chips" role="group" aria-label="Status">
          {STATUSES.map((s) => (
            <button key={s} type="button" className={`lv-chip ${status === s ? "active" : ""}`} aria-pressed={status === s} onClick={() => setStatus(s)}>
              {s}
              <span>{apps ? counts[s] : ""}</span>
            </button>
          ))}
        </div>
        <input className="lv-search" type="search" placeholder="Search name, ID or department" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search requests" />
      </div>

      {!apps ? (
        <Loader text="Loading leave…" />
      ) : !shown.length ? (
        <div className="lv-empty">
          <b>No {status === "All" ? "" : status.toLowerCase()} requests{q ? ` for "${search.trim()}"` : ""}.</b>
          <span>{status === "Pending" ? "New leave applications show up here for approval." : "Try another status."}</span>
        </div>
      ) : (
        <ul className="lv-list">
          {shown.map((row) => (
            <li key={row._id} className="lv-item">
              <div className="lv-person">
                <span className="lv-avatar" aria-hidden="true">
                  {initials(row.name)}
                </span>
                <div>
                  <b>{row.name}</b>
                  <span>
                    {row.employeeId}
                    {row.department ? ` · ${row.department}` : ""}
                  </span>
                </div>
              </div>
              <div className="lv-what">
                <span className={`lv-type lv-tone-${tone(row.type)}`} title={typeName(row.type)}>
                  {row.type}
                </span>
                <div>
                  <b>{dateRange(row.fromDate, row.toDate)}</b>
                  <span>
                    {row.halfDay ? "Half day" : plural(row.days, "day")} · {typeName(row.type)}
                  </span>
                </div>
              </div>
              <div className="lv-why">
                {row.reason || <i>No reason given</i>}
                {row.remarks && <span>Remark: {row.remarks}</span>}
                <span className="lv-by">
                  Applied by {row.appliedBy || "–"}
                  {row.decidedBy && ` · ${row.status.toLowerCase()} by ${row.decidedBy}`}
                </span>
              </div>
              <div className="lv-act">
                <span className={`lv-status ${STATUS_PILL[row.status] || ""}`}>{row.status}</span>
                {can("leave.approve") && (
                  <div className="lv-buttons">
                    {row.status === "Pending" && (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy === row._id} onClick={() => act(row, "Approved")}>
                          Approve
                        </button>
                        <button type="button" className="btn btn-sm" disabled={busy === row._id} onClick={() => act(row, "Rejected")}>
                          Reject
                        </button>
                      </>
                    )}
                    {["Pending", "Approved"].includes(row.status) && (
                      <button type="button" className="btn btn-sm btn-ghost" disabled={busy === row._id} onClick={() => act(row, "cancel")}>
                        Cancel
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- Apply leave popup ----------

function ApplyDialog({ types, employees, onClose, onSaved }) {
  const [employee, setEmployee] = useState(null);
  const [type, setType] = useState(types[0]?.code || "");
  const [fromDate, setFromDate] = useState(todayIso());
  const [toDateRaw, setToDate] = useState(todayIso());
  const [halfDay, setHalfDay] = useState(false);
  const [reason, setReason] = useState("");
  const [balance, setBalance] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const fy = fromDate ? fyOfIso(fromDate) : currentFy();
  useEffect(() => {
    setBalance(null);
    if (!employee) return;
    let cancelled = false;
    api
      .get("/leave/balances", { params: { fy } })
      .then(({ data }) => !cancelled && setBalance(data.rows.find((r) => r.employeeId === employee.employeeId)?.balances || {}))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [employee, fy]);

  const toDate = halfDay ? fromDate : toDateRaw < fromDate ? fromDate : toDateRaw;
  const days = countDays(fromDate, toDate, halfDay);
  const picked = types.find((t) => t.code === type);
  const left = balance?.[type]?.left;
  const short = left !== undefined && left !== null && days > left;

  async function submit() {
    if (!employee) return setError("Pick the employee first");
    if (!days) return setError("The dates cover only Sundays. Pick a working day.");
    if (!reason.trim()) return setError("Write a short reason");
    setSaving(true);
    setError("");
    try {
      await api.post("/leave/applications", { employeeId: employee.employeeId, type, fromDate, toDate, halfDay, reason: reason.trim() });
      onSaved();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Apply leave"
      subtitle="For an employee. It waits as Pending until someone approves it."
      onClose={onClose}
      busy={saving}
      wide
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !employee || !days}>
            {saving ? "Applying…" : `Apply ${days ? plural(days, "day") : "leave"}`}
          </button>
        </>
      }
    >
      <div className="lvm-step">
        <label htmlFor="lvm-employee">Employee</label>
        <EmployeePicker id="lvm-employee" autoFocus employees={employees} value={employee} onChange={setEmployee} />
      </div>

      <div className="lvm-step">
        <span className="lvm-label">Leave type</span>
        <div className="lvm-types" role="radiogroup" aria-label="Leave type">
          {types.map((t) => {
            const b = balance?.[t.code];
            return (
              <button
                key={t.code}
                type="button"
                role="radio"
                aria-checked={type === t.code}
                className={`lvm-type lv-tone-${tone(t.code)} ${type === t.code ? "active" : ""}`}
                onClick={() => setType(t.code)}
              >
                <b>{t.code}</b>
                <span>{t.name}</span>
                <small>{!employee ? (t.yearlyDays ? `${t.yearlyDays} a year` : t.paid ? "" : "Unpaid") : !b ? "…" : b.left === null ? "No limit" : `${b.left} left`}</small>
              </button>
            );
          })}
        </div>
      </div>

      <div className="lvm-step">
        <span className="lvm-label">How long</span>
        <div className="lvm-seg" role="group" aria-label="Full or half day">
          <button type="button" className={!halfDay ? "active" : undefined} aria-pressed={!halfDay} onClick={() => setHalfDay(false)}>
            Full days
          </button>
          <button type="button" className={halfDay ? "active" : undefined} aria-pressed={halfDay} onClick={() => setHalfDay(true)}>
            Half day
          </button>
        </div>
        <div className="lvm-dates">
          <label>
            {halfDay ? "Date" : "From"}
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} required />
          </label>
          {!halfDay && (
            <label>
              To
              <input type="date" value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value)} required />
            </label>
          )}
        </div>
      </div>

      <div className="lvm-step">
        <label htmlFor="lvm-reason">Reason</label>
        <textarea id="lvm-reason" rows={2} placeholder="e.g. Family function, fever" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>

      <div className={`lvm-summary ${short ? "is-short" : ""}`} aria-live="polite">
        <div>
          <span>Leave</span>
          <b>{days ? plural(days, "day") : "–"}</b>
          <small>{dateRange(fromDate, toDate)} · Sundays not counted</small>
        </div>
        {employee && left !== undefined && left !== null && (
          <div>
            <span>{picked?.code} balance FY {fyLabel(fy)}</span>
            <b>
              {left} → {Math.round((left - days) * 10) / 10}
            </b>
            <small>{short ? "Not enough left: adjust the balance first" : "after this leave"}</small>
          </div>
        )}
      </div>

      {error && (
        <p className="lvm-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

// ---------- Balances ----------

// Ticked employees, or everyone shown when none is ticked: the rows a bulk
// action works on (Leave Balances, Employee Leave Setup).
function useTicks(rows) {
  const [ticked, setTicked] = useState(() => new Set());
  const shownTicked = rows.filter((r) => ticked.has(r.employeeId));
  const all = rows.length > 0 && shownTicked.length === rows.length;
  const toggle = (id) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setTicked((current) => {
      const next = new Set(current);
      for (const r of rows) {
        if (all) next.delete(r.employeeId);
        else next.add(r.employeeId);
      }
      return next;
    });
  return {
    ticked,
    target: shownTicked.length ? shownTicked : rows,
    label: shownTicked.length ? `Ticked (${shownTicked.length})` : `Everyone shown (${rows.length})`,
    all,
    some: shownTicked.length > 0 && !all,
    toggle,
    toggleAll,
    clear: () => setTicked(new Set())
  };
}

// Header tick box that also shows "some ticked".
function TickAll({ ticks, label }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = ticks.some;
  }, [ticks.some]);
  return <input ref={ref} type="checkbox" className="lv-tick" checked={ticks.all} onChange={ticks.toggleAll} aria-label={label} />;
}

// Half days allowed, up to a year either way.
const badDaysText = (v) => {
  const text = String(v ?? "").trim();
  const n = Number(text);
  return text === "" || !Number.isFinite(n) || Math.abs(n) > 366 || (n * 2) % 1 !== 0;
};

// Days left = quota + adjustment − taken − pending, so the adjustment that
// leaves `left` days is left − quota + taken + pending.
const adjustFor = (b, left) => left - b.quota + b.used + b.pending;

// Days left of each leave per employee for a financial year. With
// leave.manage: type a cell's days left and Save (the adjustment is worked
// out), or set one leave for the ticked employees (everyone shown when none
// is ticked) at once.
function Balances({ employees, can }) {
  const editable = can("leave.manage");
  const confirm = useConfirm();
  const [fy, setFy] = useState(currentFy);
  const [data, setData] = useState(null);
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [section, setSection] = useState("");
  const [edits, setEdits] = useState({}); // "id|CL" -> days left typed
  const [bulk, setBulk] = useState({ type: "", mode: "left", days: "", note: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const fileInput = useRef(null);
  const [sheet, setSheet] = useState(null); // the uploaded Excel: { file, rows }

  async function load() {
    try {
      const { data } = await api.get("/leave/balances", { params: { fy } });
      setData(data);
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }

  useEffect(() => {
    setData(null);
    setEdits({});
    setNotice("");
    setSheet(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fy]);
  // marks: a leave mark picked in the Attendance Register changes days left.
  useLive(["leave", "employees", "marks"], () => load());

  const departments = [...new Set(employees.map((e) => e.department).filter(Boolean))].sort();
  const sections = [...new Set(employees.filter((e) => !department || e.department === department).map((e) => e.section).filter(Boolean))].sort();
  const q = search.trim().toLowerCase();
  const rows = (data?.rows || []).filter(
    (r) =>
      (!department || r.department === department) &&
      (!section || r.section === section) &&
      (!q || r.name.toLowerCase().includes(q) || r.employeeId.toLowerCase().includes(q))
  );
  const ticks = useTicks(rows);
  // LWP has no yearly limit, so there is no balance of it to show.
  const types = (data?.types || []).filter((t) => t.active && t.code !== "LWP");
  const years = [currentFy() + 1, currentFy(), currentFy() - 1, currentFy() - 2];
  const byId = new Map((data?.rows || []).map((r) => [r.employeeId, r]));

  // Edited cells whose days left differ from the balance.
  const changed = Object.entries(edits).filter(([key, value]) => {
    const [id, code] = key.split("|");
    const b = byId.get(id)?.balances[code];
    return b && b.left !== null && String(value).trim() !== "" && Number(value) !== b.left;
  });
  const invalid = changed.some(([key, value]) => {
    const [id, code] = key.split("|");
    return badDaysText(value) || badDaysText(adjustFor(byId.get(id).balances[code], Number(value)));
  });

  async function saveItems(items, message) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.put("/leave/adjustments/bulk", { fy, items });
      setNotice(message);
      await load();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveEdits() {
    const items = changed.map(([key, value]) => {
      const [employeeId, type] = key.split("|");
      const b = byId.get(employeeId).balances[type];
      return { employeeId, type, days: adjustFor(b, Number(value)), note: b.note };
    });
    if (await saveItems(items, `Saved ${plural(items.length, "balance")}.`)) setEdits({});
  }

  async function applyBulk() {
    const type = types.find((t) => t.code === bulk.type);
    if (!type) return;
    const days = Number(bulk.days);
    if (bulk.mode !== "clear" && badDaysText(bulk.days)) return setError("Write the days (halves allowed, e.g. 5 or 2.5; minus to take away)");
    const targets = ticks.target.filter((r) => r.balances[type.code] && r.balances[type.code].left !== null);
    if (!targets.length) return;
    const items = targets.map((r) => {
      const b = r.balances[type.code];
      const adjust = bulk.mode === "left" ? adjustFor(b, days) : bulk.mode === "add" ? b.adjust + days : 0;
      return { employeeId: r.employeeId, type: type.code, days: adjust, note: bulk.mode === "clear" ? "" : bulk.note.trim() || b.note };
    });
    const tooBig = items.find((item) => badDaysText(item.days));
    if (tooBig) return setError(`${tooBig.employeeId}: that would need an adjustment of ${tooBig.days} days`);
    const who = plural(items.length, "employee");
    const what =
      bulk.mode === "left"
        ? `set ${type.code} days left to ${days}`
        : bulk.mode === "add"
          ? `${days >= 0 ? "add" : "take away"} ${Math.abs(days)} ${type.code} ${Math.abs(days) === 1 ? "day" : "days"}`
          : `clear the ${type.code} adjustment`;
    const sure = await confirm({
      title: `${what[0].toUpperCase()}${what.slice(1)} for ${who}?`,
      message: `FY ${fyLabel(fy)}. ${
        bulk.mode === "clear" ? "Their balance goes back to their days a year minus what they took." : "Saved as each employee's adjustment for this year."
      }${bulk.note.trim() && bulk.mode !== "clear" ? ` Note: ${bulk.note.trim()}` : ""}`,
      confirmLabel: "Save"
    });
    if (!sure) return;
    if (await saveItems(items, `${type.code}: ${what} for ${who}.`)) {
      setEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.endsWith(`|${type.code}`))));
      ticks.clear();
    }
  }

  async function downloadExcel() {
    setError("");
    try {
      await downloadLeaveSheet({ rows: ticks.target, types, fyText: fyLabel(fy) });
    } catch (err) {
      setError(`Could not make the Excel: ${errorText(err)}`);
    }
  }

  async function uploadExcel(e) {
    const file = e.target.files[0];
    e.target.value = ""; // the same file can be picked again
    if (!file) return;
    setError("");
    setNotice("");
    try {
      const read = await readLeaveSheet(file, types);
      if (read.fyText && read.fyText !== fyLabel(fy)) {
        throw new Error(`This sheet is for ${read.fyText}, but the page shows ${fyLabel(fy)}. Change the financial year first.`);
      }
      if (!read.rows.length) throw new Error('Nothing is filled in the "new days left" columns.');
      setSheet({ file: file.name, rows: read.rows });
    } catch (err) {
      setError(`${file.name}: ${errorText(err)}`);
    }
  }

  // Worked out from the balances on the page now, so a leave mark saved while
  // the popup is open still gives the days left written in the sheet.
  const plan = sheet && data ? planLeaveSheet(sheet.rows, { people: data.rows, adjustFor, badDays: badDaysText }) : null;

  async function saveSheet() {
    if (!plan?.items.length) return;
    const items = plan.items.map(({ employeeId, type, days, note }) => ({ employeeId, type, days, note }));
    if (await saveItems(items, `Saved ${plural(items.length, "balance")} from ${sheet.file}.`)) {
      // Cells typed on the page but not in the sheet stay as typed.
      const saved = new Set(items.map((item) => `${item.employeeId}|${item.type}`));
      setEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !saved.has(key))));
    }
    setSheet(null);
  }

  return (
    <div className="lv-panel">
      {plan && (
        <Modal
          wide
          title="Check the upload"
          subtitle={`${sheet.file} · FY ${fyLabel(fy)}`}
          onClose={() => setSheet(null)}
          busy={saving}
          onSubmit={saveSheet}
          footer={
            <>
              <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setSheet(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || !plan.items.length}>
                {saving ? "Saving…" : `Save ${plural(plan.items.length, "change")}`}
              </button>
            </>
          }
        >
          {plan.problems.length > 0 && (
            <div className="error-banner lv-up-problems" role="alert">
              <div>
                <b>{plural(plan.problems.length, "problem")}: these will not be saved</b>
                <ul>
                  {plan.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {plan.same > 0 && <p className="lv-hint">{plural(plan.same, "balance")} already the same, nothing to change.</p>}
          {plan.items.length > 0 ? (
            <div className="table-scroll lv-up-list">
              <table className="people-table lv-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Leave</th>
                    <th className="lv-num">Days left now</th>
                    <th className="lv-num">New days left</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.items.map((item) => (
                    <tr key={`${item.employeeId}|${item.type}`}>
                      <td>
                        <div className="lv-who">{item.name}</div>
                        <div className="lv-sub">{item.employeeId}</div>
                      </td>
                      <td>
                        <span className={`lv-type lv-tone-${tone(item.type)}`}>{item.type}</span>
                      </td>
                      <td className="lv-num">{item.before}</td>
                      <td className="lv-num">
                        <b>{item.after}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="lv-hint">Nothing to save from this sheet.</p>
          )}
        </Modal>
      )}

      <div className="lv-toolbar">
        <div className="lv-filters">
          <label>
            Financial year
            <select value={fy} onChange={(e) => setFy(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {fyLabel(y)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Department
            <select
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setSection("");
              }}
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label>
            Section
            <select value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {sections.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <input className="lv-search" type="search" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employees" />
      </div>

      {editable && data && types.length > 0 && (
        <div className="lv-setup-bulk">
          <span className="lv-setup-bulk-title">{ticks.label}</span>
          <select value={bulk.type} onChange={(e) => setBulk({ ...bulk, type: e.target.value })} aria-label="Leave type">
            <option value="">Leave type…</option>
            {types.map((t) => (
              <option key={t.code} value={t.code}>
                {t.code} · {t.name}
              </option>
            ))}
          </select>
          <select value={bulk.mode} onChange={(e) => setBulk({ ...bulk, mode: e.target.value })} aria-label="What to do">
            <option value="left">Set days left to</option>
            <option value="add">Add days (minus takes away)</option>
            <option value="clear">Clear adjustment</option>
          </select>
          {bulk.mode !== "clear" && (
            <>
              <input type="number" step="0.5" placeholder="Days" value={bulk.days} onChange={(e) => setBulk({ ...bulk, days: e.target.value })} aria-label="Days" />
              <input
                className="lv-setup-note"
                placeholder="Note (e.g. carried forward)"
                value={bulk.note}
                onChange={(e) => setBulk({ ...bulk, note: e.target.value })}
                aria-label="Note"
              />
            </>
          )}
          <button type="button" className="btn btn-sm btn-primary" disabled={saving || !bulk.type || !ticks.target.length} onClick={applyBulk}>
            Save for {ticks.target.length}
          </button>
          <div className="lv-up-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={!ticks.target.length}
              title="Excel of these employees with their days left, to fill and upload"
              onClick={downloadExcel}
            >
              Download Excel
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={saving} onClick={() => fileInput.current?.click()}>
              Bulk upload
            </button>
            <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" hidden onChange={uploadExcel} aria-label="Filled leave balances Excel" />
          </div>
        </div>
      )}

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && !error && <p className="lv-setup-notice">{notice}</p>}

      {!data ? (
        <Loader text="Loading balances…" />
      ) : !rows.length ? (
        <div className="lv-empty">
          <b>No employees match.</b>
        </div>
      ) : (
        <>
          <div className="lv-setup-bar">
            <p className="lv-hint lv-hint-flat">
              Each cell shows days <b>left</b> of the year&apos;s quota; hover for taken (applications and Attendance Register leave marks), pending and
              adjustment.
              {editable ? " Type new days left in any cells and Save, or tick employees and use the bar above." : ""}
            </p>
            {editable && (
              <div className="lv-setup-actions">
                {changed.length > 0 && (
                  <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => setEdits({})}>
                    Undo
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-primary" disabled={saving || !changed.length || invalid} onClick={saveEdits}>
                  {saving ? "Saving…" : changed.length ? `Save ${plural(changed.length, "change")}` : "Saved"}
                </button>
              </div>
            )}
          </div>
          <div className="table-scroll">
            <table className="people-table lv-table lv-balances">
              <thead>
                <tr>
                  {editable && (
                    <th className="lv-tick-col">
                      <TickAll ticks={ticks} label="Tick every employee shown" />
                    </th>
                  )}
                  <th>Employee</th>
                  {types.map((t) => (
                    <th key={t.code} title={t.name} className="lv-num">
                      <span className={`lv-type lv-tone-${tone(t.code)}`}>{t.code}</span>
                      <div className="lv-sub" title="Default; an employee's own days (Employee Leave Setup) show on hover">
                        {t.yearlyDays ? `${t.yearlyDays}/yr` : t.paid ? "0/yr" : "no limit"}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.employeeId} className={ticks.ticked.has(row.employeeId) ? "is-ticked" : undefined}>
                    {editable && (
                      <td className="lv-tick-col">
                        <input
                          type="checkbox"
                          className="lv-tick"
                          checked={ticks.ticked.has(row.employeeId)}
                          onChange={() => ticks.toggle(row.employeeId)}
                          aria-label={`Tick ${row.name}`}
                        />
                      </td>
                    )}
                    <td>
                      <div className="lv-who">{row.name}</div>
                      <div className="lv-sub">
                        {row.employeeId}
                        {row.department ? ` · ${row.department}` : ""}
                      </div>
                    </td>
                    {types.map((t) => {
                      const b = row.balances[t.code];
                      const title = [
                        `${t.name}: ${b.quota} a year${b.own ? " (employee's own, Employee Leave Setup)" : ""}`,
                        b.adjust ? `adjustment ${b.adjust > 0 ? "+" : ""}${b.adjust}${b.note ? ` (${b.note})` : ""}` : "",
                        `taken ${b.used}${b.register ? ` (${b.register} marked in the Attendance Register)` : ""}`,
                        b.pending ? `pending ${b.pending}` : ""
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      const text = b.left === null ? b.used || "–" : b.left;
                      const low = b.left !== null && b.left < 0;
                      const key = `${row.employeeId}|${t.code}`;
                      const value = edits[key] ?? (b.left === null ? "" : String(b.left));
                      const isChanged = edits[key] !== undefined && String(edits[key]).trim() !== "" && Number(edits[key]) !== b.left;
                      const bad = edits[key] !== undefined && String(edits[key]).trim() !== "" && badDaysText(edits[key]);
                      return (
                        <td key={t.code} className="lv-num" title={title}>
                          {editable && b.left !== null ? (
                            <input
                              className={["lv-setup-input", low && "is-zero", isChanged && "is-changed", bad && "is-bad"].filter(Boolean).join(" ")}
                              type="number"
                              step="0.5"
                              value={value}
                              onChange={(e) => setEdits((current) => ({ ...current, [key]: e.target.value }))}
                              aria-label={`${t.code} days left for ${row.name}`}
                            />
                          ) : (
                            <span className={low ? "lv-short" : ""}>{text}</span>
                          )}
                          {(b.pending > 0 || b.adjust !== 0 || b.register > 0) && (
                            <div className="lv-sub">
                              {[
                                b.register > 0 && `${b.register} in register`,
                                b.pending > 0 && `${b.pending} pending`,
                                b.adjust !== 0 && `${b.adjust > 0 ? "+" : ""}${b.adjust} adj`
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- Leave types ----------

// Pay of a day of leave: the share of the day's salary paid.
const PAY_OPTIONS = [
  [1, "Paid"],
  [0.5, "Half paid"],
  [0, "Unpaid"]
];
const payText = (share) =>
  share === 1 ? "Paid leave" : share === 0.5 ? "Half paid: half the day's salary" : "Unpaid: salary is cut for these days";

// PL, CL, SL and LWP are built in: HR sets their days a year, In use (not
// LWP) and whether each is an Attendance Register mark. Types HR adds (ML,
// Comp-off, ...) can also be renamed and made paid, half paid or unpaid.
function LeaveTypes({ types, onSaved, can }) {
  const editable = can("leave.manage");
  const [drafts, setDrafts] = useState({}); // code -> { name, yearlyDays, payShare }
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");
  const [savedCode, setSavedCode] = useState("");
  const [adding, setAdding] = useState(false);

  const draft = (t) => drafts[t.code] || { name: t.name, yearlyDays: t.yearlyDays, payShare: t.payShare };
  const change = (t, key, value) => setDrafts((d) => ({ ...d, [t.code]: { ...draft(t), [key]: value } }));
  const dirty = (t) => {
    const d = drafts[t.code];
    return d && (Number(d.yearlyDays) !== t.yearlyDays || d.name !== t.name || Number(d.payShare) !== t.payShare);
  };

  async function save(t, patch) {
    setSaving(t.code);
    setError("");
    setSavedCode("");
    try {
      const { data } = await api.put(`/leave/types/${t.code}`, patch);
      onSaved(data.types);
      setDrafts((d) => {
        const next = { ...d };
        delete next[t.code];
        return next;
      });
      setSavedCode(t.code);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving("");
    }
  }

  const saveDraft = (t) => {
    const d = draft(t);
    save(
      t,
      t.fixed
        ? { yearlyDays: Number(d.yearlyDays || 0) }
        : { name: d.name.trim(), yearlyDays: Number(d.yearlyDays || 0), payShare: Number(d.payShare) }
    );
  };

  const inUse = types.filter((t) => t.active).length;
  const onRegister = types.filter((t) => t.active && t.inRegister).length;

  return (
    <div className="lv-panel">
      <div className="lv-types-head">
        <div className="lv-types-stats">
          <span>
            <b>{types.length}</b> leave types
          </span>
          <span>
            <b>{inUse}</b> in use
          </span>
          <span>
            <b>{onRegister}</b> on the Attendance Register
          </span>
        </div>
        {editable && (
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            + Add leave type
          </button>
        )}
      </div>
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="table-scroll">
        <table className="people-table lv-table lv-types-table">
          <thead>
            <tr>
              <th>Leave</th>
              <th>Pay</th>
              <th>Days a year</th>
              <th>In use</th>
              <th title="Shown as a mark button in the Attendance Register">Attendance Register</th>
              {editable && <th aria-label="Save" />}
            </tr>
          </thead>
          <tbody>
            {types.map((t) => {
              const d = draft(t);
              const unlimited = t.code === "LWP";
              const own = editable && !t.fixed;
              const share = own ? Number(d.payShare) : t.payShare;
              const daysChanged = String(d.yearlyDays) !== String(t.yearlyDays);
              return (
                <tr key={t.code} className={t.active ? undefined : "is-off"}>
                  <td className="lv-types-dim">
                    <div className="lv-types-leave">
                      <span className={`lv-type lv-type-lg lv-tone-${tone(t.code)}`}>{t.code}</span>
                      <div>
                        {own ? (
                          <input
                            className={`lv-types-name ${d.name !== t.name ? "is-changed" : ""}`}
                            aria-label={`${t.code} name`}
                            value={d.name}
                            onChange={(e) => change(t, "name", e.target.value)}
                          />
                        ) : (
                          <div className="lv-who">{t.name}</div>
                        )}
                        <div className={`lv-tag ${t.fixed ? "" : "lv-tag-own"}`}>
                          {t.fixed ? "Built in" : "Added by HR"}
                          {t.active ? "" : " · not in use"}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="lv-types-dim">
                    {own ? (
                      <div className="lvm-seg lv-types-payseg" role="group" aria-label={`${t.code} pay`}>
                        {PAY_OPTIONS.map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            className={share === value ? "active" : undefined}
                            aria-pressed={share === value}
                            onClick={() => change(t, "payShare", value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className={`lv-pay-pill lv-pay-${share === 1 ? "full" : share === 0.5 ? "half" : "none"}`}>
                        {PAY_OPTIONS.find(([value]) => value === share)?.[1] || "Unpaid"}
                      </span>
                    )}
                    <div className="lv-sub">{payText(share)}</div>
                  </td>
                  <td className="lv-types-dim">
                    {unlimited ? (
                      <span className="lv-types-muted">No limit</span>
                    ) : editable ? (
                      <label className="lv-types-days">
                        <input
                          type="number"
                          min="0"
                          max="366"
                          step="0.5"
                          className={`lv-setup-input ${daysChanged ? "is-changed" : ""}`}
                          aria-label={`${t.name} days a year`}
                          value={d.yearlyDays}
                          onChange={(e) => change(t, "yearlyDays", e.target.value)}
                        />
                        <span>days</span>
                      </label>
                    ) : (
                      <b>{t.yearlyDays} days</b>
                    )}
                  </td>
                  <td>
                    {editable ? (
                      <Switch label={`${t.name} in use`} value={t.active} disabled={saving === t.code} onChange={(on) => save(t, { active: on })} />
                    ) : (
                      <span>{t.active ? "Yes" : "No"}</span>
                    )}
                  </td>
                  <td>
                    {editable ? (
                      <Switch
                        label={`${t.name} on the Attendance Register`}
                        value={t.inRegister}
                        disabled={saving === t.code}
                        onChange={(on) => save(t, { inRegister: on })}
                      />
                    ) : (
                      <span>{t.inRegister ? "Yes" : "No"}</span>
                    )}
                  </td>
                  {editable && (
                    <td className="lv-types-save">
                      {dirty(t) ? (
                        <div className="lv-types-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            disabled={saving === t.code}
                            onClick={() =>
                              setDrafts((all) => {
                                const next = { ...all };
                                delete next[t.code];
                                return next;
                              })
                            }
                          >
                            Undo
                          </button>
                          <button type="button" className="btn btn-sm btn-primary" disabled={saving === t.code} onClick={() => saveDraft(t)}>
                            {saving === t.code ? "Saving…" : "Save"}
                          </button>
                        </div>
                      ) : savedCode === t.code ? (
                        <span className="lv-saved">Saved</span>
                      ) : null}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className="lv-types-notes">
        <li>
          <b>Days a year</b> is the default for every employee, each financial year (April–March). Give an employee their own days in Employee Leave
          Setup.
        </li>
        <li>
          <b>Attendance Register</b> puts the leave on the register&apos;s mark buttons; its pay decides that day&apos;s salary there.
        </li>
        <li>
          <b>In use</b> off hides the leave from applying and from the app.
        </li>
      </ul>

      {adding && (
        <AddTypeDialog
          existing={types.map((t) => t.code)}
          onClose={() => setAdding(false)}
          onSaved={(list) => {
            onSaved(list);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

// On / off switch (same look as Payroll Settings).
function Switch({ label, value, onChange, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      disabled={disabled}
      className={`prs-toggle ${value ? "is-on" : ""}`}
      onClick={() => onChange(!value)}
    >
      <span className="prs-toggle-track">
        <span className="prs-toggle-knob" />
      </span>
      <span className="prs-toggle-word">{value ? "On" : "Off"}</span>
    </button>
  );
}

function AddTypeDialog({ existing, onClose, onSaved }) {
  const [form, setForm] = useState({ code: "", name: "", yearlyDays: "", payShare: 1, inRegister: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const taken = existing.includes(form.code);

  async function submit() {
    if (taken) return setError(`${form.code} already exists`);
    setSaving(true);
    setError("");
    try {
      const { data } = await api.post("/leave/types", { ...form, name: form.name.trim(), yearlyDays: Number(form.yearlyDays || 0) });
      onSaved(data.types);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Add leave type"
      subtitle="Beside PL, CL, SL and LWP, e.g. ML Medical Leave or Comp-off."
      onClose={onClose}
      busy={saving}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !form.code || !form.name.trim() || taken}>
            {saving ? "Adding…" : "Add leave type"}
          </button>
        </>
      }
    >
      <div className="lvm-row">
        <div className="lvm-step">
          <label htmlFor="lvm-code">Short code</label>
          <input
            id="lvm-code"
            autoFocus
            maxLength={6}
            placeholder="ML"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
          />
          {taken && <small className="lvm-warn">Already used</small>}
        </div>
        <div className="lvm-step lvm-grow">
          <label htmlFor="lvm-name">Name</label>
          <input id="lvm-name" placeholder="Medical Leave" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
      </div>
      <div className="lvm-row">
        <div className="lvm-step">
          <label htmlFor="lvm-days">Days a year</label>
          <input id="lvm-days" type="number" min="0" max="366" step="0.5" placeholder="0" value={form.yearlyDays} onChange={(e) => setForm({ ...form, yearlyDays: e.target.value })} />
          <small>0 on an unpaid type = no limit</small>
        </div>
        <div className="lvm-step lvm-grow">
          <span className="lvm-label">Pay</span>
          <div className="lvm-seg" role="group" aria-label="Paid, half paid or unpaid">
            {PAY_OPTIONS.map(([share, label]) => (
              <button
                key={share}
                type="button"
                className={form.payShare === share ? "active" : undefined}
                aria-pressed={form.payShare === share}
                onClick={() => setForm({ ...form, payShare: share })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <label className="lvm-check">
        <input type="checkbox" checked={form.inRegister} onChange={(e) => setForm({ ...form, inRegister: e.target.checked })} /> Show as a mark in the
        Attendance Register
      </label>
      {error && (
        <p className="lvm-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

// ---------- Employee Leave Setup ----------

// Each employee's own days a year of each leave (server: leave_quotas, every
// financial year). A blank cell uses the leave type's default; 0 = the
// employee doesn't get that leave (Balances, the app and the Attendance
// Register follow it). Edit cells and Save, or set everyone shown at once.
function EmployeeLeaveSetup({ types, employees, can }) {
  const editable = can("leave.manage");
  const confirm = useConfirm();
  const [quotas, setQuotas] = useState(null); // Map("id|CL" -> days)
  const [edits, setEdits] = useState({}); // "id|CL" -> "" | "7"
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [section, setSection] = useState("");
  const [bulk, setBulk] = useState({ type: "", days: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const { data } = await api.get("/leave/quotas");
      setQuotas(new Map((Array.isArray(data) ? data : []).map((q) => [`${q.employeeId}|${q.type}`, q.days])));
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }
  useEffect(() => {
    load();
  }, []);
  useLive(["leave"], () => load());

  // LWP has no limit, so it has no days to set.
  const columns = types.filter((t) => t.active && t.code !== "LWP");
  const departments = [...new Set(employees.map((e) => e.department).filter(Boolean))].sort();
  const sections = [...new Set(employees.filter((e) => !department || e.department === department).map((e) => e.section).filter(Boolean))].sort();
  const q = search.trim().toLowerCase();
  const rows = employees.filter(
    (e) =>
      (!department || e.department === department) &&
      (!section || e.section === section) &&
      (!q || e.name.toLowerCase().includes(q) || String(e.employeeId).toLowerCase().includes(q))
  );
  const ticks = useTicks(rows);

  const savedText = (key) => (quotas?.has(key) ? String(quotas.get(key)) : "");
  const valueOf = (key) => edits[key] ?? savedText(key);
  const changed = Object.keys(edits).filter((key) => edits[key].trim() !== savedText(key));
  const badDays = (v) => {
    const n = Number(v);
    return v.trim() !== "" && !(Number.isFinite(n) && n >= 0 && n <= 366 && (n * 2) % 1 === 0);
  };
  const invalid = changed.some((key) => badDays(edits[key]));

  const put = (employeeIds, type, days) => api.put("/leave/quotas", { employeeIds, type, days: days.trim() === "" ? null : Number(days) });

  async function saveEdits() {
    // One request per leave type and value.
    const groups = new Map();
    for (const key of changed) {
      const [id, type] = key.split("|");
      const days = edits[key].trim();
      const group = groups.get(`${type}|${days}`) || { type, days, ids: [] };
      group.ids.push(id);
      groups.set(`${type}|${days}`, group);
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      for (const group of groups.values()) await put(group.ids, group.type, group.days);
      setEdits({});
      setNotice(`Saved ${plural(changed.length, "change")}.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function applyBulk(useDefault) {
    const type = columns.find((t) => t.code === bulk.type);
    const targets = ticks.target;
    if (!type || !targets.length) return;
    const days = useDefault ? "" : bulk.days;
    if (!useDefault && (days.trim() === "" || badDays(days))) return setError("Write the days a year (0 to 366, halves allowed)");
    const who =
      targets.length === rows.length
        ? `${plural(rows.length, "employee")} shown${department ? ` (${section || department})` : ""}`
        : `${plural(targets.length, "ticked employee")}`;
    const sure = await confirm({
      title: useDefault ? `Use the default ${type.code} for ${who}?` : `Set ${type.code} to ${days} a year for ${who}?`,
      message: useDefault
        ? `They go back to ${type.name}'s default of ${type.yearlyDays} days a year.`
        : `${type.name}: ${days} days a year for each of them, every financial year.${Number(days) === 0 ? " 0 = they don't get this leave." : ""}`,
      confirmLabel: useDefault ? "Use default" : "Set days"
    });
    if (!sure) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await put(
        targets.map((e) => e.employeeId),
        type.code,
        days
      );
      setEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.endsWith(`|${type.code}`))));
      ticks.clear();
      setNotice(useDefault ? `${type.code}: default for ${who}.` : `${type.code}: ${days} a year for ${who}.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="lv-panel">
      <div className="lv-toolbar">
        <div className="lv-filters">
          <label>
            Department
            <select
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setSection("");
              }}
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label>
            Section
            <select value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {sections.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <input className="lv-search" type="search" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employees" />
      </div>

      {editable && columns.length > 0 && (
        <div className="lv-setup-bulk">
          <span className="lv-setup-bulk-title">{ticks.label}</span>
          <select value={bulk.type} onChange={(e) => setBulk({ ...bulk, type: e.target.value })} aria-label="Leave type">
            <option value="">Leave type…</option>
            {columns.map((t) => (
              <option key={t.code} value={t.code}>
                {t.code} · {t.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min="0"
            max="366"
            step="0.5"
            placeholder="Days a year"
            value={bulk.days}
            onChange={(e) => setBulk({ ...bulk, days: e.target.value })}
            aria-label="Days a year"
          />
          <button type="button" className="btn btn-sm btn-primary" disabled={saving || !bulk.type || !ticks.target.length} onClick={() => applyBulk(false)}>
            Set days for {ticks.target.length}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={saving || !bulk.type || !ticks.target.length} onClick={() => applyBulk(true)}>
            Use default
          </button>
        </div>
      )}

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && !error && <p className="lv-setup-notice">{notice}</p>}

      {!quotas ? (
        <Loader text="Loading leave setup…" />
      ) : !rows.length ? (
        <div className="lv-empty">
          <b>No employees match.</b>
        </div>
      ) : (
        <>
          <div className="lv-setup-bar">
            <p className="lv-hint lv-hint-flat">
              Grey number = the leave type&apos;s default. Type a number to give this employee their own days; clear it to go back to the default. 0 =
              doesn&apos;t get this leave.
            </p>
            {editable && (
              <div className="lv-setup-actions">
                {changed.length > 0 && (
                  <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => setEdits({})}>
                    Undo
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-primary" disabled={saving || !changed.length || invalid} onClick={saveEdits}>
                  {saving ? "Saving…" : changed.length ? `Save ${plural(changed.length, "change")}` : "Saved"}
                </button>
              </div>
            )}
          </div>
          <div className="table-scroll">
            <table className="people-table lv-table lv-setup-table">
              <thead>
                <tr>
                  {editable && (
                    <th className="lv-tick-col">
                      <TickAll ticks={ticks} label="Tick every employee shown" />
                    </th>
                  )}
                  <th>Employee</th>
                  {columns.map((t) => (
                    <th key={t.code} title={`${t.name} · ${payText(t.payShare)}`} className="lv-num">
                      <span className={`lv-type lv-tone-${tone(t.code)}`}>{t.code}</span>
                      <div className="lv-sub">default {t.yearlyDays}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.employeeId} className={ticks.ticked.has(e.employeeId) ? "is-ticked" : undefined}>
                    {editable && (
                      <td className="lv-tick-col">
                        <input
                          type="checkbox"
                          className="lv-tick"
                          checked={ticks.ticked.has(e.employeeId)}
                          onChange={() => ticks.toggle(e.employeeId)}
                          aria-label={`Tick ${e.name}`}
                        />
                      </td>
                    )}
                    <td>
                      <div className="lv-who">{e.name}</div>
                      <div className="lv-sub">
                        {e.employeeId}
                        {e.department ? ` · ${e.department}` : ""}
                        {e.section ? ` · ${e.section}` : ""}
                      </div>
                    </td>
                    {columns.map((t) => {
                      const key = `${e.employeeId}|${t.code}`;
                      const value = valueOf(key);
                      const isChanged = edits[key] !== undefined && edits[key].trim() !== savedText(key);
                      const own = value.trim() !== "";
                      const classes = ["lv-setup-input", own && "is-own", isChanged && "is-changed", badDays(value) && "is-bad", own && Number(value) === 0 && "is-zero"];
                      return (
                        <td key={t.code} className="lv-num">
                          {editable ? (
                            <input
                              className={classes.filter(Boolean).join(" ")}
                              type="number"
                              min="0"
                              max="366"
                              step="0.5"
                              placeholder={String(t.yearlyDays)}
                              value={value}
                              onChange={(ev) => setEdits((current) => ({ ...current, [key]: ev.target.value }))}
                              aria-label={`${t.code} days a year for ${e.name}`}
                            />
                          ) : own ? (
                            <b className={Number(value) === 0 ? "lv-short" : undefined}>{value}</b>
                          ) : (
                            <span className="lv-sub">{t.yearlyDays}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
