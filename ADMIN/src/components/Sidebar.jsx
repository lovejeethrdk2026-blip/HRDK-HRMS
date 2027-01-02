import { useEffect, useState } from "react";
import api from "../api/axios";
import Brand from "./Brand";
import { useLive } from "../api/live";

// Simple line icons (24x24 viewBox), stroked with currentColor.
const ICONS = {
  grid: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </svg>
  ),
  check: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  ),
  sheet: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="16" height="18" rx="2.5" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  ),
  // Income Tax: a percent sign in a box.
  tax: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="m15 9-6 6" />
      <circle cx="9.5" cy="9.5" r="1" />
      <circle cx="14.5" cy="14.5" r="1" />
    </svg>
  ),
  ledger: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="5" width="16" height="15" rx="2.5" />
      <path d="M4 10h16M9 3v4M15 3v4M8 14h3M8 17h6" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </svg>
  ),
  chat: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5Z" />
      <path d="M8 10h8M8 13h5" />
    </svg>
  ),
  tree: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="5" rx="1.5" />
      <rect x="3" y="16" width="6" height="5" rx="1.5" />
      <rect x="15" y="16" width="6" height="5" rx="1.5" />
      <path d="M12 8v4M6 16v-4h12v4" />
    </svg>
  ),
  // Employee Exit: a door with an arrow going out.
  exit: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8" />
      <path d="M13 12h8M18 9l3 3-3 3" />
    </svg>
  ),
  badge: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="11" r="2" />
      <path d="M6 16a3 3 0 0 1 6 0M14 10h3M14 13h3" />
    </svg>
  )
};

