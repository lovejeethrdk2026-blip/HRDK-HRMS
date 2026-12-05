import { useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { useConfirm } from "../components/ConfirmDialog";
import Loader from "../components/Loader";
import { useLive } from "../api/live";

// Daily Register > COSEC Employees: everyone on the COSEC employee master, with
// what COSEC says (active flag, leaving date) and HR's own Active / Left. HR's
// status wins everywhere this app asks whether someone still works here:
// Attendance Register (no absent days after Left on), Daily Register, leave
// lists, the employee app. "Follow COSEC" drops HR's status again.
// Server: server/dailyRegister/employeeStatus.controller.js
// (GET / PUT /api/attendance/employee-status); saving needs attendance.status.

const pad = (n) => String(n).padStart(2, "0");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dmyOf = (iso) => iso.split("-").reverse().join("-"); // "2026-12-05" -> "05-12-2026"
const errorText = (err) => err.response?.data?.message || err.message;
const when = (at) => (at ? new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

const VIEWS = [
  ["", "All"],
  ["Active", "Active"],
  ["Left", "Left"],
  ["hr", "Set by HR"],
  ["differs", "HR differs from COSEC"]
];

export default function CosecEmployees() {
  const { can } = useAuth();
  const canEdit = can("attendance.status");
  const confirm = useConfirm();
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [department, setDepartment] = useState("");
  const [section, setSection] = useState("");
  const [view, setView] = useState("");
  const [search, setSearch] = useState("");
  const [ticked, setTicked] = useState(() => new Set());
  const [leftOn, setLeftOn] = useState(todayIso);
  const [remark, setRemark] = useState("");

  async function load(quiet = false) {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/attendance/employee-status");
      setEmployees(data.employees || []);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  // Someone else saved a status, or the COSEC master changed.
  useLive(["attendance"], () => load(true));

  const departments = useMemo(() => [...new Set(employees.map((e) => e.department).filter(Boolean))].sort(), [employees]);
  const sections = useMemo(
    () => [...new Set(employees.filter((e) => !department || e.department === department).map((e) => e.section).filter(Boolean))].sort(),
    [employees, department]
  );
  const q = search.trim().toLowerCase();
  // Department, section and search narrow the list; the counts are for those.
  const inFilters = useMemo(
    () =>
      employees.filter(
        (e) =>
          (!department || e.department === department) &&
          (!section || e.section === section) &&
          (!q || e.employeeId.toLowerCase().includes(q) || e.name.toLowerCase().includes(q))
      ),
    [employees, department, section, q]
  );
  const matches = (e, v) =>
    !v || (v === "hr" ? Boolean(e.ours) : v === "differs" ? Boolean(e.ours) && e.ours.status !== e.cosec.status : e.status === v);
  const shown = inFilters.filter((e) => matches(e, view));
  const countOf = (v) => inFilters.filter((e) => matches(e, v)).length;

  // Ticks: only rows on screen count.
  const target = shown.filter((e) => ticked.has(e.employeeId)).map((e) => e.employeeId);
  const allTicked = shown.length > 0 && target.length === shown.length;
  const toggle = (id) =>
    setTicked((t) => {
      const next = new Set(t);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () => setTicked(allTicked ? new Set() : new Set(shown.map((e) => e.employeeId)));

  // status "Active" | "Left" | "" (follow COSEC) for the ids.
  async function save(ids, status) {
    if (!ids.length) return;
    if (status === "Left" && !leftOn) {
      setError("Pick the Left on day first.");
      return;
    }
    const who = ids.length === 1 ? employees.find((e) => e.employeeId === ids[0])?.name || ids[0] : `${ids.length} employees`;
    if (ids.length > 1 || status === "Left") {
      const ok = await confirm({
        title: status === "Left" ? `Mark ${who} as Left?` : status === "Active" ? `Mark ${who} as Active?` : `Follow COSEC for ${who}?`,
        message:
          status === "Left"
            ? `Last working day ${dmyOf(leftOn)}. From the day after, the Attendance Register shows no absent days for them, and they drop out of leave lists and the employee app's active staff.`
            : status === "Active"
              ? "They count as working here again, whatever COSEC says."
              : "HR's status is removed: COSEC's active flag and leaving date are used again.",
        confirmLabel: status === "Left" ? "Mark Left" : status === "Active" ? "Mark Active" : "Follow COSEC"
      });
      if (!ok) return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.put("/attendance/employee-status", { ids, status, leftOn: status === "Left" ? dmyOf(leftOn) : "", remark });
      setNotice(
        `${who}: ${status === "Left" ? `Left on ${dmyOf(leftOn)}` : status === "Active" ? "Active" : "follows COSEC again"}.`
      );
      setTicked(new Set());
      await load(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">COSEC Employees</h1>
          <p className="page-subtitle">
            Everyone on the COSEC master. Set who is Active or Left for the company: it wins over COSEC in the Attendance Register, Daily
            Register, leave lists and the employee app.
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-primary" onClick={() => load()} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>

      <div className="filters">
        <div className="field-group">
          <label htmlFor="ce-department">Department</label>
          <select
            id="ce-department"
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value);
              setSection("");
            }}
          >
            <option value="">All departments</option>
            {departments.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="ce-section">Section</label>
          <select id="ce-section" value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">All sections</option>
            {sections.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="ce-search">Search Employee</label>
          <input id="ce-search" type="search" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {!loading && employees.length > 0 && (
        <div className="segmented ar-status" role="group" aria-label="Status">
          {VIEWS.map(([key, label]) => (
            <button key={key || "all"} type="button" className={view === key ? "active" : undefined} aria-pressed={view === key} onClick={() => setView(key)}>
              {label} <b>{countOf(key)}</b>
            </button>
          ))}
        </div>
      )}

      {canEdit && !loading && employees.length > 0 && (
        <div className="lv-setup-bulk">
          <span className="lv-setup-bulk-title">{target.length ? `${target.length} ticked` : "Tick employees below"}</span>
          <label className="ce-bulk-field">
            Left on
            <input type="date" value={leftOn} min="2000-01-01" onChange={(e) => setLeftOn(e.target.value)} aria-label="Left on (last working day)" />
          </label>
          <input className="lv-setup-note" placeholder="Remark (e.g. resigned)" value={remark} onChange={(e) => setRemark(e.target.value)} aria-label="Remark" />
          <button type="button" className="btn btn-sm btn-primary" disabled={saving || !target.length} onClick={() => save(target, "Left")}>
            Mark Left
          </button>
          <button type="button" className="btn btn-sm" disabled={saving || !target.length} onClick={() => save(target, "Active")}>
            Mark Active
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={saving || !target.length} onClick={() => save(target, "")}>
            Follow COSEC
          </button>
        </div>
      )}

      {notice && <p className="lv-setup-notice">{notice}</p>}
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}
      {loading && <Loader text="Loading COSEC employees…" />}

      {!loading && !error && shown.length === 0 && (
        <div className="card">
          <p className="state-panel">{employees.length ? "No employees match these filters." : "No employees on the COSEC master yet."}</p>
        </div>
      )}

      {!loading && shown.length > 0 && (
        <div className="card card-table">
          <div className="table-scroll">
            <table className="lv-table ce-table">
              <thead>
                <tr>
                  {canEdit && (
                    <th className="lv-tick-col">
                      <input type="checkbox" className="lv-tick" checked={allTicked} onChange={toggleAll} aria-label="Tick every employee shown" />
                    </th>
                  )}
                  <th>Employee ID</th>
                  <th>Name</th>
                  <th>Department</th>
                  <th>Section</th>
                  <th title="The COSEC master's active flag and leaving date (changed in COSEC only)">COSEC says</th>
                  <th title="What this app goes by: HR's status where one is set, else COSEC's">Status</th>
                  <th>Left on</th>
                  {canEdit && <th>Set</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => {
                  const isTicked = ticked.has(e.employeeId);
                  return (
                    <tr key={e.employeeId} className={isTicked ? "is-ticked" : undefined}>
                      {canEdit && (
                        <td className="lv-tick-col">
                          <input
                            type="checkbox"
                            className="lv-tick"
                            checked={isTicked}
                            onChange={() => toggle(e.employeeId)}
                            aria-label={`Tick ${e.name || e.employeeId}`}
                          />
                        </td>
                      )}
                      <td>{e.employeeId}</td>
                      <td>{e.name || "–"}</td>
                      <td>{e.department || "–"}</td>
                      <td>{e.section || "–"}</td>
                      <td>
                        <span className={`pill ${e.cosec.status === "Left" ? "pill-left" : "pill-good"}`}>{e.cosec.status}</span>
                        {e.cosec.leavingDate && <small className="ce-sub"> left {e.cosec.leavingDate}</small>}
                        {!e.cosec.known && <small className="ce-sub"> no flag in COSEC</small>}
                      </td>
                      <td title={e.ours ? `Set by HR${e.ours.by ? ` (${e.ours.by})` : ""}${e.ours.at ? `, ${when(e.ours.at)}` : ""}${e.ours.remark ? ` · ${e.ours.remark}` : ""}` : "From COSEC"}>
                        <span className={`pill ${e.status === "Left" ? "pill-left" : "pill-good"}`}>{e.status}</span>
                        <small className="ce-sub"> {e.ours ? "HR" : "COSEC"}</small>
                      </td>
                      <td>{e.leftOn || "–"}</td>
                      {canEdit && (
                        <td className="ce-actions">
                          {e.status !== "Left" && (
                            <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => save([e.employeeId], "Left")}>
                              Left
                            </button>
                          )}
                          {e.status !== "Active" && (
                            <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => save([e.employeeId], "Active")}>
                              Active
                            </button>
                          )}
                          {e.ours && (
                            <button type="button" className="btn btn-sm btn-ghost" disabled={saving} onClick={() => save([e.employeeId], "")}>
                              Follow COSEC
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
    </div>
  );
}
