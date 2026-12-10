import { Fragment, useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { useConfirm } from "../components/ConfirmDialog";
import Loader from "../components/Loader";
import { rupees } from "../components/SalarySplit";
import { inMyDepartments } from "../utils/userScope";
import { bulkBatchOf, openExitOf, payHistoryOf } from "@salary";

// Employees > Increment history: every increment saved on Employees > Salary
// increment, newest effective date first, with Undo
// (POST /api/employees/bulk-salary-revision/undo). Kept apart from the Salary
// increment page so its list does not push the employee table down there.
// Undo takes the increment back only for employees whose newest pay change is
// still that increment and who have no exit entered; the rest keep it (the
// server checks the same).

const sortable = (date) => (date || "").split("-").reverse().join("-");

// [{ batch, from, remark, rows: [{ employee, before, after, why }] }]: one per
// saved increment. why = "" (Undo takes it back) or why it is kept.
function bulkBatches(employees) {
  const byBatch = new Map();
  for (const employee of employees || []) {
    const pays = payHistoryOf(employee);
    const exit = openExitOf(employee);
    pays.forEach((pay, i) => {
      const batch = bulkBatchOf(pay);
      if (!batch || i === 0) return;
      if (!byBatch.has(batch)) byBatch.set(batch, { batch, from: pay.from, remark: pay.remark, rows: [] });
      const why =
        i < pays.length - 1
          ? `Later pay change from ${pays[i + 1].from}`
          : exit
            ? `Left on ${exit.lastWorkingDay}`
            : "";
      byBatch.get(batch).rows.push({ employee, before: pays[i - 1].monthlyCtc || 0, after: pay.monthlyCtc || 0, why });
    });
  }
  return [...byBatch.values()]
    .map((group) => ({
      ...group,
      rows: group.rows.sort((a, b) => a.employee.name.localeCompare(b.employee.name)),
      open: group.rows.filter((row) => !row.why)
    }))
    .sort((a, b) => sortable(b.from).localeCompare(sortable(a.from)) || b.batch.localeCompare(a.batch));
}

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function IncrementHistory({ onNavigate }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState(() => new Set()); // batches showing their employees
  const [undoingBatch, setUndoingBatch] = useState(""); // batch whose Undo is running
  const [undoResults, setUndoResults] = useState(null); // last Undo's [{ employeeId, name, oldCtc, newCtc, ok, message }]

  async function load() {
    try {
      const { data } = await api.get("/employees");
      setEmployees(data);
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const ownOnly = user.role !== "admin" && user.employeeScope === "department";

  // Saved increments of the employees this user may see (their own departments' only).
  const batches = useMemo(
    () => bulkBatches((employees || []).filter((e) => !ownOnly || inMyDepartments(user, e))),
    [employees, ownOnly, user]
  );

  // Search: the remark, or an employee's name / code in the increment.
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return batches;
    return batches.filter(
      (group) =>
        (group.remark || "").toLowerCase().includes(q) ||
        group.from.includes(q) ||
        group.rows.some(
          ({ employee }) =>
            employee.name.toLowerCase().includes(q) ||
            String(employee.employeeId).toLowerCase().includes(q) ||
            String(employee.initialsNo || "").toLowerCase().includes(q)
        )
    );
  }, [batches, search]);

  function toggle(batch) {
    setOpened((was) => {
      const next = new Set(was);
      next.has(batch) ? next.delete(batch) : next.add(batch);
      return next;
    });
  }

  async function undoBatch(group) {
    const n = group.open.length;
    const kept = group.rows.length - n;
    const sure = await confirm({
      title: `Undo "${group.remark}" for ${plural(n, "employee")}?`,
      message: `Their pay goes back to what it was before ${group.from}: monthly cost ${rupees(sum(group.open, "after"))} → ${rupees(
        sum(group.open, "before")
      )}. The salary revision is removed from each one's history.${kept ? ` ${kept} more keep it (later pay change or left).` : ""}`,
      confirmLabel: "Undo increment"
    });
    if (!sure) return;
    setUndoingBatch(group.batch);
    setError("");
    setUndoResults(null);
    try {
      const { data } = await api.post("/employees/bulk-salary-revision/undo", { batch: group.batch });
      setUndoResults(data.results);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setUndoingBatch("");
    }
  }

  const undone = undoResults?.filter((r) => r.ok).length ?? 0;
  const notUndone = undoResults?.filter((r) => !r.ok) ?? [];

  return (
    <div className="bi-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Increment history</h1>
          <p className="page-subtitle">
            Every increment saved on Salary increment, newest first. Undo puts the employees back on the pay they had before.
          </p>
        </div>
        <div className="page-header-actions">
          <button type="button" className="btn" onClick={() => onNavigate?.("bulkIncrement")}>
            Salary increment
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}
      {undoResults && (
        <div className={notUndone.length ? "error-banner" : "detail-banner"} role="status">
          <span>
            Increment undone for {plural(undone, "employee")}; they are back on their old pay.
            {notUndone.length > 0 && ` Not undone for ${notUndone.length}: `}
            {notUndone.map((r) => `${r.name || r.employeeId}: ${r.message}`).join("; ")}
          </span>
        </div>
      )}

      <section className="card bi-list">
        <div className="bi-list-head">
          <div className="bi-field bi-grow">
            <label htmlFor="ih-search">Search</label>
            <input
              id="ih-search"
              className="bi-input"
              placeholder="Remark, date, employee name or code"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="bi-list-bar">
          <span>
            {plural(shown.length, "increment")} shown · Undo only for employees whose newest pay change is still that increment
          </span>
        </div>

        {!employees && !error && <Loader text="Loading increments…" />}
        {employees && (
          <div className="table-scroll bi-scroll">
            <table className="people-table bi-table ih-table">
              <thead>
                <tr>
                  <th>Effective from</th>
                  <th>Remark</th>
                  <th className="st-num">Employees</th>
                  <th className="st-num">Monthly CTC before</th>
                  <th className="st-num">After</th>
                  <th className="ih-actions" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="bi-empty">
                      {batches.length === 0
                        ? "No increments saved yet. Give one on Employees > Salary increment; it shows here with Undo."
                        : "No increment matches this search."}
                    </td>
                  </tr>
                )}
                {shown.map((group) => {
                  const isOpen = opened.has(group.batch);
                  const n = group.open.length;
                  const kept = group.rows.length - n;
                  const before = sum(group.rows, "before");
                  const after = sum(group.rows, "after");
                  return (
                    <Fragment key={group.batch}>
                      <tr className={isOpen ? "bi-on" : undefined}>
                        <td className="ih-date">{group.from}</td>
                        <td>
                          <span className="bi-name">{group.remark || "—"}</span>
                          {kept > 0 && (
                            <span className="bi-sub">
                              {n ? `${kept} keep it (later pay change or left)` : "Everyone kept it: nothing to undo"}
                            </span>
                          )}
                        </td>
                        <td className="st-num">{group.rows.length}</td>
                        <td className="st-num">{rupees(before)}</td>
                        <td className="st-num">
                          <span className="bi-name">{rupees(after)}</span>
                          <span className={`bi-sub ${after >= before ? "bi-up" : "bi-down"}`}>
                            {after >= before ? "+" : ""}
                            {rupees(after - before)}
                          </span>
                        </td>
                        <td className="ih-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            aria-expanded={isOpen}
                            onClick={() => toggle(group.batch)}
                          >
                            {isOpen ? "Hide employees" : "Employees"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger-outline"
                            disabled={!n || Boolean(undoingBatch)}
                            title={n ? `Undo for ${plural(n, "employee")}` : "Every employee has a later pay change or has left"}
                            onClick={() => undoBatch(group)}
                          >
                            {undoingBatch === group.batch ? "Undoing…" : "Undo"}
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="ih-detail">
                          <td colSpan={6}>
                            <table className="ih-people">
                              <thead>
                                <tr>
                                  <th>ID</th>
                                  <th>Employee</th>
                                  <th>Department</th>
                                  <th className="st-num">Before</th>
                                  <th className="st-num">After</th>
                                  <th>Undo</th>
                                </tr>
                              </thead>
                              <tbody>
                                {group.rows.map(({ employee, before: was, after: now, why }) => (
                                  <tr key={employee.employeeId}>
                                    <td className="bi-id">
                                      {employee.employeeId}
                                      {employee.initialsNo && employee.initialsNo !== employee.employeeId && (
                                        <span className="bi-sub">Matrix {employee.initialsNo}</span>
                                      )}
                                    </td>
                                    <td>{employee.name}</td>
                                    <td>{employee.department || "—"}</td>
                                    <td className="st-num">{rupees(was)}</td>
                                    <td className="st-num">{rupees(now)}</td>
                                    <td className={why ? "ih-kept" : "ih-undo"}>{why ? `Kept: ${why}` : "Goes back"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
