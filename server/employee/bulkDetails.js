import EmployeeProfile from "./models/EmployeeProfile.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { departmentHistoryOf, payHistoryOf, sortableDate, stateHistoryOf } from "../utils/salaryFormulas.js";
import { buildRecord, getPath, inScope, isDate } from "./employee.controller.js";
import { findDuplicates } from "./duplicates.js";
import { ID_PATHS, idNumber, isIdPath } from "./idProofs.js";

// Employees > Update details: some details of many employees at once (the
// mobile numbers of 200, the email of 6), typed on the page or from its Excel
// sheet. Only the paths a row sends are changed; everything else of the
// employee, the salary split included, stays as saved.

// What may be changed here. Not the name and code (they say who the row is),
// nor CTC, PF / ESIC, pay version, department and state: those are kept as
// dated histories and have their own pages.
const PATHS = new Set([
  "initialsNo",
  "salutation",
  "gender",
  "dob",
  "joiningDate",
  "maritalStatus",
  "marriageAnniversary",
  "designation",
  "reportingManager",
  "salaryType",
  "employmentType",
  "confirmationDate",
  "workLocation",
  "weeklyOff",
  "uanNo",
  "pfNo",
  "esicNo",
  "otherBenefits",
  "remarks",
  "aadhaarNo",
  "pan",
  "voterId",
  "drivingLicence",
  "rationCard",
  "mobile",
  "alternateMobile",
  "email",
  ...["emergencyContact", "emergencyContact2"].flatMap((c) =>
    ["name", "phone", "relation", "address"].map((key) => `${c}.${key}`)
  ),
  ...["tenth", "tenthName", "twelfth", "twelfthName", "graduate", "graduateName", "postGraduate", "postGraduateName"].map(
    (key) => `qualification.${key}`
  ),
  ...["experience", "uanAvailable", "uanNo", "pfNo", "esicNo"].map((key) => `previousJob.${key}`),
  ...["address", "permanentAddress"].flatMap((a) =>
    ["line", "city", "district", "state", "pin", "country"].map((key) => `${a}.${key}`)
  ),
  "bank.bankName",
  "bank.accountNo",
  "bank.ifscCode"
]);

// Details checked together, so one of them is checked against the saved other.
const PAIRS = [
  ["salutation", "gender"],
  ["maritalStatus", "marriageAnniversary"],
  ["previousJob.uanAvailable", "previousJob.uanNo"]
];
const UNIQUE = { aadhaarNo: "Aadhaar number", pan: "PAN", "bank.accountNo": "bank account number" };
const DATES = {
  dob: "Date of birth",
  marriageAnniversary: "Marriage anniversary",
  joiningDate: "Date of joining",
  confirmationDate: "Confirmation date"
};
const MAX_ROWS = 1000;

const savedValue = (employee, path) =>
  String((isIdPath(path) ? idNumber(employee, path) : getPath(employee, path)) ?? "").trim();

// "YYYY-MM-DD" today in India, whatever the server's own time zone.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

function put(object, path, value) {
  const keys = path.split(".");
  let node = object;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
}

// One row's filled values against the saved employee:
// { changes: [{ path, before, after }], record } or { error }.
export function changesFor(employee, values) {
  const typed = {};
  for (const [path, raw] of Object.entries(values)) {
    const value = String(raw ?? "").trim();
    if (!value) continue; // a blank never clears what is saved
    if (!PATHS.has(path)) return { error: `"${path}" cannot be changed here` };
    typed[path] = value;
  }
  if (!Object.keys(typed).length) return { changes: [], record: {} };

  // These answers empty the detail that hangs on them, as on the form.
  const cleared = [];
  if (typed.maritalStatus === "Single" && !typed.marriageAnniversary) cleared.push("marriageAnniversary");
  if (typed["previousJob.uanAvailable"] === "No" && !typed["previousJob.uanNo"]) cleared.push("previousJob.uanNo");

  const body = { employeeId: employee.employeeId, name: employee.name };
  for (const pair of PAIRS) {
    if (!pair.some((path) => typed[path])) continue;
    for (const path of pair) if (!cleared.includes(path)) put(body, path, savedValue(employee, path));
  }
  for (const [path, value] of Object.entries(typed)) put(body, path, value);
  const { record, error } = buildRecord(body);
  if (error) return { error };

  for (const [path, label] of Object.entries(DATES)) {
    if (!typed[path]) continue;
    if (!isDate(typed[path])) return { error: `${label} ${typed[path]} is not a real date (DD-MM-YYYY)` };
    if (["dob", "marriageAnniversary"].includes(path) && sortableDate(typed[path]) > today()) {
      return { error: `${label} cannot be in the future` };
    }
  }

  const after = new Map(Object.keys(typed).map((path) => [path, getPath(record, path)]));
  for (const path of cleared) after.set(path, "");
  // The permanent address is a copy of the local one while "same as" is Yes:
  // it follows the local one, and typing one of its own ends the copy.
  if (employee.permanentSameAsCurrent === "Yes") {
    const paths = [...after.keys()];
    if (paths.some((path) => path.startsWith("permanentAddress."))) after.set("permanentSameAsCurrent", "No");
    else {
      for (const path of paths.filter((p) => p.startsWith("address."))) {
        after.set(path.replace("address.", "permanentAddress."), after.get(path));
      }
    }
  }

  const changes = [...after]
    .map(([path, value]) => ({ path, before: savedValue(employee, path), after: value }))
    .filter((change) => change.before !== change.after);
  return { changes, record };
}

