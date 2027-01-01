import { payVersionIds } from "@salary";
import { COUNTRIES, STATES } from "../data/places";

// The employee Excel sheets' headings, picks and cell reading, shared by Add
// Employee > Bulk upload (components/BulkEmployeeUpload.jsx) and Employees >
// Update details (pages/UpdateDetails.jsx).

export const ID_TYPES = ["Voter ID", "Driving licence", "Ration card", "Passport"];
export const RELATIONS = ["Father", "Mother", "Spouse", "Brother", "Sister", "Son", "Daughter", "Friend"];
export const EMPLOYMENT_TYPES = ["Permanent", "Contract", "Trainee", "Probation"];
export const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MARITAL_STATUSES = ["Single", "Married", "Widowed", "Divorced"];
export const YES_NO = ["Yes", "No"];
export const EXPERIENCE = ["Fresher", "Experienced"];
// The form's own picks for these; the server takes nothing else.
export const GENDERS = ["Male", "Female", "Other"];
export const SALUTATIONS = ["Mr.", "Ms.", "Mrs.", "Mx."];
export const GENDER_OF_SALUTATION = { "Mr.": "Male", "Ms.": "Female", "Mrs.": "Female", "Mx.": "Other" };
export const SALARY_TYPES = ["Salary", "Wages"];
export const YES_NO_PATHS = [
  "pfApplicable",
  "esicApplicable",
  "permanentSameAsCurrent",
  "qualification.tenth",
  "qualification.twelfth",
  "qualification.graduate",
  "qualification.postGraduate",
  "previousJob.uanAvailable"
];

// Columns holding a DD-MM-YYYY date.
export const DATE_COLUMNS = new Set(["dob", "marriageAnniversary", "joiningDate", "confirmationDate"]);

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
export const headingOf = (field) => HEADINGS[field.path] || field.label;
export const normal = (text) => String(text ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// Columns typed as text, so Excel keeps leading zeros and long numbers whole.
export const TEXT_COLUMNS = new Set([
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
export function cellText(cell, path) {
  let value = cell.value;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    if ("result" in value) value = value.result;
    else if (value.text?.richText) value = value.text.richText.map((part) => part.text).join(""); // a formatted link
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
export function toDmy(text) {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  return m ? `${pad(m[1])}-${pad(m[2])}-${m[3]}` : text;
}

// The listed spelling of text, matched ignoring case; text itself when unlisted.
export const listed = (choices, text) => choices.find((choice) => normal(choice) === normal(text)) ?? text;

// Salutations are saved with their dot ("Mr."), so "mr" and "Mr" are that pick.
export const listedSalutation = (text) => {
  const bare = (s) => normal(s).replace(/\./g, "");
  return SALUTATIONS.find((s) => bare(s) === bare(text)) ?? text;
};

export function download(buffer, name) {
  const url = URL.createObjectURL(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Picked values are shown in capitals (MALE, MARRIED, SUNDAY) on the pages and
// in the Excel sheets. Only the look: they are saved in the form's own spelling
// ("Male"), which the pay rules, the forms and the employee app go by, and a
// sheet is read ignoring case. The form's dropdowns do it in theme.css.
const CAPS_PATHS = new Set([
  "salutation",
  "gender",
  "maritalStatus",
  "department",
  "subDepartment",
  "designation",
  "state",
  "salaryType",
  "employmentType",
  "weeklyOff",
  ...YES_NO_PATHS,
  "previousJob.experience",
  "otherId.type",
  "emergencyContact.relation",
  "emergencyContact2.relation",
  ...["address", "permanentAddress"].flatMap((a) => ["city", "district", "state", "country"].map((key) => `${a}.${key}`))
]);
const caps = (value) => (typeof value === "string" ? value.toUpperCase() : value);
export const shownValue = (path, value) => (CAPS_PATHS.has(path) ? caps(value) : value);

// The same for the employee page and the downloads, which go by their labels.
const CAPS_LABELS = new Set([
  "Salutation",
  "Gender",
  "Marital status",
  "Status",
  "Status today",
  "Role",
  "Employee role",
  "Department",
  "Sub department",
  "Designation",
  "State",
  "Salary type",
  "Employment type",
  "Weekly off",
  "PF applicable",
  "ESIC applicable",
  "Relation",
  "Second contact relation",
  "Emergency contact relation",
  "Fresher / experienced",
  "Previous UAN available",
  "City",
  "District",
  "Address state",
  "Country",
  "Permanent city",
  "Permanent district",
  "Permanent state",
  "Permanent country"
]);
export const shownByLabel = (label, value) => (CAPS_LABELS.has(label) ? caps(value) : value);

// The picks behind each dropdown column, by path.
export const choicesFor = (departments, designations) => ({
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
});