// The panel's jobs: the employee list, the daily attendance register and payroll.
export const MENU = [
  {
    section: "Overview",
    entries: [{ key: "dashboard", label: "Dashboard", icon: "grid" }]
  },
  {
    section: "People",
    entries: [
      {
        key: "employeesMenu",
        label: "Employees",
        icon: "users",
        items: [
          { key: "addEmployee", label: "Add Employee" },
          { key: "employees", label: "All Employees" },
          // Bulk changes that touch many employees at once.
          { heading: "Bulk changes" },
          { key: "updateDetails", label: "Update details" },
          { key: "bulkIncrement", label: "Salary increment" },
          { key: "bulkDepartmentChange", label: "Department change" },
          { key: "bulkStateChange", label: "State change" },
          { heading: "History" },
          // Saved bulk increments with Undo (pages/IncrementHistory.jsx).
          { key: "incrementHistory", label: "Increment history" }
          // App logins (pages/AppLogins.jsx) is in the top-right account menu (TopNav.jsx).
        ]
      },
      // Everybody in one list, where an exit is entered and a rejoin or undo
      // done (pages/EmployeeExit.jsx). Kept out of the Employees dropdown so
      // HR reaches it in one click.
      { key: "employeeExit", label: "Employee Exit", icon: "exit" },
      // Department and Designation masters, together in one dropdown.
      {
        key: "organizationMenu",
        label: "Organization",
        icon: "tree",
        items: [
          // Department -> sub-department -> employees, from the COSEC master.
          { key: "departments", label: "Department" },
          // Designation list for the Add / Edit Employee dropdown (pages/Designations.jsx).
          { key: "designations", label: "Designation" }
        ]
      },
      // Who reports to whom, from the employee master.
      { key: "reportingChart", label: "Reporting Chart", icon: "tree" },
      // Chats with employees from the HRDK app (pages/Messages.jsx).
      { key: "messages", label: "Messages", icon: "chat" }
    ]
  },
  {
    section: "Attendance",
    entries: [
      {
        key: "attendanceMenu",
        label: "Daily Register",
        icon: "check",
        // Views of pages/Attendance.jsx, apart from COSEC Employees.
        items: [
          { key: "attendanceAll", label: "All Employees" },
          // Everyone on the COSEC master, with HR's own Active / Left (pages/CosecEmployees.jsx).
          { key: "cosecEmployees", label: "COSEC Employees" },
          { key: "attendance", label: "Daily Register" }
        ]
      },
      // Its own menu, apart from Daily Register (pages/AttendanceRegister.jsx).
      { key: "attendanceRegister", label: "Attendance Register", icon: "sheet" },
      {
        key: "leaveMenu",
        label: "Leave",
        icon: "ledger",
        items: [
          // All views of pages/Leave.jsx: requests (apply / approve), leave
          // types, each employee's own days a year, balances.
          { key: "leave", label: "Leave Requests" },
          { key: "leaveTypes", label: "Leave Types" },
          { key: "leaveSetup", label: "Employee Leave Setup" },
          { key: "leaveBalances", label: "Leave Balances" },
          // Company holidays, paid for everyone (pages/Holidays.jsx).
          { key: "holidays", label: "Holidays" }
        ]
      }
    ]
  },
  {
    section: "Payroll",
    entries: [
      // Every employee's salary of a month, worked out in HRMS (pages/MonthlySalary.jsx).
      { key: "monthlySalary", label: "Monthly Salary", icon: "sheet" },
      // Extra pay and deductions HR gives employees (pages/PayComponents.jsx).
      { key: "payComponents", label: "Add-on / Less-on", icon: "sheet" },
      {
        key: "paySheets",
        label: "Pay Sheet",
        icon: "sheet",
        items: [
          // Factories / Boiler Act audit data, month by month (pages/BoilerReturn.jsx).
          { key: "boilerReturn", label: "Boiler Return" },
          { key: "paySheet1", label: "Salary Summary" },
          { key: "paySheet2", label: "Salary Detail" },
          { key: "empCost", label: "Emp Cost" },
          { key: "financialSummary", label: "Financial Summary" }
        ]
      },
      {
        key: "loanMenu",
        label: "Employee Loan",
        icon: "ledger",
        items: [
          // Loans given in HRMS: request, approve, EMI schedule (pages/EmployeeLoan.jsx).
          { key: "employeeLoan", label: "Employee Loan" },
          // Loan balances read from BC365 G/L 1602 (PaySheets.jsx, sheet 3).
          { key: "paySheet3", label: "Loans (BC365)" }
        ]
      },
      {
        key: "fnfMenu",
        label: "F&F Settlement",
        icon: "ledger",
        items: [
          // Full and final settlement of employees who left (pages/FnfSettlement.jsx).
          { key: "fnf", label: "F&F Settlement" },
          // What the settlement is worked out with (pages/FnfRules.jsx).
          { key: "fnfRules", label: "F&F Rules" }
        ]
      },
      // HR's own pay components (pages/PayFormulas.jsx).
      { key: "payFormulas", label: "Pay Formulas", icon: "sheet" }
    ]
  }
];

const FLAT = MENU.flatMap((group) => group.entries);

// The menu without the pages this user may not open (canOpen from App.jsx);
// a dropdown or section left empty is dropped too.
export function visibleMenu(canOpen) {
  return MENU.map((group) => ({
    ...group,
    entries: group.entries
      .map((entry) => (entry.items ? { ...entry, items: pruneItems(entry.items, canOpen) } : entry))
      .filter((entry) => (entry.items ? entry.items.some((item) => item.key) : canOpen(entry.key)))
  })).filter((group) => group.entries.length > 0);
}

// Keep the links a user may open, plus any section heading that still has a
// link under it (a heading with nothing before the next heading/end is dropped).
function pruneItems(items, canOpen) {
  const kept = items.filter((item) => item.heading || canOpen(item.key));
  return kept.filter((item, i) => !item.heading || (kept[i + 1] && !kept[i + 1].heading));
}

// Title of a page key, for the title bar.
export function pageTitle(page) {
  for (const entry of FLAT) {
    if (entry.key === page) return entry.label;
    const sub = entry.items?.find((item) => item.key === page);
    if (sub) return sub.label;
  }
  return "Daily Register";
}

