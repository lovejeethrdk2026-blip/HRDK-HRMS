import { useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { SECTIONS } from "./AddEmployee";
import { isActive } from "../utils/employeeStatus";
import {
  DATE_COLUMNS,
  TEXT_COLUMNS,
  cellText,
  choicesFor,
  download,
  headingOf,
  listed,
  listedSalutation,
  normal,
  shownValue,
  toDmy
} from "../utils/employeeSheet";
import { idNumber, isIdPath } from "../utils/idProofs";
import { inMyDepartments } from "../utils/userScope";

// Employees > Update details: some details of employees already in HRMS (200
// mobile numbers today, 6 emails tomorrow) without the whole sheet again.
// Step 1 which details, step 2 their Excel sheet: download, fill, upload.
// Ticking employees (step 3) is only to get their codes filled in on the sheet
// or to type a few values on the page (step 4). Then old and new side by side,
// and only then Save. Server: POST /api/employees/bulk-details (dryRun for the check).
// Look: sh-* styles in theme.css.

// Not changed here: who the row is, and what is kept as a dated history with
// its own page (server/employee/bulkDetails.js has the same list the other way
// round).
const NOT_HERE = new Set([
  "employeeId",
  "name",
  "department",
  "subDepartment",
  "state",
  "payVersion",
  "yearlyCtc",
  "monthlyCtc",
  "pfApplicable",
  "esicApplicable",
  "permanentSameAsCurrent",
  "otherId.type",
  "otherId.number"
]);
const ALL_FIELDS = SECTIONS.flatMap((section) => section.fields).filter((field) => field.type !== "age");
const GROUPS = SECTIONS.map((section) => ({
  title: section.title,
  fields: section.fields.filter((field) => field.type !== "age" && !NOT_HERE.has(field.path))
})).filter((group) => group.fields.length);
const FIELDS = GROUPS.flatMap((group) => group.fields);
const FIELD_OF = Object.fromEntries(FIELDS.map((field) => [field.path, field]));
// The chip and column names: the sheet's headings, without the date format.
const nameOf = (field) => headingOf(field).replace(" (DD-MM-YYYY)", "");
const labelOf = (path) =>
  FIELD_OF[path] ? nameOf(FIELD_OF[path]) : path === "permanentSameAsCurrent" ? "Permanent same as local" : path;

// Short headings HR types in a sheet of their own.
const ALIASES = {
  employeeId: ["emp code", "employee id", "emp id", "code"],
  name: ["name", "emp name"],
  mobile: ["mobile", "mobile number", "number", "phone", "phone number"],
  email: ["email", "mail", "mail id", "e-mail"],
  aadhaarNo: ["aadhaar", "aadhar", "aadhaar number", "aadhar no"],
  pan: ["pan", "pan number"],
  "bank.accountNo": ["account no", "account number", "bank account number"],
  "bank.ifscCode": ["ifsc"]
};
const TYPE_HERE_MAX = 50; // more ticked than this: Excel only
const BLANK_ROWS = 1000; // rows with dropdowns on a sheet with no one ticked
const SHEET = "Update details";

const valueOf = (employee, path) =>
  String(
    (isIdPath(path) ? idNumber(employee, path) : path.split(".").reduce((node, key) => node?.[key], employee)) ?? ""
  ).trim();

const heading = (text) => normal(String(text ?? "").replace(/_/g, " ")).replace(/[.:]+$/, "");
function fieldOfHeading(text) {
  const typed = heading(text);
  if (!typed) return null;
  return (
    ALL_FIELDS.find((f) => heading(headingOf(f)) === typed || heading(nameOf(f)) === typed) ||
    ALL_FIELDS.find((f) => ALIASES[f.path]?.includes(typed)) ||
    ALL_FIELDS.find((f) => heading(f.label) === typed) ||
    null
  );
}

// A typed value as the form would save it: { value } or { error }.
function tidy(path, text, choices) {
  const field = FIELD_OF[path];
  let value = String(text ?? "").trim();
  if (!value) return { value: "" };
  if (path === "salutation") value = listedSalutation(value);
  if (DATE_COLUMNS.has(path)) value = toDmy(value);
  if (field.inputMode === "numeric") value = value.replace(/[\s-]/g, "");
  if (field.upper) value = value.toUpperCase();
  const picks = choices[path];
  if (picks?.length) {
    value = listed(picks, value);
    // A relation may be anything; the rest are the form's own lists.
    if (!path.endsWith(".relation") && !picks.includes(value)) {
      return { error: `${labelOf(path)} "${value}" is not in the list` };
    }
  }
  return { value };
}

// "Vikas  Kumar" and "VIKAS KUMAR." are the same name.
const sameName = (a, b) => normal(a).replace(/[^a-z0-9]/g, "") === normal(b).replace(/[^a-z0-9]/g, "");

// The sheet: one empty column per picked detail, with the ticked employees'
// code and name filled in; nobody ticked = empty rows for HR to write the codes.
async function downloadSheet(employees, fields, choices) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(SHEET, { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  const lists = workbook.addWorksheet("Lists", { state: "hidden" });
  sheet.columns = [
    { header: "Employee code", width: 18, style: { numFmt: "@" } },
    { header: "Employee name", width: 30 },
    ...fields.map((field) => ({
      header: headingOf(field),
      width: Math.max(20, headingOf(field).length + 4),
      style: TEXT_COLUMNS.has(field.path) ? { numFmt: "@" } : {}
    }))
  ];
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  for (const employee of employees) sheet.addRow([String(employee.employeeId), employee.name]);
  fields.forEach((field, i) => {
    const picks = choices[field.path];
    if (!picks?.length) return;
    const column = lists.getColumn(i + 1);
    picks.forEach((pick, row) => (lists.getCell(row + 1, i + 1).value = shownValue(field.path, pick)));
    for (let row = 2; row <= (employees.length || BLANK_ROWS) + 1; row++) {
      sheet.getCell(row, i + 3).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`Lists!$${column.letter}$1:$${column.letter}$${picks.length}`],
        showErrorMessage: !field.path.endsWith(".relation"),
        errorTitle: field.label,
        error: "Pick a value from the list."
      };
    }
  });
  download(await workbook.xlsx.writeBuffer(), "Employee_update_details.xlsx");
}