// Puts the changes on a loaded employee (not saved here). Joining date,
// designation and reporting manager also stand in the histories, and are
// corrected there as Edit does. -> "" or the problem.
function applyChanges(employee, changes) {
  const saved = employee.toObject();
  const after = Object.fromEntries(changes.map((change) => [change.path, change.after]));

  if (after.joiningDate) {
    const histories = {
      stateHistory: [stateHistoryOf(saved), "transfer"],
      departmentHistory: [departmentHistoryOf(saved), "department transfer"],
      payHistory: [payHistoryOf(saved), "salary revision"]
    };
    for (const [key, [entries, what]] of Object.entries(histories)) {
      if (entries.length > 1 && sortableDate(after.joiningDate) >= sortableDate(entries[1].from)) {
        return `Date of joining must be before the first ${what}`;
      }
      employee.set(key, entries.map((entry, i) => (i ? { ...entry } : { ...entry, from: after.joiningDate })));
    }
  }
  if (after.designation || after.reportingManager) {
    const spells = departmentHistoryOf(employee.toObject()).map((spell) => ({ ...spell }));
    if (after.designation) spells.at(-1).designation = after.designation;
    if (after.reportingManager) spells.at(-1).reportingManager = after.reportingManager;
    employee.set("departmentHistory", spells);
  }
  // An older record's number under "Other ID" gives way to the one typed now.
  const oldPath = ID_PATHS[saved.otherId?.type];
  if (oldPath && after[oldPath]) employee.set("otherId", { type: "", number: "" });

  for (const change of changes) employee.set(change.path, change.after);
  return "";
}

// POST /api/employees/bulk-details
// Body { rows: [{ employeeId, values: { "mobile": "98...", ... } }], dryRun }.
// dryRun: check and say what would change, save nothing. Each employee is
// saved on its own; one failing does not stop the rest.
// -> { dryRun, results: [{ employeeId, name, ok, message, changes }] }, in the
// rows' order.
export const updateDetails = asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const dryRun = Boolean(req.body?.dryRun);
  if (!rows.length) return res.status(400).json({ message: "No employees to update" });
  if (rows.length > MAX_ROWS) return res.status(400).json({ message: `At most ${MAX_ROWS} employees at once` });

  const codeOf = (row) => String(row?.employeeId ?? "").trim();
  const found = await inScope(req, await EmployeeProfile.find({ employeeId: { $in: rows.map(codeOf) } }));
  const byId = new Map(found.map((employee) => [employee.employeeId, employee]));

  const seen = new Set();
  const numbers = new Map(); // "pan ABCDE1234F" -> the code given it in this upload
  const checked = rows.map((row) => {
    const employeeId = codeOf(row);
    const employee = byId.get(employeeId);
    const result = { employeeId, name: employee?.name || "", ok: false, message: "", changes: [] };
    if (!employeeId) result.message = "Employee code is missing";
    else if (!employee) result.message = "No employee with this code";
    else if (seen.has(employeeId)) result.message = "This employee code is in the list twice";
    seen.add(employeeId);
    if (result.message) return { result };

    const values = row.values && typeof row.values === "object" ? row.values : {};
    const { changes, record, error } = changesFor(employee.toObject(), values);
    if (error) {
      result.message = error;
      return { result };
    }
    result.changes = changes;
    for (const { path, after } of changes) {
      if (!UNIQUE[path]) continue;
      const other = numbers.get(`${path} ${after}`);
      if (other) result.message = `Same ${UNIQUE[path]} as ${other} in this list`;
      else numbers.set(`${path} ${after}`, employeeId);
    }
    result.message ||= applyChanges(employee, changes);
    return { result, employee, record };
  });

  // Aadhaar, PAN and bank account another employee already has.
  await Promise.all(
    checked.map(async ({ result, employee, record }) => {
      if (result.message || !result.changes.some((change) => UNIQUE[change.path])) return;
      const duplicates = await findDuplicates(record, { employeeId: employee.employeeId });
      const changed = duplicates.filter((d) => result.changes.some((change) => change.path === d.field));
      result.message = changed.map((d) => `${d.message} (${d.employeeId} ${d.name})`).join(" ");
    })
  );

  for (const { result, employee } of checked) {
    if (result.message) continue;
    if (!dryRun && result.changes.length) {
      try {
        await employee.save();
      } catch (error) {
        result.message = error.message;
        continue;
      }
    }
    result.ok = true;
  }
  res.json({ dryRun, results: checked.map(({ result }) => result) });
});