function relativeTime(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

// Clock + COSEC sync freshness. The one place the chrome reports on itself,
// so an admin can tell at a glance whether what they are looking at is current.
// Shown in the top bar, and in the drawer while it is open.
export function StatusStrip({ className = "sidebar-status" }) {
  const [clock, setClock] = useState(() => new Date());
  const [sync, setSync] = useState(null);

  useEffect(() => {
    const tick = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(tick);
  }, []);

  // The sync just wrote punches: show the fresh "Synced ..." at once.
  const [syncTick, setSyncTick] = useState(0);
  useLive(["attendance"], () => setSyncTick((t) => t + 1));

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .get("/attendance/sync")
        .then(({ data }) => !cancelled && setSync(data))
        .catch(() => {});
    load();
    const poll = setInterval(load, 60000);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [syncTick]);

  // Stale once it has missed two scheduled runs, or if the last run errored.
  const staleAfterMs = ((sync?.intervalMinutes || 5) * 2 + 1) * 60000;
  const stale =
    !sync?.lastRunAt || Boolean(sync.lastError) || Date.now() - new Date(sync.lastRunAt) > staleAfterMs;

  let label = "Connecting";
  if (sync?.running) label = "Syncing now";
  else if (sync?.lastError) label = "Sync failed";
  else if (sync?.lastRunAt) label = `Synced ${relativeTime(sync.lastRunAt)}`;

  return (
    <div className={`${className} ${stale ? "is-stale" : ""}`}>
      <span className="status-dot" aria-hidden="true" />
      <span className="status-label">{label}</span>
      <span className="status-clock">{clock.toLocaleTimeString("en-GB")}</span>
    </div>
  );
}

// The menu as a drawer for narrow screens, where the top bar has no room for
// it; it slides in over the page (open/onClose). Hidden on wide screens.
export default function Sidebar({ page, onNavigate, open, onClose, counts, canOpen }) {
  const [openGroup, setOpenGroup] = useState(() =>
    FLAT.find((e) => e.items?.some((i) => i.key === page))?.key || ""
  );

  function renderEntry(entry) {
    if (!entry.items) {
      const count = counts?.[entry.key];
      return (
        <button
          key={entry.key}
          className={`sidebar-link ${page === entry.key ? "active" : ""}`}
          onClick={() => onNavigate(entry.key)}
        >
          <span className="sidebar-icon">{ICONS[entry.icon]}</span>
          <span className="sidebar-label">{entry.label}</span>
          {count ? <span className="sidebar-badge">{count}</span> : null}
        </button>
      );
    }

    const expanded = openGroup === entry.key;
    return (
      <div key={entry.key} className="sidebar-group">
        <button
          className={`sidebar-link ${entry.items.some((i) => i.key === page) ? "active" : ""}`}
          onClick={() => setOpenGroup(expanded ? "" : entry.key)}
          aria-expanded={expanded}
        >
          <span className="sidebar-icon">{ICONS[entry.icon]}</span>
          <span className="sidebar-label">{entry.label}</span>
          <span className={`sidebar-caret ${expanded ? "open" : ""}`} aria-hidden="true">
            &#9662;
          </span>
        </button>
        {expanded && (
          <div className="sidebar-sub">
            {entry.items.map((item) =>
              item.heading ? (
                <div key={`h-${item.heading}`} className="sidebar-subheading">
                  {item.heading}
                </div>
              ) : (
                <button
                  key={item.key}
                  className={`sidebar-sublink ${page === item.key ? "active" : ""}`}
                  onClick={() => onNavigate(item.key)}
                >
                  {item.label}
                </button>
              )
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}

      <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand">
          <Brand />
        </div>

        {open && <StatusStrip />}

        {visibleMenu(canOpen).map((group) => (
          <div key={group.section}>
            <div className="sidebar-section-title">{group.section}</div>
            <nav className="sidebar-nav">{group.entries.map(renderEntry)}</nav>
          </div>
        ))}
      </aside>
    </>
  );
}
