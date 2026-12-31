import { useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { ExitForm, ExitPanel } from "../components/EmployeeExit";
import Loader from "../components/Loader";
import { useLive } from "../api/live";
import { exportExitsToExcel } from "../utils/exportExits";
import { rupees } from "../utils/attendanceMarks";
import { statusOf } from "../utils/employeeStatus";
import { inMyDepartments } from "../utils/userScope";
import { openExitOf } from "@salary";

// Employee Exit: everybody in one list, and the exit is entered from here
// (the Employees card no longer has the Exit button; it only shows the exit
// of someone who has already left). Working employees get Save exit, employees
// who have left get Rejoin / Undo exit — the same forms as before
// (components/EmployeeExit.jsx), so the server side is unchanged:
// POST /api/employees/:employeeId/exit | rejoin | undo-exit.

// The Working / Left / All buttons: which statuses each one shows.
// "leaving" = exit saved, last working day still ahead: they still work here.
const STATUS_FILTERS = [
  ["working", "Working", ["active", "leaving"]],
  ["left", "Left", ["left"]],
  ["all", "All", ["active", "leaving", "left"]]
];

// After an Exit, Rejoin or Undo exit: whether it reached Daily Register >
// COSEC Employees, which attendance and salary go by (server
// dailyRegister/exitStatus.js). The COSEC machine itself is never touched:
// the card is switched off in Matrix by hand.
const COSEC_NOTES = {
  left: " Also marked Left in COSEC Employees: attendance and salary stop after that day.",
  active: " Active again in COSEC Employees too.",
  missing: " Not found in COSEC Employees (check the Initials No.), so nothing was changed there.",
  failed: " COSEC Employees could not be updated: set the status there by hand (Daily Register > COSEC Employees)."
};

// "Lovejeet gehlot" -> "LG"
function initials(name) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => word[0].toUpperCase()).join("") || "?";
}

