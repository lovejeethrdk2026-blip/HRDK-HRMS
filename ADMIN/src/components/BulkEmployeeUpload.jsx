import { useRef, useState } from "react";
import api from "../api/axios";
import { payVersionIds, statutoryRule } from "@salary";
import { COUNTRIES, STATES, STATE_OF_CITY } from "../data/places";

// Add Employee > Bulk upload: a template workbook with one column per Add
// Employee field (dropdowns where the form has them), and an upload that saves
// each filled row through POST /api/employees, the same check the form gets.
// fields are the Add Employee form's fields; departments the Department tab's.

const SHEET = "Employees";
const ID_TYPES = ["Voter ID", "Driving licence", "Ration card", "Passport"];
const RELATIONS = ["Father", "Mother", "Spouse", "Brother", "Sister", "Son", "Daughter", "Friend"];
const EMPLOYMENT_TYPES = ["Permanent", "Contract", "Trainee", "Probation"];
const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MARITAL_STATUSES = ["Single", "Married", "Widowed", "Divorced"];
const YES_NO = ["Yes", "No"];
const EXPERIENCE = ["Fresher", "Experienced"];
// The form's own picks for these; the server takes nothing else.
const GENDERS = ["Male", "Female", "Other"];
const SALUTATIONS = ["Mr.", "Ms.", "Mrs.", "Mx."];
const GENDER_OF_SALUTATION = { "Mr.": "Male", "Ms.": "Female", "Mrs.": "Female", "Mx.": "Other" };
const SALARY_TYPES = ["Salary", "Wages"];
const YES_NO_PATHS = [
  "pfApplicable",
  "esicApplicable",
  "permanentSameAsCurrent",
  "qualification.tenth",
  "qualification.twelfth",
  "qualification.graduate",
  "qualification.postGraduate",
  "previousJob.uanAvailable"
];
const TEMPLATE_ROWS = 1000;

// Columns holding a DD-MM-YYYY date.
const DATE_COLUMNS = new Set(["dob", "marriageAnniversary", "joiningDate", "confirmationDate"]);


// Column headings where the form's own label would be unclear or repeated.
const HEADINGS = {
  dob: "Date of birth (DD-MM-YYYY)",
  marriageAnniversary: "Marriage anniversary (DD-MM-YYYY)",
  joiningDate: "Date of joining (DD-MM-YYYY)",
  confirmationDate: "Probation end / confirmation date (DD-MM-YYYY)",
  "emergencyContact.relation": "Emergency contact relation",
  // The sheet keeps these headings, so templates downloaded earlier still upload.
  "qualification.tenthName": "10th board / school",
  "qualification.twelfthName": "12th board / stream",
  "qualification.graduate": "Graduate",
  "qualification.graduateName": "Graduate degree name",
  "qualification.postGraduate": "Post graduate",
  "qualification.postGraduateName": "Post graduate degree name",
  "address.line": "Address",
  "address.city": "City",
  "address.district": "District",
  "address.state": "Address state",
  "address.pin": "PIN code",
  "address.country": "Country",
  permanentSameAsCurrent: "Permanent address same as current (Yes/No)",
  "permanentAddress.line": "Permanent address",
  "permanentAddress.city": "Permanent city",
  "permanentAddress.district": "Permanent district",
  "permanentAddress.state": "Permanent state",
  "permanentAddress.pin": "Permanent PIN code",
  "permanentAddress.country": "Permanent country"
};
const headingOf = (field) => HEADINGS[field.path] || field.label;
const normal = (text) => String(text ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// Columns typed as text, so Excel keeps leading zeros and long numbers whole.
const TEXT_COLUMNS = new Set([
  "alternateMobile",
  "emergencyContact2.phone",
  "pfNo",
  "previousJob.uanNo",
  "previousJob.pfNo",
  "previousJob.esicNo",
  "employeeId",
  "initialsNo",
  "dob",
  "marriageAnniversary",
  "joiningDate",
  "confirmationDate",
  "uanNo",
  "esicNo",
  "address.pin",
  "permanentAddress.pin",
  "aadhaarNo",
  "voterId",
  "drivingLicence",
  "rationCard",
  "otherId.number",
  "mobile",
  "emergencyContact.phone",
  "bank.accountNo"
]);

const pad = (n) => String(n).padStart(2, "0");

// A cell's value as the form would hold it: dates as DD-MM-YYYY.
function cellText(cell, path) {
  let value = cell.value;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    if ("result" in value) value = value.result;
    else if (value.richText) value = value.richText.map((part) => part.text).join("");
    else if ("text" in value) value = value.text;
  }
  if (value == null) return "";
  if (value instanceof Date) {
    return `${pad(value.getUTCDate())}-${pad(value.getUTCMonth() + 1)}-${value.getUTCFullYear()}`;
  }
  // A date pasted into the text-formatted column arrives as Excel's day count.
  if (typeof value === "number" && DATE_COLUMNS.has(path) && value > 1) {
    return cellText({ value: new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000) }, path);
  }
  return String(value).trim();
}