// A filled sheet -> { rows: [{ employeeId, name, values, error }], ignored:
// headings of columns that cannot be changed here }.
async function readSheet(file) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet(SHEET) || workbook.worksheets[0];
  if (!sheet) throw new Error("The file has no sheets.");

  const columns = {}; // path -> column number
  const ignored = [];
  sheet.getRow(1).eachCell((cell, column) => {
    const text = cellText(cell, "");
    if (!text) return;
    const path = fieldOfHeading(text)?.path;
    if (path && columns[path]) throw new Error(`Two columns are for ${labelOf(path)}. Keep only one.`);
    if (path === "employeeId" || path === "name" || FIELD_OF[path]) columns[path] = column;
    else ignored.push(text);
  });
  if (!columns.employeeId) throw new Error('The first row needs an "Employee code" heading.');
  const paths = Object.keys(columns).filter((path) => FIELD_OF[path]);
  if (!paths.length) {
    throw new Error(
      `No column that can be updated here${ignored.length ? ` (found: ${ignored.join(", ")})` : ""}. Use the downloaded sheet's headings.`
    );
  }

  const rows = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const values = {};
    let error = "";
    for (const path of paths) {
      const cell = row.getCell(columns[path]);
      values[path] = cellText(cell, path);
      // Excel keeps 15 digits of a number; the rest have already become zeros.
      if (typeof cell.value === "number" && Math.abs(cell.value) >= 1e15) {
        error = `${labelOf(path)}: Excel has rounded this long number. Format the cell as Text and type it again`;
      }
    }
    if (!Object.values(values).some(Boolean)) return; // left empty: nothing to do
    rows.push({
      employeeId: cellText(row.getCell(columns.employeeId), "employeeId"),
      name: columns.name ? cellText(row.getCell(columns.name), "name") : "",
      values,
      error
    });
  });
  return { rows, ignored };
}

