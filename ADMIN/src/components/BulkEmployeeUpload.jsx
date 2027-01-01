import { useRef, useState } from "react";
import api from "../api/axios";
import { statutoryRule } from "@salary";
import { COUNTRIES, STATES, STATE_OF_CITY } from "../data/places";
import {
  EMPLOYMENT_TYPES,
  EXPERIENCE,
  GENDERS,
  GENDER_OF_SALUTATION,
  ID_TYPES,
  MARITAL_STATUSES,
  RELATIONS,
  SALARY_TYPES,
  TEXT_COLUMNS,
  WEEK_DAYS,
  YES_NO_PATHS,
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

// Add Employee > Bulk upload: a template workbook with one column per Add
// Employee field (dropdowns where the form has them), and an upload that saves
// each filled row through POST /api/employees, the same check the form gets.
// fields are the Add Employee form's fields; departments the Department tab's.

const SHEET = "Employees";
const TEMPLATE_ROWS = 1000;

// A sheet row's values into the record POST /api/employees takes:
// { record } or { error }.
function recordFrom(values, departments, designations) {
  const v = { ...values };
  // Department, like every column but the employee code and name, may be left
  // blank, as on the form; it is checked only when the row fills it in.
  if (v.department) {
    const department = departments.find((d) => normal(d.name) === normal(v.department));
    if (!department) return { error: `Department "${v.department}" is not in the Department tab` };
    v.department = department.name;
    const subs = (department.subDepartments || []).map((s) => s.name);
    if (subs.length && v.subDepartment) {
      if (!subs.some((s) => normal(s) === normal(v.subDepartment))) {
        return { error: `Sub department must be one of ${department.name}'s: ${subs.join(", ")}` };
      }
      v.subDepartment = listed(subs, v.subDepartment);
    } else if (!subs.length) v.subDepartment = "";
  } else if (v.subDepartment) {
    return { error: "Sub department needs a department" };
  }

  v.salutation = listedSalutation(v.salutation);
  v.gender = listed(GENDERS, v.gender) || GENDER_OF_SALUTATION[v.salutation] || "";
  v.salaryType = listed(SALARY_TYPES, v.salaryType);
  v.designation = listed(designations.map((d) => d.name), v.designation);
  v.dob = toDmy(v.dob);
  v.maritalStatus = listed(MARITAL_STATUSES, v.maritalStatus);
  v.marriageAnniversary = toDmy(v.marriageAnniversary);
  v.joiningDate = toDmy(v.joiningDate);
  v.confirmationDate = toDmy(v.confirmationDate);
  v.employmentType = listed(EMPLOYMENT_TYPES, v.employmentType);
  v.weeklyOff = listed(WEEK_DAYS, v.weeklyOff);
  v.state = listed(STATES, v.state);
  v["address.state"] = listed(STATES, v["address.state"]);
  v["address.country"] = listed(COUNTRIES, v["address.country"] || "India");
  v["otherId.type"] = listed(ID_TYPES, v["otherId.type"]);
  v["emergencyContact2.relation"] = listed(RELATIONS, v["emergencyContact2.relation"]);
  v["previousJob.experience"] = listed(EXPERIENCE, v["previousJob.experience"]);
  v["emergencyContact.relation"] = listed(RELATIONS, v["emergencyContact.relation"]);
  // A listed city settles its state, as the form's City dropdown does.
  for (const group of ["address", "permanentAddress"]) {
    const city = Object.keys(STATE_OF_CITY).find((c) => normal(c) === normal(v[`${group}.city`]));
    if (city) {
      v[`${group}.city`] = city;
      v[`${group}.state`] ||= STATE_OF_CITY[city];
    }
  }
  for (const path of YES_NO_PATHS) {
    const answer = normal(v[path]);
    v[path] = ["yes", "y", "true"].includes(answer) ? "Yes" : ["no", "n", "false"].includes(answer) ? "No" : v[path];
  }
  // Permanent address: a copy of the current one when "same as current" is Yes,
  // as the form saves it; otherwise its own columns (country India if blank).
  const addressParts = ["line", "city", "district", "state", "pin", "country"];
  if (v.permanentSameAsCurrent === "Yes") {
    for (const key of addressParts) v[`permanentAddress.${key}`] = v[`address.${key}`];
  } else {
    v["permanentAddress.state"] = listed(STATES, v["permanentAddress.state"]);
    const anyPermanent = addressParts.some((key) => v[`permanentAddress.${key}`]);
    v["permanentAddress.country"] = listed(COUNTRIES, v["permanentAddress.country"] || (anyPermanent ? "India" : ""));
  }
  // Monthly CTC follows yearly / 12 when left blank, as on the form.
  if (!v.monthlyCtc && v.yearlyCtc && Number(v.yearlyCtc) >= 0) v.monthlyCtc = String(Math.round(Number(v.yearlyCtc) / 12));
  // PF / ESIC by law, as the server applies to a new employee (statutoryRule).
  if (v.monthlyCtc !== "" && Number(v.monthlyCtc) >= 0) {
    const rule = statutoryRule({ monthlyCtc: Number(v.monthlyCtc), state: v.state, payVersion: v.payVersion });
    if (rule.pfCompulsory) v.pfApplicable = "Yes";
    if (rule.esic) v.esicApplicable = rule.esic === "yes" ? "Yes" : "No";
  }

  const record = {};
  for (const [path, value] of Object.entries(v)) {
    if (!value) continue;
    const keys = path.split(".");
    let node = record;
    for (const key of keys.slice(0, -1)) node = node[key] ??= {};
    node[keys.at(-1)] = value;
  }
  return { record };
}

// Template: the Employees sheet to fill, a hidden Lists sheet feeding its
// dropdowns, and a How to fill sheet.
async function downloadTemplate(fields, departments, designations) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(SHEET, { views: [{ state: "frozen", ySplit: 1 }] });
  const lists = workbook.addWorksheet("Lists", { state: "hidden" });
  const help = workbook.addWorksheet("How to fill");

  const choices = choicesFor(departments, designations);
  // Each list in its own column of the Lists sheet; the range a dropdown reads.
  const ranges = {};
  Object.entries(choices).forEach(([path, items], i) => {
    if (!items.length) return;
    const column = lists.getColumn(i + 1);
    items.forEach((item, row) => (lists.getCell(row + 1, i + 1).value = shownValue(path, item)));
    ranges[path] = `Lists!$${column.letter}$1:$${column.letter}$${items.length}`;
  });

  sheet.columns = fields.map((field) => ({
    header: headingOf(field),
    width: Math.max(14, headingOf(field).length + 4),
    style: TEXT_COLUMNS.has(field.path) ? { numFmt: "@" } : {}
  }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  header.alignment = { vertical: "middle", wrapText: true };
  header.height = 32;

  fields.forEach((field, i) => {
    const range = ranges[field.path];
    if (!range) return;
    const letter = sheet.getColumn(i + 1).letter;
    for (let row = 2; row <= TEMPLATE_ROWS; row++) {
      sheet.getCell(`${letter}${row}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [range],
        showErrorMessage: !field.path.endsWith(".relation"),
        errorTitle: field.label,
        error: "Pick a value from the list."
      };
    }
  });

  help.columns = [{ width: 32 }, { width: 90 }];
  [
    ["How to fill", ""],
    ["One row", "One employee per row on the Employees sheet, from row 2. Keep the headings as they are."],
    [
      "What is required",
      "Only Employee code and Employee name, as on the Add Employee form. Every other column may be left blank."
    ],
    [
      "Department / Sub department",
      "Blank, or a department from the list. Sub department only when that department has them, and never without a department."
    ],
    ["Salutation / Gender", "Pick from the list: MR., MS., MRS., MX. / MALE, FEMALE, OTHER. They must fit each other."],
    ["Date of joining / confirmation", "DD-MM-YYYY, e.g. 01-03-2026."],
    ["Employment type / Weekly off", "Pick from the list: PERMANENT, CONTRACT, TRAINEE, PROBATION / SUNDAY to SATURDAY."],
    ["UAN / ESIC no.", "12 digits / 10 digits."],
    ["PIN code", "6 digits."],
    ["Permanent address", "YES in \"same as current\" copies the current address; otherwise fill the Permanent columns."],
    ["Yearly / Monthly CTC", "Numbers only. Monthly CTC may be left blank: it becomes Yearly ÷ 12."],
    [
      "PF / ESIC applicable",
      "YES or NO, but the law decides where it can: PF is YES while PF wages stay within the PF wage limit, and ESIC follows the gross ceiling, both from Payroll Settings. What is typed here is overruled in those cases, as on the form."
    ],
    ["Aadhaar / Mobile", "12 digits / 10 digits."],
    ["PAN / IFSC", "Like ABCDE1234F / SBIN0001234."],
    [
      "Where the lists come from",
      "Departments and sub departments from the Department tab, designations from the Designation page, as they stood when this file was downloaded."
    ],
    ["Upload", "Add Employee > Bulk upload > Upload filled sheet. Rows that fail are listed with the reason; fix and upload only those again."]
  ].forEach((row, i) => {
    help.addRow(row);
    if (i === 0) help.getRow(1).font = { bold: true, size: 13 };
    else help.getCell(i + 1, 1).font = { bold: true };
  });

  download(await workbook.xlsx.writeBuffer(), "Employee_upload_template.xlsx");
}

// The filled rows of an uploaded workbook: [{ row, values }] or throws with a
// message for the page.
async function readRows(file, fields) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet(SHEET) || workbook.worksheets[0];
  if (!sheet) throw new Error("The file has no sheets.");

  // Columns found by heading, so their order does not matter.
  const columnOf = {};
  sheet.getRow(1).eachCell((cell, column) => {
    const field = fields.find((f) => [headingOf(f), f.label].some((h) => normal(h) === normal(cell.text)));
    if (field && !columnOf[field.path]) columnOf[field.path] = column;
  });
  // Only the required columns must be there; an older template without the
  // newer columns still uploads, those values left blank.
  const missing = fields.filter((field) => field.required && !columnOf[field.path]).map(headingOf);
  if (missing.length) throw new Error(`Missing columns: ${missing.join(", ")}. Use the template's headings.`);

  const rows = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const values = Object.fromEntries(
      fields.map((f) => [f.path, columnOf[f.path] ? cellText(row.getCell(columnOf[f.path]), f.path) : ""])
    );
    if (Object.values(values).some(Boolean)) rows.push({ row: number, values });
  });
  return rows;
}

export default function BulkEmployeeUpload({ fields, departments, designations = [], onNavigate }) {
  const fileInput = useRef(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [results, setResults] = useState(null); // [{ row, employeeId, name, ok, message }]

  async function template() {
    setBusy("template");
    setError("");
    try {
      await downloadTemplate(fields, departments, designations);
    } catch (err) {
      setError(`Could not make the template: ${err.message}`);
    } finally {
      setBusy("");
    }
  }

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file may be picked again after fixing it
    if (!file) return;
    setBusy("upload");
    setError("");
    setResults(null);
    try {
      const rows = await readRows(file, fields);
      if (!rows.length) throw new Error("No filled rows found under the headings.");
      const done = [];
      // One at a time, so the list fills in order and the server is not flooded.
      for (const { row, values } of rows) {
        const who = { row, employeeId: values.employeeId, name: values.name };
        const { record, error: problem } = recordFrom(values, departments, designations);
        if (problem) {
          done.push({ ...who, ok: false, message: problem });
        } else {
          try {
            await api.post("/employees", record);
            done.push({ ...who, ok: true, message: "Saved" });
          } catch (err) {
            done.push({ ...who, ok: false, message: err.response?.data?.message || err.message });
          }
        }
        setResults([...done]);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const saved = results?.filter((r) => r.ok).length ?? 0;
  const failed = (results?.length ?? 0) - saved;

  return (
    <section className="card ae-card bulk-upload">
      <header className="ae-card-head">
        <span className="ae-card-num" aria-hidden="true">
          ⇪
        </span>
        <div>
          <h2 className="ae-card-title">Bulk upload from Excel</h2>
          <p className="ae-card-note">
            Download the template, fill one employee per row, then upload it. Each row is checked like this form.
          </p>
        </div>
      </header>

      <div className="bulk-actions">
        <button type="button" className="btn" onClick={template} disabled={Boolean(busy)}>
          {busy === "template" && <span className="spinner" aria-hidden="true" />}
          Download template
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => fileInput.current?.click()}
          disabled={Boolean(busy)}
        >
          {busy === "upload" && <span className="spinner" aria-hidden="true" />}
          {busy === "upload" ? "Uploading…" : "Upload filled sheet"}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx"
          hidden
          onChange={upload}
          aria-label="Filled employee sheet"
        />
        <button type="button" className="btn" onClick={() => onNavigate("updateDetails")} disabled={Boolean(busy)}>
          Update existing employees
        </button>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}

      {results && (
        <>
          <div className="bulk-summary" role="status">
            <span>
              {saved} saved{failed ? `, ${failed} not saved` : ""}
              {busy === "upload" ? " so far…" : "."}
            </span>
            {saved > 0 && !busy && (
              <button type="button" className="btn" onClick={() => onNavigate("employees")}>
                View in Employees
              </button>
            )}
          </div>
          <div className="table-scroll bulk-results">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Employee code</th>
                  <th>Name</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.row} className={r.ok ? "is-ok" : "is-failed"}>
                    <td>{r.row}</td>
                    <td>{r.employeeId}</td>
                    <td>{r.name}</td>
                    <td>{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