// "1/3/2026", "01.03.2026" -> "01-03-2026"; anything else as it is.
function toDmy(text) {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  return m ? `${pad(m[1])}-${pad(m[2])}-${m[3]}` : text;
}

// The listed spelling of text, matched ignoring case; text itself when unlisted.
const listed = (choices, text) => choices.find((choice) => normal(choice) === normal(text)) ?? text;

// Salutations are saved with their dot ("Mr."), so "mr" and "Mr" are that pick.
const listedSalutation = (text) => {
  const bare = (s) => normal(s).replace(/\./g, "");
  return SALUTATIONS.find((s) => bare(s) === bare(text)) ?? text;
};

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

function download(buffer, name) {
  const url = URL.createObjectURL(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Template: the Employees sheet to fill, a hidden Lists sheet feeding its
// dropdowns, and a How to fill sheet.
async function downloadTemplate(fields, departments, designations) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(SHEET, { views: [{ state: "frozen", ySplit: 1 }] });
  const lists = workbook.addWorksheet("Lists", { state: "hidden" });
  const help = workbook.addWorksheet("How to fill");

  const choices = {
    salutation: SALUTATIONS,
    gender: GENDERS,
    designation: designations.map((d) => d.name),
    payVersion: [...payVersionIds()].reverse(),
    salaryType: SALARY_TYPES,
    department: departments.map((d) => d.name),
    subDepartment: [...new Set(departments.flatMap((d) => (d.subDepartments || []).map((s) => s.name)))],
    state: STATES,
    "address.state": STATES,
    "address.country": COUNTRIES,
    ...Object.fromEntries(YES_NO_PATHS.map((path) => [path, YES_NO])),
    "previousJob.experience": EXPERIENCE,
    maritalStatus: MARITAL_STATUSES,
    employmentType: EMPLOYMENT_TYPES,
    weeklyOff: WEEK_DAYS,
    "permanentAddress.state": STATES,
    "permanentAddress.country": COUNTRIES,
    "otherId.type": ID_TYPES,
    "emergencyContact.relation": RELATIONS,
    "emergencyContact2.relation": RELATIONS
  };
  // Each list in its own column of the Lists sheet; the range a dropdown reads.
  const ranges = {};
  Object.entries(choices).forEach(([path, items], i) => {
    if (!items.length) return;
    const column = lists.getColumn(i + 1);
    items.forEach((item, row) => (lists.getCell(row + 1, i + 1).value = item));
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
    ["Salutation / Gender", "Pick from the list: Mr., Ms., Mrs., Mx. / Male, Female, Other. They must fit each other."],
    ["Date of joining / confirmation", "DD-MM-YYYY, e.g. 01-03-2026."],
    ["Employment type / Weekly off", "Pick from the list: Permanent, Contract, Trainee, Probation / Sunday to Saturday."],
    ["UAN / ESIC no.", "12 digits / 10 digits."],
    ["PIN code", "6 digits."],
    ["Permanent address", "Yes in \"same as current\" copies the current address; otherwise fill the Permanent columns."],
    ["Yearly / Monthly CTC", "Numbers only. Monthly CTC may be left blank: it becomes Yearly ÷ 12."],
    [
      "PF / ESIC applicable",
      "Yes or No, but the law decides where it can: PF is Yes while PF wages stay within the PF wage limit, and ESIC follows the gross ceiling, both from Payroll Settings. What is typed here is overruled in those cases, as on the form."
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
