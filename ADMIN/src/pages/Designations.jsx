import { useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useConfirm } from "../components/ConfirmDialog";
import { isActive } from "../utils/employeeStatus";
import { useLive } from "../api/live";
import { NameDialog, TrashIcon } from "./Departments";

// Designation page: the list of designations (GET /api/designations,
// server/designation/designation.controller.js), added with "+ Add
// Designation" and deleted here. They are the choices of the Designation
// dropdown on Add / Edit Employee. Designations employees already have that
// are not in the list yet show on top, to add in one click. Deleting a name
// only takes it out of the dropdown: employees keep their designation.

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const keyOf = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toUpperCase();

export default function Designations() {
  const { can } = useAuth();
  const canEdit = can("departments.edit"); // add and delete, from Roles & Permissions
  const confirm = useConfirm();
  const [designations, setDesignations] = useState(null);
  const [employees, setEmployees] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false); // the Add dialog
  const [addingAll, setAddingAll] = useState(false);
  const [search, setSearch] = useState("");

  async function load() {
    try {
      const { data } = await api.get("/designations");
      setDesignations(data.designations || []);
      setError("");
    } catch (err) {
      // 404: the server running is older than this page (started before the
      // Designation list was added), so it has no /api/designations yet.
      setError(
        err.response?.status === 404
          ? "The HRMS server running now does not have the Designation list yet (it was started before this update). Restart the server, then press Try again."
          : err.response?.data?.message || err.message
      );
    }
  }
  useLive(["departments"], () => load());

  useEffect(() => {
    load();
    api
      .get("/employees")
      .then(({ data }) => setEmployees(data))
      .catch(() => setEmployees(null)); // then no counts and no "in use" list
  }, []);

  // Employees on the rolls today per designation (same name ignoring case),
  // and the designations they have, as typed, most used first.
  const { countOf, used } = useMemo(() => {
    const counts = new Map();
    const spelling = new Map();
    for (const e of employees || []) {
      const key = keyOf(e.designation);
      if (!key || !isActive(e)) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!spelling.has(key)) spelling.set(key, String(e.designation).trim().replace(/\s+/g, " "));
    }
    return {
      countOf: (name) => counts.get(keyOf(name)) || 0,
      used: [...spelling.entries()].map(([key, name]) => ({ key, name, n: counts.get(key) })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    };
  }, [employees]);

  const listed = new Set((designations || []).map((d) => keyOf(d.name)));
  const missing = designations ? used.filter((u) => !listed.has(u.key)) : [];
  const q = keyOf(search);
  const shown = (designations || []).filter((d) => !q || keyOf(d.name).includes(q));

  async function addDesignation(name) {
    await api.post("/designations", { name });
    await load();
    setAdding(false);
    setNotice(`"${name}" added.`);
  }

  async function addAll() {
    setAddingAll(true);
    setError("");
    try {
      const { data } = await api.post("/designations", { names: missing.map((m) => m.name) });
      await load();
      setNotice(`${plural(data.added.length, "designation")} added to the list.`);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setAddingAll(false);
    }
  }

  async function remove(item) {
    const n = countOf(item.name);
    const sure = await confirm({
      title: "Delete designation?",
      message: `"${item.name}" will no longer be offered on Add / Edit Employee.${
        n ? ` The ${plural(n, "employee")} who have it keep it.` : ""
      }`,
      confirmLabel: "Delete",
      danger: true
    });
    if (!sure) return;
    try {
      await api.delete(`/designations/${encodeURIComponent(item.name)}`);
      await load();
      setNotice(`"${item.name}" deleted.`);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Designations</h1>
          <p className="page-subtitle">
            {designations ? `${plural(designations.length, "designation")}. ` : ""}
            The choices of Designation on Add Employee and Edit details.
          </p>
        </div>
        {canEdit && (
          <div className="page-header-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAdding(true)}
              disabled={!designations}
              title={designations ? undefined : error ? "The list did not load: see the message below" : "Loading…"}
            >
              + Add Designation
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          {designations ? (
            <button className="btn" onClick={() => setError("")}>
              Dismiss
            </button>
          ) : (
            <button className="btn" onClick={load}>
              Try again
            </button>
          )}
        </div>
      )}
      {notice && !error && (
        <div className="detail-banner" role="status">
          <span>{notice}</span>
        </div>
      )}

      {missing.length > 0 && (
        <section className="card dg-missing" aria-labelledby="dg-missing-title">
          <div className="dg-missing-head">
            <div>
              <h2 id="dg-missing-title" className="dg-missing-title">
                Employees already have {plural(missing.length, "designation")} not in this list
              </h2>
              <p className="dg-missing-note">Add them so they show in the dropdown. Number = active employees with it.</p>
            </div>
            {canEdit && (
              <button type="button" className="btn btn-primary" onClick={addAll} disabled={addingAll}>
                {addingAll ? "Adding…" : `Add all ${missing.length}`}
              </button>
            )}
          </div>
          <ul className="dp-chips">
            {missing.map((m) => (
              <li key={m.key} className="dp-chip">
                <span>{m.name}</span>
                <span className="dp-chip-count" title={plural(m.n, "employee")}>
                  {m.n}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!designations && !error && <Loader text="Loading designations…" />}

      {designations && (
        <div className="card emp-list-card">
          {designations.length > 8 && (
            <div className="dg-search">
              <input
                className="bi-input"
                type="search"
                placeholder="Search designation"
                aria-label="Search designation"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          )}
          <div className="table-scroll emp-list-scroll">
            <table className="people-table emp-list-table dp-list-table">
              <thead>
                <tr>
                  <th>Designation</th>
                  {employees && <th className="st-num">Employees</th>}
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={3} className="bi-empty">
                      {designations.length
                        ? "No designation matches this search."
                        : `No designations yet.${canEdit ? " Add them with + Add Designation." : ""}`}
                    </td>
                  </tr>
                )}
                {shown.map((item) => (
                  <tr key={item.name} className="dp-list-row">
                    <td>
                      <span className="dp-list-name">{item.name}</span>
                    </td>
                    {employees && <td className="st-num dp-list-count">{countOf(item.name)}</td>}
                    {canEdit && (
                      <td className="dp-list-actions">
                        <button
                          type="button"
                          className="dp-delete"
                          aria-label={`Delete designation ${item.name}`}
                          title="Delete designation"
                          onClick={() => remove(item)}
                        >
                          <TrashIcon />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adding && (
        <NameDialog
          title="Add Designation"
          label="Designation name"
          placeholder="e.g. Senior Executive"
          submitLabel="Add Designation"
          onSubmit={addDesignation}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}
