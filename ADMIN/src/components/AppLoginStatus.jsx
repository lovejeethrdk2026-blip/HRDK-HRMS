import { useMemo, useState } from "react";
import { XLSX, loadXlsx } from "../utils/xlsx";

// App logins page > Login status tab: who is logged in to the employee app,
// on which phone, since when and when last used, with Log out for one phone.
// One table row per logged-in phone; employees not logged in get one row.
// Employees without an Employee ID cannot log in, so they are not listed.
// Data comes from the page (pages/AppLogins.jsx): rows = employees with their
// login state and phones (GET /api/employees/app-logins/phones).

const PLATFORMS = { android: "Android", ios: "iPhone", web: "Web browser" };
// The name the phone gives: its model, or the name set in its settings.
export const phoneName = (p) => p.model || "Unnamed phone";
const platformOf = (p) => PLATFORMS[p.platform] || p.platform || "";
// Phone times are recent (a login lasts 30 days at most): no year on screen.
const shortWhen = (d) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "–");
const fullWhen = (d) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

export default function AppLoginStatus({ rows, phonesMissing, busy, onLogOut }) {
  const [show, setShow] = useState("in");
  const [search, setSearch] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);

  // Employees who can log in (they have an Employee ID), after the Active tick.
  const people = useMemo(() => rows.filter((r) => r.username && (!activeOnly || r.active)), [rows, activeOnly]);
  const counts = useMemo(() => {
    const loggedIn = people.filter((r) => r.phones.length);
    return {
      in: loggedIn.length,
      out: people.length - loggedIn.length,
      all: people.length,
      phones: loggedIn.reduce((n, r) => n + r.phones.length, 0)
    };
  }, [people]);

  const q = search.trim().toLowerCase();
  const lines = useMemo(() => {
    const matches = (r) =>
      !q ||
      [r.employee.employeeId, r.username, r.employee.name, r.employee.department, ...r.phones.map((p) => p.model)].some((v) =>
        String(v ?? "").toLowerCase().includes(q)
      );
    const chosen = people.filter((r) => (show === "in" ? r.phones.length : show === "out" ? !r.phones.length : true) && matches(r));
    const out = [];
    for (const r of chosen) {
      if (r.phones.length) for (const p of r.phones) out.push({ r, p });
      else out.push({ r, p: null });
    }
    // Logged-in phones first, last used first; then the rest by code.
    return out.sort((a, b) => {
      if (a.p && b.p) return new Date(b.p.lastUsed || 0) - new Date(a.p.lastUsed || 0);
      if (a.p || b.p) return a.p ? -1 : 1;
      return String(a.r.employee.employeeId).localeCompare(String(b.r.employee.employeeId), undefined, { numeric: true });
    });
  }, [people, show, q]);

  async function download() {
    await loadXlsx();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Employee code", "Username (Employee ID)", "Name", "Department", "Login status", "Phone", "Phone type", "First login", "Last used", "Password"],
      ...lines.map(({ r, p }) => [
        r.employee.employeeId,
        r.username,
        r.employee.name,
        r.employee.department,
        p ? "Logged in" : "Not logged in",
        p ? phoneName(p) : "",
        p ? platformOf(p) : "",
        p ? fullWhen(p.firstLogin) : "",
        p ? fullWhen(p.lastUsed) : "",
        r.saved?.hasPassword ? "Set" : "None (ID-only login)"
      ])
    ]);
    sheet["!cols"] = [{ wch: 14 }, { wch: 20 }, { wch: 28 }, { wch: 24 }, { wch: 14 }, { wch: 26 }, { wch: 12 }, { wch: 20 }, { wch: 20 }, { wch: 20 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "App login status");
    XLSX.writeFile(book, `app-login-status-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  if (phonesMissing) {
    return (
      <div className="detail-banner" role="status">
        Login status could not be loaded: the HRMS server running now is older than this page. Restart the server, then reload.
      </div>
    );
  }

  return (
    <>
      <div className="al-chips" role="tablist" aria-label="Show">
        {[
          ["in", "Logged in"],
          ["out", "Not logged in"],
          ["all", "All"]
        ].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={show === key} className={`al-chip ${show === key ? "is-on" : ""}`} onClick={() => setShow(key)}>
            {label} <span>{counts[key]}</span>
          </button>
        ))}
        <span className="al-muted als-phones-total">
          {counts.phones} phone{counts.phones === 1 ? "" : "s"} logged in
        </span>
      </div>

      <div className="filters al-filters">
        <div className="field-group">
          <label htmlFor="als-search">Employee or phone</label>
          <input
            id="als-search"
            type="search"
            placeholder="Code, Employee ID, name, department or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className="al-check">
          <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Active employees only
        </label>
        <div className="al-bulk">
          <button className="btn" onClick={download} disabled={!lines.length}>
            Login status to Excel
          </button>
        </div>
      </div>

      <div className="card card-table">
        <div className="table-scroll">
          <table className="ps-table al-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Username</th>
                <th>Name</th>
                <th>Department</th>
                <th>Login status</th>
                <th>Phone</th>
                <th>First login</th>
                <th>Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map(({ r, p }) => (
                <tr key={p ? p.id : `none-${r.employee.employeeId}`}>
                  <td>{r.employee.employeeId}</td>
                  <td>
                    <strong>{r.username}</strong>
                  </td>
                  <td>
                    {r.employee.name}
                    {!r.active && <span className="al-muted"> (left)</span>}
                  </td>
                  <td>{r.employee.department || "–"}</td>
                  <td>
                    {p ? <span className="al-pill al-own">Logged in</span> : <span className="al-pill al-none">Not logged in</span>}
                    {p && !r.saved?.hasPassword && (
                      <span className="al-pill al-first" title="No password yet: anyone with this Employee ID can log in while ID-only login is on">
                        No password
                      </span>
                    )}
                    {r.saved?.disabled && <span className="al-pill al-noid">Login off</span>}
                  </td>
                  <td>
                    {p ? (
                      <>
                        <span className="al-phone-name" title={p.appVersion ? `App version ${p.appVersion}` : undefined}>
                          {phoneName(p)}
                        </span>
                        {platformOf(p) && <span className="al-muted"> · {platformOf(p)}</span>}
                      </>
                    ) : (
                      <span className="al-muted">–</span>
                    )}
                  </td>
                  <td title={p ? fullWhen(p.firstLogin) : undefined}>{p ? shortWhen(p.firstLogin) : "–"}</td>
                  <td title={p ? fullWhen(p.lastUsed) : undefined}>{p ? shortWhen(p.lastUsed) : "–"}</td>
                  <td>
                    {p && (
                      <div className="al-row-actions">
                        <button className="btn al-one btn-danger-outline" disabled={busy} onClick={() => onLogOut(r, p)}>
                          Log out
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!lines.length && (
                <tr>
                  <td colSpan={9} className="state-panel">
                    {show === "in" && !q ? "Nobody is logged in to the app right now." : "No employees match."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="al-muted al-foot">
        Phone: the name each phone gives (its model, or the name set in its settings). First login: when that phone logged in; Last used: when the app
        on it last talked to the server (logins made before this page existed show the last day the app was opened). A login stays for 30 days after the app was
        last opened. Log out sends that phone back to the login screen. No password: anyone who knows the Employee ID can log in while ID-only login
        (EMP_APP_ID_LOGIN) is on; generate a password on the Passwords tab to stop that.
      </p>
    </>
  );
}