// What every employee still owes on running loans: Map(COSEC ID -> balance).
// Empty for a role that may not see loans; it is only a reminder, so a failed
// call is ignored and the exit can still be saved.
function useLoanBalances() {
  const { can } = useAuth();
  const canSee = can("loans.view");
  const [owed, setOwed] = useState(() => new Map());
  useEffect(() => {
    if (!canSee) return undefined;
    let cancelled = false;
    api
      .get("/loans/requests", { params: { status: "Approved" } })
      .then(({ data }) => {
        if (cancelled) return;
        const map = new Map();
        for (const loan of data.requests || []) {
          if (loan.state?.stage !== "Running") continue;
          const id = String(loan.employeeId);
          map.set(id, (map.get(id) || 0) + loan.state.balance);
        }
        setOwed(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canSee]);
  return owed;
}

// The status chip of one line.
function StatusChip({ employee }) {
  const status = statusOf(employee);
  if (status === "active") return <span className="emp-chip emp-chip-on">Active</span>;
  const day = openExitOf(employee).lastWorkingDay;
  return (
    <span className={`emp-chip ${status === "left" ? "emp-chip-left" : "emp-chip-leaving"}`}>
      {status === "left" ? `Left ${day}` : `Leaving ${day}`}
    </span>
  );
}

// The list: one line per employee, with the button that opens their exit.
function ExitList({ employees, owed, onOpen }) {
  const seeLoans = useAuth().can("loans.view");
  return (
    <div className="card emp-list-card">
      <div className="table-scroll emp-list-scroll">
        <table className="people-table emp-list-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Designation</th>
              <th>Department</th>
              <th>Joined</th>
              <th>Status</th>
              {seeLoans && <th className="st-num">Loan due</th>}
              <th aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {employees.map((employee) => {
              const open = () => onOpen(employee.employeeId);
              const left = statusOf(employee) === "left";
              const due = owed.get(String(employee.initialsNo || employee.employeeId || "").trim()) || 0;
              return (
                <tr
                  key={employee.employeeId}
                  className={`emp-list-row${left ? " is-left" : ""}`}
                  tabIndex={0}
                  onClick={open}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open())}
                >
                  <td>
                    <span className="emp-list-who">
                      <span className="emp-avatar emp-avatar-sm" aria-hidden="true">
                        {initials(employee.name)}
                      </span>
                      <span className="emp-card-name">{employee.name}</span>
                      <span className="emp-card-code">#{employee.employeeId}</span>
                    </span>
                  </td>
                  <td>{employee.designation || "—"}</td>
                  <td>
                    {employee.department || "—"}
                    {employee.subDepartment && <span className="emp-list-sub"> · {employee.subDepartment}</span>}
                  </td>
                  <td className="emp-list-date">{employee.joiningDate || "—"}</td>
                  <td>
                    <StatusChip employee={employee} />
                  </td>
                  {seeLoans && <td className="st-num emp-list-ctc">{due ? rupees(due) : "—"}</td>}
                  <td className="emp-list-open">
                    {openExitOf(employee) ? "Exit details" : "Exit"}
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                      <path
                        d="M6 4l4 4-4 4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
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

// One employee opened from the list: who they are, and the exit form or, once
// they have left, the exit with Rejoin and Undo exit.
function ExitDetail({ employee, due, onBack, onDone }) {
  const { can } = useAuth();
  const exit = openExitOf(employee);
  const role = [employee.designation, employee.department, employee.subDepartment].filter(Boolean).join(" · ");
  return (
    <div className="emp-list">
      <button type="button" className="btn btn-ghost emp-back" onClick={onBack}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M10 4l-4 4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        All employees
      </button>
      <article className="card emp-card is-open">
        <div className="emp-card-head emp-card-head-static">
          <span className="emp-avatar" aria-hidden="true">
            {initials(employee.name)}
          </span>
          <span className="emp-card-who">
            <span className="emp-card-name">
              {employee.name}
              <span className="emp-card-code">#{employee.employeeId}</span>
            </span>
            {role && <span className="emp-card-role">{role}</span>}
            <span className="emp-card-meta">
              <StatusChip employee={employee} />
              {employee.state && <span className="emp-chip">{employee.state}</span>}
              {employee.joiningDate && <span className="emp-chip">Joined {employee.joiningDate}</span>}
              {due > 0 && <span className="emp-chip emp-chip-leaving">Loan due {rupees(due)}</span>}
            </span>
          </span>
        </div>
        <div className="emp-card-body">
          {exit ? (
            <ExitPanel employee={employee} exit={exit} canChange={can("employees.transfer")} onDone={onDone} />
          ) : can("employees.transfer") ? (
            <ExitForm employee={employee} onCancel={onBack} onDone={(updated) => onDone(updated, "exit")} />
          ) : (
            <p className="st-note">Your role may not enter an exit (employees.transfer).</p>
          )}
        </div>
      </article>
    </div>
  );
}

export default function EmployeeExitPage() {
  const { user, can } = useAuth();
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null); // the employee open in full, null: the list
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("working");
  const [department, setDepartment] = useState(""); // "": every department
  const [note, setNote] = useState(""); // what the last exit, rejoin or undo did
  const owed = useLoanBalances();

  async function load() {
    setError("");
    try {
      const { data } = await api.get("/employees");
      setEmployees(data);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  // Another HR user saved an exit, or an employee changed their details.
  useLive(["employees"], () => load());

  // "Their department" roles see only employees of their own departments.
  const ownOnly = user.role !== "admin" && user.employeeScope === "department";
  const visible = useMemo(
    () => (employees || []).filter((employee) => !ownOnly || inMyDepartments(user, employee)),
    [employees, ownOnly, user]
  );
  const departments = useMemo(
    () => [...new Set(visible.map((e) => e.department).filter(Boolean))].sort(),
    [visible]
  );

  // Search box: every word typed must be in the employee code, Matrix ID or
  // name ("366", "emp_00366", "yash singh").
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const inDepartment = visible.filter((employee) => {
    if (department && employee.department !== department) return false;
    if (!words.length) return true;
    const text = [employee.employeeId, employee.initialsNo, employee.name].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const counts = Object.fromEntries(
    STATUS_FILTERS.map(([key, , statuses]) => [key, inDepartment.filter((e) => statuses.includes(statusOf(e))).length])
  );
  const statuses = STATUS_FILTERS.find(([key]) => key === statusFilter)[2];
  const shown = inDepartment.filter((employee) => statuses.includes(statusOf(employee)));
  const opened = openId && visible.find((employee) => employee.employeeId === openId);

  // An exit, rejoin or undo was saved: say what happened and reload the list.
  function finish(record, kind) {
    const what =
      kind === "exit"
        ? `leaves with last working day ${record.exits?.at(-1)?.lastWorkingDay}.`
        : kind === "rejoin"
          ? `rejoined from ${record.exits?.at(-1)?.rejoinDate}.`
          : "exit undone; active again.";
    setNote(`${record.employeeId} (${record.name}) ${what}${COSEC_NOTES[record.cosecStatus] || ""}`);
    setOpenId(null);
    load();
    window.scrollTo(0, 0);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Employee Exit</h1>
          <p className="page-subtitle">
            Everybody in one list: open an employee to save their exit, or to rejoin them. From the day after the last
            working day they are Inactive and Left in Daily Register &gt; COSEC Employees, so attendance and salary stop
            there too. The COSEC machine itself is not touched: switch the card off in Matrix by hand.
          </p>
        </div>
        {can("employees.report") && (
          <div className="page-header-actions">
            <button
              type="button"
              className="btn"
              disabled={!visible.length}
              onClick={async () => {
                const exits = await exportExitsToExcel(visible);
                setNote(exits ? `Downloaded ${exits} exit${exits === 1 ? "" : "s"}.` : "No one has left yet.");
              }}
            >
              Download exit report
            </button>
          </div>
        )}
      </div>
      {note && (
        <div className="detail-banner" role="status">
          <span>{note}</span>
        </div>
      )}
      {error && (
        <p className="st-error" role="alert">
          {error}
        </p>
      )}
      {!employees ? (
        <Loader text="Loading employees…" />
      ) : opened ? (
        <ExitDetail
          key={opened.employeeId}
          employee={opened}
          due={owed.get(String(opened.initialsNo || opened.employeeId || "").trim()) || 0}
          onBack={() => setOpenId(null)}
          onDone={finish}
        />
      ) : (
        <>
          <div className="filters emp-filters">
            <div className="field-group emp-search">
              <label htmlFor="exit-search">Search</label>
              <input
                id="exit-search"
                type="search"
                placeholder="Employee ID or name"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="field-group">
              <span className="emp-status-label" id="exit-status">
                Status
              </span>
              <div className="segmented emp-status" role="group" aria-labelledby="exit-status">
                {STATUS_FILTERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={statusFilter === key ? "active" : undefined}
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                  >
                    {label} <span className="emp-status-count">{counts[key]}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="field-group">
              <label htmlFor="exit-dept">Department</label>
              <select id="exit-dept" value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">All departments</option>
                {departments.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {shown.length ? (
            <ExitList employees={shown} owed={owed} onOpen={setOpenId} />
          ) : (
            <p className="st-note">No employee here. Change the search, status or department.</p>
          )}
        </>
      )}
    </div>
  );
}