export default function UpdateDetails() {
  const { user } = useAuth();
  const fileInput = useRef(null);
  const [employees, setEmployees] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [error, setError] = useState("");
  const [paths, setPaths] = useState([]); // picked details, in the form's order
  const [filter, setFilter] = useState({ department: "", search: "", blank: false });
  const [picked, setPicked] = useState(() => new Set());
  const [typed, setTyped] = useState({}); // "code|path" -> text
  const [busy, setBusy] = useState("");
  const [check, setCheck] = useState(null); // { rows, results, ignored, saved }

  async function load() {
    try {
      const { data } = await api.get("/employees");
      setEmployees(data);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }
  useEffect(() => {
    load();
    api.get("/departments").then(({ data }) => setDepartments(data.departments || [])).catch(() => {});
    api.get("/designations").then(({ data }) => setDesignations(data.designations || [])).catch(() => {});
  }, []);

  const choices = useMemo(() => choicesFor(departments, designations), [departments, designations]);
  const fields = paths.map((path) => FIELD_OF[path]);
  const ownOnly = user.role !== "admin" && user.employeeScope === "department";
  const active = useMemo(
    () =>
      (employees || [])
        .filter((e) => isActive(e) && (!ownOnly || inMyDepartments(user, e)))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [employees, ownOnly, user]
  );
  const inDepartments = useMemo(
    () => [...new Set(active.map((e) => e.department).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [active]
  );
  const search = filter.search.trim().toLowerCase();
  const shown = active.filter(
    (e) =>
      (!filter.department || e.department === filter.department) &&
      (!search || e.name.toLowerCase().includes(search) || String(e.employeeId).toLowerCase().includes(search)) &&
      (!filter.blank || !paths.length || paths.some((path) => !valueOf(e, path)))
  );
  const chosen = active.filter((e) => picked.has(e.employeeId));
  const allShownPicked = shown.length > 0 && shown.every((e) => picked.has(e.employeeId));
  const filledCount = chosen.reduce(
    (sum, e) => sum + paths.filter((path) => (typed[`${e.employeeId}|${path}`] || "").trim()).length,
    0
  );

  const togglePath = (path) =>
    setPaths((was) => {
      const next = new Set(was);
      next.has(path) ? next.delete(path) : next.add(path);
      return FIELDS.map((f) => f.path).filter((p) => next.has(p));
    });
  const toggle = (id) =>
    setPicked((was) => {
      const next = new Set(was);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const toggleAll = () =>
    setPicked((was) => {
      const next = new Set(was);
      for (const e of shown) allShownPicked ? next.delete(e.employeeId) : next.add(e.employeeId);
      return next;
    });

  async function run(what, work) {
    setBusy(what);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      window.scrollTo(0, 0);
    } finally {
      setBusy("");
    }
  }

  // Asks the server what these rows would change, and shows it. Saves nothing.
  async function checkRows(rows, ignored = []) {
    if (!rows.length) throw new Error("Nothing is filled in yet.");
    const good = [];
    const results = rows.map((row) => {
      const values = {};
      let problem = row.error || "";
      for (const [path, text] of Object.entries(row.values)) {
        const { value, error: wrong } = tidy(path, text, choices);
        if (wrong) problem ||= wrong;
        else if (value) values[path] = value;
      }
      if (problem) return { employeeId: row.employeeId, name: row.name, ok: false, message: problem, changes: [] };
      good.push({ employeeId: row.employeeId, values });
      return null;
    });
    if (good.length) {
      const { data } = await api.post("/employees/bulk-details", { rows: good, dryRun: true });
      let next = 0;
      results.forEach((result, i) => {
        if (result) return;
        const answer = data.results[next++];
        // The code decides who is changed; another name beside it on the sheet
        // may mean a wrong code, so it is pointed out.
        const other = answer.name && rows[i].name && !sameName(answer.name, rows[i].name) ? rows[i].name : "";
        results[i] = { ...answer, name: answer.name || rows[i].name, nameOnSheet: other };
      });
    }
    // Only what passed and really changes something is sent on Save.
    const toSave = new Set(results.filter((r) => r.ok && r.changes.length).map((r) => r.employeeId));
    setCheck({ rows: good.filter((row) => toSave.has(row.employeeId)), results, ignored, saved: false });
    window.scrollTo(0, 0);
  }

  const checkTyped = () =>
    run("check", () =>
      checkRows(
        chosen
          .map((e) => ({
            employeeId: e.employeeId,
            name: e.name,
            values: Object.fromEntries(paths.map((path) => [path, typed[`${e.employeeId}|${path}`] || ""]))
          }))
          .filter((row) => Object.values(row.values).some((text) => text.trim()))
      )
    );

  function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file may be picked again after fixing it
    if (!file) return;
    run("upload", async () => {
      const { rows, ignored } = await readSheet(file);
      await checkRows(rows, ignored);
    });
  }

  const save = () =>
    run("save", async () => {
      const { data } = await api.post("/employees/bulk-details", { rows: check.rows });
      const failedBefore = check.results.filter((r) => !r.ok);
      setCheck({ rows: [], results: [...failedBefore, ...data.results], ignored: [], saved: true });
      // Boxes just saved are emptied; the ones that failed stay to be fixed.
      const saved = new Set(data.results.filter((r) => r.ok).map((r) => r.employeeId));
      setTyped((was) => Object.fromEntries(Object.entries(was).filter(([key]) => !saved.has(key.split("|")[0]))));
      window.scrollTo(0, 0);
      await load();
    });

  const banner = error && (
    <div className="error-banner" role="alert">
      <span>{error}</span>
    </div>
  );

  if (check) {
    const failed = check.results.filter((r) => !r.ok);
    const changed = check.results.filter((r) => r.ok && r.changes.length);
    const otherNames = check.saved ? [] : changed.filter((r) => r.nameOnSheet);
    const same = check.results.length - failed.length - changed.length;
    const people = (n) => `${n} employee${n === 1 ? "" : "s"}`;
    return (
      <div className="sh-page">
        <div className="page-header sh-head">
          <div>
            <h1 className="page-title">{check.saved ? "Details updated" : "Check before saving"}</h1>
            <p className="page-subtitle">
              {check.saved
                ? `${people(changed.length)} updated${failed.length ? `, ${failed.length} not saved` : ""}.`
                : "Nothing is saved yet. Look at the old and new values, then save."}
            </p>
          </div>
          <div className="sh-bar-actions">
            <button type="button" className="btn" onClick={() => setCheck(null)} disabled={Boolean(busy)}>
              {check.saved ? "Update more" : "Back"}
            </button>
            {!check.saved && (
              <button type="button" className="btn btn-primary" onClick={save} disabled={Boolean(busy) || !changed.length}>
                {busy === "save" ? "Saving…" : `Save ${people(changed.length)}`}
              </button>
            )}
          </div>
        </div>
        {banner}
        {check.ignored.length > 0 && (
          <div className="detail-banner" role="status">
            <span>Columns not used, as they cannot be changed here: {check.ignored.join(", ")}.</span>
          </div>
        )}
        {otherNames.length > 0 && (
          <div className="error-banner" role="alert">
            <span>
              Check the code: the name on the sheet is not this code&apos;s name in HRMS for {people(otherNames.length)} (marked
              below).
            </span>
          </div>
        )}
        {failed.length > 0 && (
          <section className="card sh-step">
            <h2 className="sh-step-title">{check.saved ? "Not saved" : "Will not be saved"} ({failed.length})</h2>
            <div className="table-scroll sh-scroll">
              <table className="sh-table ud-table">
                <thead>
                  <tr>
                    <th className="sh-col-id">Code</th>
                    <th>Employee</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {failed.map((r, i) => (
                    <tr key={i}>
                      <td className="sh-col-id">{r.employeeId || "—"}</td>
                      <td>{r.name || "—"}</td>
                      <td className="ud-bad">{r.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <section className="card sh-step">
          <h2 className="sh-step-title">{check.saved ? "Saved" : "Will change"} ({changed.length})</h2>
          {same > 0 && <span className="sh-hint">{people(same)} already had these values: nothing to change.</span>}
          {changed.length > 0 && (
            <div className="table-scroll sh-scroll">
              <table className="sh-table ud-table">
                <thead>
                  <tr>
                    <th className="sh-col-id">Code</th>
                    <th>Employee</th>
                    <th>Detail</th>
                    <th>Old</th>
                    <th>New</th>
                  </tr>
                </thead>
                <tbody>
                  {changed.flatMap((r) =>
                    r.changes.map((c, i) => (
                      <tr key={`${r.employeeId}|${c.path}`}>
                        <td className="sh-col-id">{i ? "" : r.employeeId}</td>
                        <td>
                          {!i && <span className="sh-name">{r.name}</span>}
                          {!i && r.nameOnSheet && <span className="ud-bad">On the sheet: {r.nameOnSheet}</span>}
                        </td>
                        <td>{labelOf(c.path)}</td>
                        <td>{shownValue(c.path, c.before) || <span className="sh-none">blank</span>}</td>
                        <td className="ud-new">{shownValue(c.path, c.after) || <span className="sh-none">blank</span>}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="sh-page">
      <div className="page-header sh-head">
        <div>
          <h1 className="page-title">Update details</h1>
          <p className="page-subtitle">
            Pick the details, fill in only those. Everything else stays as it is.
          </p>
        </div>
      </div>
      {banner}

      <section className="card sh-step">
        <h2 className="sh-step-title">
          <span className="sh-step-no">1</span> What to update
        </h2>
        <div className="ud-groups">
          {GROUPS.map((group) => (
            <div key={group.title} className="ud-group" role="group" aria-label={group.title}>
              <span className="ud-group-name">{group.title}</span>
              <div className="sh-chips">
                {group.fields.map((field) => (
                  <button
                    key={field.path}
                    type="button"
                    className={`sh-chip ${paths.includes(field.path) ? "is-on" : ""}`}
                    aria-pressed={paths.includes(field.path)}
                    onClick={() => togglePath(field.path)}
                  >
                    {nameOf(field)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card sh-step">
        <h2 className="sh-step-title">
          <span className="sh-step-no">2</span> Excel sheet
        </h2>
        <span className="sh-hint">
          {!paths.length
            ? "Pick at least one detail in step 1 to download the sheet."
            : `The sheet has: Employee code, Employee name, ${fields.map(nameOf).join(", ")}. ${
                chosen.length
                  ? "The ticked employees are already on it."
                  : "Write the employee codes and the values, then upload it."
              } A cell left blank changes nothing.`}
        </span>
        <div className="bulk-actions">
          <button
            type="button"
            className="btn"
            disabled={Boolean(busy) || !paths.length}
            onClick={() => run("download", () => downloadSheet(chosen, fields, choices))}
          >
            {chosen.length ? `Download Excel (${chosen.length} employee${chosen.length === 1 ? "" : "s"})` : "Download blank Excel"}
          </button>
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>
            {busy === "upload" ? "Checking…" : "Upload filled Excel"}
          </button>
          <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={upload} aria-label="Filled update sheet" />
        </div>
      </section>

      <section className="card sh-step sh-list">
        <h2 className="sh-step-title">
          <span className="sh-step-no">3</span> Pick employees (optional)
        </h2>
        <span className="sh-hint">
          Not needed for the Excel sheet. Tick employees to get their codes filled in on it, or to type the values below.
        </span>
        <div className="sh-filters">
          <select
            className="bi-input"
            aria-label="Department"
            value={filter.department}
            onChange={(e) => setFilter((f) => ({ ...f, department: e.target.value }))}
          >
            <option value="">All departments</option>
            {inDepartments.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <input
            className="bi-input sh-search"
            type="search"
            aria-label="Search"
            placeholder="Search name or code"
            value={filter.search}
            onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))}
          />
          <label className="ud-blank">
            <input
              type="checkbox"
              checked={filter.blank}
              disabled={!paths.length}
              onChange={(e) => setFilter((f) => ({ ...f, blank: e.target.checked }))}
            />
            Only those with it blank
          </label>
        </div>
        <div className="sh-count">
          {shown.length} employee{shown.length === 1 ? "" : "s"}
          {picked.size > 0 && (
            <>
              <strong> · {chosen.length} ticked</strong>{" "}
              <button type="button" className="bi-link" onClick={() => setPicked(new Set())}>
                Clear
              </button>
            </>
          )}
        </div>
        {!employees && !error && <Loader text="Loading employees…" />}
        {employees && (
          <div className="table-scroll sh-scroll ud-people">
            <table className="sh-table">
              <thead>
                <tr>
                  <th className="sh-col-check">
                    <input
                      type="checkbox"
                      aria-label="Tick every employee shown"
                      checked={allShownPicked}
                      onChange={toggleAll}
                      disabled={!shown.length}
                    />
                  </th>
                  <th className="sh-col-id">Code</th>
                  <th>Employee</th>
                  <th>Department</th>
                  {fields.map((field) => (
                    <th key={field.path}>{nameOf(field)} now</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={4 + fields.length} className="sh-empty">
                      No employees match these filters.
                    </td>
                  </tr>
                )}
                {shown.map((e) => {
                  const on = picked.has(e.employeeId);
                  return (
                    <tr key={e.employeeId} className={on ? "is-on" : undefined} onClick={() => toggle(e.employeeId)}>
                      <td className="sh-col-check" onClick={(ev) => ev.stopPropagation()}>
                        <input type="checkbox" aria-label={`Tick ${e.name}`} checked={on} onChange={() => toggle(e.employeeId)} />
                      </td>
                      <td className="sh-col-id">{e.employeeId}</td>
                      <td>
                        <span className="sh-name">{e.name}</span>
                      </td>
                      <td>{e.department || "—"}</td>
                      {paths.map((path) => (
                        <td key={path}>{shownValue(path, valueOf(e, path)) || <span className="sh-none">blank</span>}</td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {paths.length > 0 && chosen.length > 0 && (
        <section className="card sh-step">
          <h2 className="sh-step-title">
            <span className="sh-step-no">4</span> Type here
          </h2>
          <span className="sh-hint">For a few employees, instead of the sheet. A box left blank changes nothing.</span>
          {chosen.length > TYPE_HERE_MAX ? (
            <p className="sh-hint">{chosen.length} employees ticked: use the Excel sheet (typing here is for up to {TYPE_HERE_MAX}).</p>
          ) : (
            <>
              <div className="table-scroll sh-scroll ud-fill">
                <table className="sh-table ud-table">
                  <thead>
                    <tr>
                      <th className="sh-col-id">Code</th>
                      <th>Employee</th>
                      {fields.map((field) => (
                        <th key={field.path}>{nameOf(field)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {chosen.map((e) => (
                      <tr key={e.employeeId}>
                        <td className="sh-col-id">{e.employeeId}</td>
                        <td>
                          <span className="sh-name">{e.name}</span>
                        </td>
                        {fields.map((field) => {
                          const key = `${e.employeeId}|${field.path}`;
                          const picks = field.path.endsWith(".relation") ? null : choices[field.path];
                          const props = {
                            className: "bi-input",
                            "aria-label": `${nameOf(field)} of ${e.name}`,
                            value: typed[key] || "",
                            onChange: (ev) => setTyped((was) => ({ ...was, [key]: ev.target.value }))
                          };
                          return (
                            <td key={field.path}>
                              {picks?.length ? (
                                <select {...props}>
                                  <option value="">No change</option>
                                  {picks.map((pick) => (
                                    <option key={pick}>{pick}</option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  {...props}
                                  inputMode={field.inputMode}
                                  placeholder={DATE_COLUMNS.has(field.path) ? "DD-MM-YYYY" : "New value"}
                                />
                              )}
                              <span className="sh-sub">Now: {shownValue(field.path, valueOf(e, field.path)) || "blank"}</span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="sh-form-actions">
                <button type="button" className="btn btn-primary" disabled={Boolean(busy) || !filledCount} onClick={checkTyped}>
                  {busy === "check" ? "Checking…" : filledCount ? `Check ${filledCount} filled` : "Fill in a value first"}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
