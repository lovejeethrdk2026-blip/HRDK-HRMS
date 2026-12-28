import EmployeeProfile from "./models/EmployeeProfile.js";
import Department from "../department/models/Department.js";
import {
  bulkBatchOf,
  departmentHistoryOf,
  FAMILY_RELATIONS,
  ageOn,
  familyEsicCovered,
  openExitOf,
  latestPayVersion,
  payHistoryOf,
  payVersionIds,
  salaryStructure,
  sortableDate,
  stateHistoryOf,
  statutoryRule
} from "../utils/salaryFormulas.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { registerScope, profileInScope } from "../dailyRegister/registerScope.js";
import { moveOtherId } from "./idProofs.js";
import { duplicateAnswer, findDuplicates } from "./duplicates.js";
import { renameInDrive } from "./employeeDocuments.js";
import { clearShiftCache } from "../dailyRegister/employeeShifts.js";
import { fnfBlocksUndo } from "../fnf/fnf.controller.js";

// Only the employee code and name are required (the record is keyed by the
// code): path -> label for the "... is required" message. Every other field
// may be left blank; filled ones still get their format checked.
const REQUIRED = {
  employeeId: "Employee code",
  name: "Employee name"
};

// Text fields the Add Employee form sends, by path into the record.
const TEXT_PATHS = [
  "initialsNo",
  "gender",
  "salutation",
  "dob",
  "maritalStatus",
  "marriageAnniversary",
  "department",
  "subDepartment", // optional: a department may have no sub departments
  "designation",
  "employeeRole",
  "reportingManager",
  "joiningDate",
  "salaryType",
  "employmentType",
  "confirmationDate",
  "workLocation",
  "weeklyOff",
  "uanNo",
  "pfNo",
  "esicNo",
  "state",
  "otherBenefits",
  "remarks",
  "aadhaarNo",
  "pan",
  "voterId",
  "drivingLicence",
  "rationCard",
  "otherId.type",
  "otherId.number",
  "mobile",
  "alternateMobile",
  "email",
  "emergencyContact.name",
  "emergencyContact.phone",
  "emergencyContact.relation",
  "emergencyContact.address",
  "emergencyContact2.name",
  "emergencyContact2.phone",
  "emergencyContact2.relation",
  "emergencyContact2.address",
  "qualification.tenth",
  "qualification.tenthName",
  "qualification.twelfth",
  "qualification.twelfthName",
  "qualification.graduate",
  "qualification.graduateName",
  "qualification.postGraduate",
  "qualification.postGraduateName",
  "previousJob.experience",
  "previousJob.uanAvailable",
  "previousJob.uanNo",
  "previousJob.pfNo",
  "previousJob.esicNo",
  "address.line",
  "address.city",
  "address.district",
  "address.state",
  "address.pin",
  "address.country",
  "permanentSameAsCurrent",
  "permanentAddress.line",
  "permanentAddress.city",
  "permanentAddress.district",
  "permanentAddress.state",
  "permanentAddress.pin",
  "permanentAddress.country",
  "bank.bankName",
  "bank.accountNo",
  "bank.ifscCode",
  "shift.in",
  "shift.out"
];

// Shape checks, by path: [pattern, message].
const FORMATS = {
  initialsNo: [/^\d{1,10}$/, "Initials No. must be digits only"],
  gender: [/^(Male|Female|Other)$/, "Gender must be Male, Female or Other"],
  salutation: [/^(Mr|Ms|Mrs|Mx)\.$/, "Salutation must be Mr., Ms., Mrs. or Mx."],
  dob: [/^\d{2}-\d{2}-\d{4}$/, "Date of birth must be DD-MM-YYYY"],
  maritalStatus: [/^(Single|Married|Widowed|Divorced)$/, "Marital status must be Single, Married, Widowed or Divorced"],
  marriageAnniversary: [/^\d{2}-\d{2}-\d{4}$/, "Marriage anniversary must be DD-MM-YYYY"],
  joiningDate: [/^\d{2}-\d{2}-\d{4}$/, "Date of joining must be DD-MM-YYYY"],
  aadhaarNo: [/^\d{12}$/, "Aadhaar number must be 12 digits"],
  pan: [/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN must look like ABCDE1234F"],
  employeeRole: [/^(Employee|Manager|Admin)$/, "Role must be Employee, Manager or Admin"],
  salaryType: [/^(Salary|Wages)$/, "Salary type must be Salary or Wages"],
  employmentType: [/^(Permanent|Contract|Trainee|Probation)$/, "Employment type must be Permanent, Contract, Trainee or Probation"],
  confirmationDate: [/^\d{2}-\d{2}-\d{4}$/, "Confirmation date must be DD-MM-YYYY"],
  weeklyOff: [/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)$/, "Weekly off must be a day of the week"],
  uanNo: [/^\d{12}$/, "UAN must be 12 digits"],
  esicNo: [/^\d{10}$/, "ESIC number must be 10 digits"],
  "otherId.type": [/^(Voter ID|Driving licence|Ration card|Passport)$/, "Unknown ID proof type"],
  mobile: [/^\d{10}$/, "Mobile number must be 10 digits"],
  alternateMobile: [/^\d{10}$/, "Alternate contact number must be 10 digits"],
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Email ID must look like name@example.com"],
  "emergencyContact2.phone": [/^\d{10}$/, "Second emergency contact number must be 10 digits"],
  "qualification.tenth": [/^(Yes|No)$/, "10th pass must be Yes or No"],
  "qualification.twelfth": [/^(Yes|No)$/, "12th pass must be Yes or No"],
  "qualification.graduate": [/^(Yes|No)$/, "Graduate must be Yes or No"],
  "qualification.postGraduate": [/^(Yes|No)$/, "Post graduate must be Yes or No"],
  "previousJob.experience": [/^(Fresher|Experienced)$/, "Pick Fresher or Experienced"],
  "previousJob.uanAvailable": [/^(Yes|No)$/, "Previous UAN available must be Yes or No"],
  "previousJob.uanNo": [/^\d{12}$/, "Previous UAN must be 12 digits"],
  "previousJob.esicNo": [/^\d{10}$/, "Previous ESIC number must be 10 digits"],
  "emergencyContact.phone": [/^\d{10}$/, "Emergency contact number must be 10 digits"],
  "address.pin": [/^\d{6}$/, "PIN code must be 6 digits"],
  "permanentAddress.pin": [/^\d{6}$/, "Permanent address PIN code must be 6 digits"],
  permanentSameAsCurrent: [/^(Yes|No)$/, "Same as current address must be Yes or No"],
  "bank.accountNo": [/^\d{6,18}$/, "Bank account number must be 6 to 18 digits"],
  "bank.ifscCode": [/^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC must look like SBIN0001234"],
  "shift.in": [/^([01]\d|2[0-3]):[0-5]\d$/, "Shift in must be a time like 09:30"],
  "shift.out": [/^([01]\d|2[0-3]):[0-5]\d$/, "Shift out must be a time like 18:30"]
};

// Stored upper-case, so "abcde1234f" and "ABCDE1234F" are the same PAN.
const UPPERCASE_PATHS = new Set(["pan", "voterId", "drivingLicence", "rationCard", "bank.ifscCode"]);

function getPath(object, path) {
  return path.split(".").reduce((node, key) => (node == null ? undefined : node[key]), object);
}

function setPath(object, path, value) {
  const keys = path.split(".");
  let node = object;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
}

// Checks the Add Employee form's record and turns it into what gets stored,
// salary split included: { record } or { error } (the message for a 400).
// defaultVersion: the pay version when the form sends none (new employee:
// the latest; edit: the one they are on). previous: the saved employee when
// editing, null for a new one (PF / ESIC rule below).
function buildRecord(body, defaultVersion = "", previous = null) {
  const missing = Object.keys(REQUIRED).find((path) => !String(getPath(body, path) ?? "").trim());
  if (missing) return { error: `${REQUIRED[missing]} is required` };
  const employeeId = String(body.employeeId ?? "").trim();
  const name = String(body.name ?? "").trim();

  if (!/^[A-Za-z0-9_-]{1,32}$/.test(employeeId)) {
    return { error: "Employee code may only use letters, digits, - and _ (up to 32)" };
  }

  const record = { employeeId, name };

  for (const path of TEXT_PATHS) {
    let value = String(getPath(body, path) ?? "").trim();
    if (!value) continue;
    if (UPPERCASE_PATHS.has(path)) value = value.toUpperCase();
    const format = FORMATS[path];
    if (format && !format[0].test(value)) return { error: format[1] };
    setPath(record, path, value);
  }

  moveOtherId(record, previous);

  // Salutation must fit the gender (the Add Employee form keeps them in step).
  const GENDER_OF_SALUTATION = { "Mr.": "Male", "Ms.": "Female", "Mrs.": "Female", "Mx.": "Other" };
  if (record.salutation && record.gender && GENDER_OF_SALUTATION[record.salutation] !== record.gender) {
    return { error: `Salutation ${record.salutation} does not fit gender ${record.gender}` };
  }

  if (record.maritalStatus === "Single" && record.marriageAnniversary) {
    return { error: "Marriage anniversary must be blank when marital status is Single" };
  }
  // Blank fields are left out of the record, so an edit to Single clears a saved date here.
  if (record.maritalStatus === "Single") record.marriageAnniversary = "";
  if (record.previousJob?.uanAvailable === "No") {
    if (record.previousJob.uanNo) return { error: "Previous UAN must be blank when previous UAN available is No" };
    record.previousJob.uanNo = "";
  }

  for (const path of ["yearlyCtc", "monthlyCtc"]) {
    const raw = String(body[path] ?? "").trim();
    if (!raw) continue;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0) {
      const label = path === "yearlyCtc" ? "Yearly" : "Monthly";
      return { error: `${label} CTC must be a number` };
    }
    record[path] = amount;
  }

  for (const path of ["pfApplicable", "esicApplicable"]) {
    const raw = String(body[path] ?? "").trim();
    if (!raw) continue;
    if (!["Yes", "No"].includes(raw)) {
      const label = path === "pfApplicable" ? "PF" : "ESIC";
      return { error: `${label} applicable must be Yes or No` };
    }
    record[path] = raw === "Yes";
  }

  // PF and ESIC by law (statutoryRule, Payroll Settings limits); the Add
  // Employee form locks the same fields. A new employee: PF when basic is
  // within the PF wage limit, ESIC yes / no by the gross ceiling. An existing
  // one (previous): PF already on stays on while within the limit, and ESIC
  // turns on when gross is within the ceiling; otherwise HR's choice stands.
  if (record.monthlyCtc != null) {
    const rule = statutoryRule({
      monthlyCtc: record.monthlyCtc,
      state: record.state,
      payVersion: String(body.payVersion ?? "").trim() || defaultVersion
    });
    if (!previous) {
      if (rule.pfCompulsory) record.pfApplicable = true;
      if (rule.esic) record.esicApplicable = rule.esic === "yes";
    } else {
      if (rule.pfCompulsory && previous.pfApplicable) record.pfApplicable = true;
      if (rule.esic === "yes") record.esicApplicable = true;
    }
  }

  // Family members and PF nominees: only when the form sends the list (bulk
  // upload does not, so a re-upload leaves the saved ones alone).
  if (Array.isArray(body.family)) {
    const { family, error } = buildFamily(body.family, record.esicApplicable);
    if (error) return { error };
    record.family = family;
  }
  if (Array.isArray(body.pfNominees)) {
    const { nominees, error } = buildNominees(body.pfNominees);
    if (error) return { error };
    record.pfNominees = nominees;
  }

  // Pay version (Pay Formulas): the split below is worked out with it.
  const payVersion = String(body.payVersion ?? "").trim();
  if (payVersion && !payVersionIds().includes(payVersion)) return { error: `Pay version ${payVersion} does not exist` };
  record.payVersion = payVersion || defaultVersion;

  record.salary = salaryStructure(record);
  return { record };
}

// The Family step's rows -> stored members with ESIC cover worked out:
// { family } or { error }.
function buildFamily(rows, esicApplicable) {
  if (rows.length > 20) return { error: "Too many family members" };
  const family = [];
  for (const row of rows) {
    const relation = String(row?.relation ?? "").trim();
    const name = String(row?.name ?? "").trim();
    const dob = String(row?.dob ?? "").trim();
    if (!name) continue;
    if (!FAMILY_RELATIONS.includes(relation)) return { error: `Unknown family relation "${relation}"` };
    const aadhaar = String(row?.aadhaar ?? "").trim();
    const mobile = String(row?.mobile ?? "").trim();
    if (aadhaar && !/^\d{12}$/.test(aadhaar)) return { error: `Aadhaar number of ${name} must be 12 digits` };
    if (mobile && !/^\d{10}$/.test(mobile)) return { error: `Phone number of ${name} must be 10 digits` };
    if (dob && !isDate(dob)) return { error: `Date of birth of ${name} must be DD-MM-YYYY` };
    if (relation !== "Child" && family.some((m) => m.relation === relation)) {
      return { error: `Only one ${relation.toLowerCase()} can be listed` };
    }
    const residing = String(row?.residing ?? "").trim();
    if (residing && !["Yes", "No"].includes(residing)) return { error: `Lives with employee of ${name} must be Yes or No` };
    const address = residing === "Yes" ? "" : String(row?.address ?? "").trim();
    const member = { relation, name, dob, aadhaar, mobile, residing, address };
    if (relation === "Child") member.childNo = Math.max(0, Math.trunc(Number(row.childNo)) || 0);
    member.esicCovered = familyEsicCovered(member, Boolean(esicApplicable));
    family.push(member);
  }
  return { family };
}

const NOMINEE_RELATIONS = ["Father", "Mother", "Wife", "Husband", "Son", "Daughter", "Brother", "Sister", "Other"];
const GENDERS = ["Male", "Female", "Other"];

// The PF nominee step's rows -> stored nominees: { nominees } or { error }.
// Shares must add up to 100%; a minor needs a guardian.
function buildNominees(rows) {
  if (rows.length > 20) return { error: "Too many PF nominees" };
  const str = (value) => String(value ?? "").trim();
  const nominees = [];
  for (const row of rows) {
    const name = str(row?.name);
    if (!name) continue;
    const nominee = {
      relation: str(row.relation),
      name,
      dob: str(row.dob),
      gender: str(row.gender),
      pfShare: Number(str(row.pfShare)),
      aadhaar: str(row.aadhaar),
      mobile: str(row.mobile),
      sameAddress: row.sameAddress !== false,
      address: str(row.address),
      bank: {
        bankName: str(row.bank?.bankName),
        accountNo: str(row.bank?.accountNo),
        ifscCode: str(row.bank?.ifscCode).toUpperCase()
      },
      guardian: { name: str(row.guardian?.name), relation: str(row.guardian?.relation) }
    };
    const fail = (message) => ({ error: `PF nominee ${name}: ${message}` });
    if (!NOMINEE_RELATIONS.includes(nominee.relation)) return fail("pick a relation");
    if (nominee.gender && !GENDERS.includes(nominee.gender)) return fail("gender must be Male, Female or Other");
    if (nominee.dob && !isDate(nominee.dob)) return fail("date of birth must be DD-MM-YYYY");
    if (!Number.isFinite(nominee.pfShare) || nominee.pfShare <= 0 || nominee.pfShare > 100) {
      return fail("PF share must be above 0 and up to 100");
    }
    const checks = [
      [nominee.aadhaar, /^\d{12}$/, "Aadhaar number must be 12 digits"],
      [nominee.mobile, /^\d{10}$/, "mobile number must be 10 digits"],
      [nominee.bank.accountNo, /^\d{6,18}$/, "bank account number must be 6 to 18 digits"],
      [nominee.bank.ifscCode, /^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC must look like SBIN0001234"]
    ];
    for (const [value, pattern, message] of checks) {
      if (value && !pattern.test(value)) return fail(message);
    }
    const age = ageOn(nominee.dob);
    if (age != null && age < 18 && !nominee.guardian.name) return fail("is a minor, add a guardian name");
    nominees.push(nominee);
  }
  const total = Math.round(nominees.reduce((sum, n) => sum + n.pfShare, 0) * 100) / 100;
  if (nominees.length && total !== 100) return { error: `PF nominee shares must add up to 100% (now ${total}%)` };
  return { nominees };
}

const bodyOf = (req) => (req.body && typeof req.body === "object" ? req.body : {});

// POST /api/employees  Body: the Add Employee form's record.
async function createEmployee(req, res) {
  const { record, error } = buildRecord(bodyOf(req), latestPayVersion());
  if (error) return res.status(400).json({ message: error });
  const { employeeId } = record;

  if (await EmployeeProfile.exists({ employeeId })) {
    return res.status(409).json({ message: `Employee ${employeeId} already exists` });
  }

  const duplicates = await findDuplicates(record);
  if (duplicates.length) return res.status(409).json(duplicateAnswer(duplicates));

  record.stateHistory = [{ state: record.state, from: record.joiningDate }];
  record.departmentHistory = departmentHistoryOf({ ...record, departmentHistory: [] });
  record.payHistory = payHistoryOf({ ...record, payHistory: [] });

  try {
    const created = await EmployeeProfile.create(record);
    res.status(201).json(created.toObject());
  } catch (error) {
    // Two saves of the same code at once: the unique index catches the second.
    if (error.code === 11000) {
      return res.status(409).json({ message: `Employee ${employeeId} already exists` });
    }
    throw error;
  }
}

// PUT /api/employees/:employeeId  Body: the whole edited record, as the Add
// Employee form sends it. The employee code itself stays as it was.
async function updateEmployee(req, res) {
  const employeeId = req.params.employeeId;
  const employee = await EmployeeProfile.findOne({ employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${employeeId} not found` });
  const { record, error } = buildRecord({ ...bodyOf(req), employeeId }, employee.payVersion || "", employee.toObject());
  if (error) return res.status(400).json({ message: error });
  const duplicates = await findDuplicates(record, employee.toObject());
  if (duplicates.length) return res.status(409).json(duplicateAnswer(duplicates));

  // The form's State corrects the current stay (a move is a Transfer), and
  // its joining date starts the first.
  const history = stateHistoryOf(employee.toObject()).map((stay) => ({ ...stay }));
  history.at(-1).state = record.state;
  history[0].from = record.joiningDate;
  if (history.length > 1 && sortableDate(record.joiningDate) >= sortableDate(history[1].from)) {
    return res.status(400).json({ message: "Date of joining must be before the first transfer" });
  }
  record.stateHistory = history;

  // Same for the department: the form corrects the current spell (a move is a
  // department transfer).
  const spells = departmentHistoryOf(employee.toObject()).map((spell) => ({ ...spell }));
  Object.assign(spells.at(-1), {
    department: record.department,
    subDepartment: record.subDepartment || "",
    designation: record.designation,
    reportingManager: record.reportingManager
  });
  spells[0].from = record.joiningDate;
  if (spells.length > 1 && sortableDate(record.joiningDate) >= sortableDate(spells[1].from)) {
    return res.status(400).json({ message: "Date of joining must be before the first department transfer" });
  }
  record.departmentHistory = spells;

  // And for the pay: the form's CTC corrects the current pay (a raise is a
  // Salary revision).
  const pays = payHistoryOf(employee.toObject()).map((pay) => ({ ...pay }));
  Object.assign(pays.at(-1), {
    monthlyCtc: record.monthlyCtc,
    pfApplicable: record.pfApplicable,
    esicApplicable: record.esicApplicable,
    payVersion: record.payVersion
  });
  pays[0].from = record.joiningDate;
  if (pays.length > 1 && sortableDate(record.joiningDate) >= sortableDate(pays[1].from)) {
    return res.status(400).json({ message: "Date of joining must be before the first salary revision" });
  }
  record.payHistory = pays;

  const oldName = employee.name;
  employee.set(record);
  await employee.save();
  res.json(employee.toObject());
  // New name: rename the Google Drive folder and files to match (background).
  if (employee.name !== oldName) renameInDrive(employee);
}

// A real "DD-MM-YYYY" date: no 31-02-2026.
function isDate(date) {
  if (!/^\d{2}-\d{2}-\d{4}$/.test(date)) return false;
  const [day, month, year] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

// "DD-MM-YYYY" of the day before.
function dayBefore(date) {
  const [day, month, year] = date.split("-").map(Number);
  const before = new Date(Date.UTC(year, month - 1, day - 1));
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(before.getUTCDate())}-${pad(before.getUTCMonth() + 1)}-${before.getUTCFullYear()}`;
}

// The message a change gets for an employee who has left: they rejoin (or the
// exit is undone) first. "" while they work here.
function leftMessage(employee) {
  const exit = openExitOf(employee);
  return exit ? `${employee.name} left on ${exit.lastWorkingDay}; rejoin them first` : "";
}

// A new monthly CTC from a form: { ctc } (null when left blank) or { error }.
function parseCtc(text) {
  if (!text) return { ctc: null };
  const ctc = Number(text);
  if (!Number.isFinite(ctc) || ctc <= 0) return { error: "New monthly CTC must be a number above 0" };
  return { ctc };
}

// Puts an employee on a new monthly CTC from effectiveDate: closes the current
// pay the day before, opens the new one (kind "revision" or "department") and
// sets CTC, yearly CTC (12 times), PF / ESIC and the split. Returns an error
// message, or "" once done (the caller saves). batch: the Bulk increment save
// it belongs to (undoSalaryRevision can take a whole batch back).
function startPay(employee, { ctc, effectiveDate, kind, remark, payVersion, batch = "" }) {
  const pays = payHistoryOf(employee.toObject()).map((pay) => ({ ...pay }));
  const current = pays.at(-1);
  if (ctc === current.monthlyCtc) return `${employee.name} is already on ${ctc} a month`;
  if (sortableDate(effectiveDate) <= sortableDate(current.from)) {
    const since = pays.length > 1 ? "their last pay change" : "joining";
    return `Effective date must be after ${since} (${current.from})`;
  }

  // PF stays as it was; ESIC turns on when the new gross is within the ESIC
  // ceiling (statutoryRule, as on Add Employee), else stays as it was.
  const version = payVersion || current.payVersion || employee.payVersion || "";
  const rule = statutoryRule({ monthlyCtc: ctc, state: employee.state, payVersion: version });
  const pay = {
    monthlyCtc: ctc,
    pfApplicable: Boolean(current.pfApplicable),
    esicApplicable: rule.esic === "yes" || Boolean(current.esicApplicable),
    // A revision may move the employee to another pay version; else the same one.
    payVersion: version
  };
  current.to = dayBefore(effectiveDate);
  pays.push({ ...pay, kind, from: effectiveDate, to: "", remark, batch, yearlyCtcBefore: employee.yearlyCtc ?? null });

  employee.payHistory = pays;
  employee.set({ ...pay, yearlyCtc: ctc * 12 });
  employee.salary = salaryStructure({ ...employee.toObject(), ...pay });
  return "";
}

// Takes back the employee's newest pay change when it is a Salary revision
// (one by one or from Bulk increment): it leaves the pay history, and the pay
// before it is the current one again -- open-ended, with its CTC, PF / ESIC,
// pay version and split. Yearly CTC goes back to what it was before the
// revision (12 times the old monthly CTC for revisions saved before that was
// kept). Not for a department transfer with a new CTC (undo the move with
// another transfer), nor for someone who has left. Returns an error message,
// or "" once done (the caller saves).
function undoPay(employee) {
  const left = leftMessage(employee);
  if (left) return left;
  const pays = payHistoryOf(employee.toObject()).map((pay) => ({ ...pay }));
  const last = pays.at(-1);
  if (pays.length < 2 || last.kind !== "revision") {
    return last.kind === "department"
      ? `${employee.name}'s last pay change came with a department transfer; it is not undone here`
      : `${employee.name} has no salary revision to undo`;
  }
  pays.pop();
  const back = pays.at(-1);
  back.to = "";
  const pay = {
    monthlyCtc: back.monthlyCtc,
    pfApplicable: back.pfApplicable,
    esicApplicable: back.esicApplicable,
    payVersion: back.payVersion || ""
  };
  employee.payHistory = pays;
  employee.set({ ...pay, yearlyCtc: last.yearlyCtcBefore ?? (back.monthlyCtc == null ? null : back.monthlyCtc * 12) });
  employee.salary = salaryStructure({ ...employee.toObject(), ...pay });
  return "";
}

// Employees this signed-in user may change: all, or only their Daily
// Register departments' (same rule as the bulk saves).
async function inScope(req, employees) {
  const scope = await registerScope(req);
  if (!scope) return employees;
  const scopeIds = new Set(scope.ids);
  return employees.filter((employee) => profileInScope(scope, scopeIds, employee));
}

// POST /api/employees/:employeeId/undo-salary-revision  (Salary revisions on
// an Employees card) Undoes the newest Salary revision; answers the record.
async function undoSalaryRevision(req, res) {
  const found = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  const [employee] = found ? await inScope(req, [found]) : [];
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });
  const problem = undoPay(employee);
  if (problem) return res.status(400).json({ message: problem });
  await employee.save();
  res.json(employee.toObject());
}

// POST /api/employees/bulk-salary-revision/undo  Body { batch } (a key from
// bulkBatchOf, utils/salaryFormulas.js). Undoes that Bulk increment for every
// employee whose newest pay change is still that increment; an employee with
// a later pay change on top keeps it (row says why). Each one is saved on its
// own. -> { results: [{ employeeId, name, oldCtc, newCtc, ok, message }] },
// oldCtc the increment's CTC, newCtc the one they are back on.
async function bulkUndoSalaryRevision(req, res) {
  const batch = String(bodyOf(req).batch ?? "").trim();
  if (!batch) return res.status(400).json({ message: "Which bulk increment? (batch is missing)" });
  const candidates = await EmployeeProfile.find({ "payHistory.kind": "revision" });
  const employees = (await inScope(req, candidates)).filter((employee) =>
    payHistoryOf(employee.toObject()).some((pay) => bulkBatchOf(pay) === batch)
  );
  if (!employees.length) return res.status(404).json({ message: "No employee has this bulk increment" });

  const results = [];
  for (const employee of employees.sort((a, b) => a.name.localeCompare(b.name))) {
    const pays = payHistoryOf(employee.toObject());
    const row = { employeeId: employee.employeeId, name: employee.name, oldCtc: pays.at(-1).monthlyCtc, newCtc: null, ok: false, message: "" };
    results.push(row);
    if (bulkBatchOf(pays.at(-1)) !== batch) {
      row.message = `A later pay change (from ${pays.at(-1).from}) came after it; undo that first`;
      continue;
    }
    const problem = undoPay(employee);
    if (problem) {
      row.message = problem;
      continue;
    }
    try {
      await employee.save();
    } catch (error) {
      row.message = error.message;
      continue;
    }
    row.newCtc = employee.monthlyCtc;
    row.ok = true;
  }
  res.json({ results });
}

// POST /api/employees/:employeeId/salary-revision  Body { monthlyCtc,
// effectiveDate ("DD-MM-YYYY"), remark }. A raise (or cut) with no transfer.
async function reviseSalary(req, res) {
  const body = bodyOf(req);
  const [ctcText, effectiveDate, remark, payVersion] = ["monthlyCtc", "effectiveDate", "remark", "payVersion"].map((key) =>
    String(body[key] ?? "").trim()
  );
  if (payVersion && !payVersionIds().includes(payVersion)) return res.status(400).json({ message: `Pay version ${payVersion} does not exist` });
  const { ctc, error } = parseCtc(ctcText);
  if (error) return res.status(400).json({ message: error });
  if (ctc == null) return res.status(400).json({ message: "New monthly CTC is required" });
  if (!isDate(effectiveDate)) {
    return res.status(400).json({ message: "Effective date must be a date like 01-08-2026" });
  }

  const employee = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });
  if (leftMessage(employee)) return res.status(400).json({ message: leftMessage(employee) });

  const problem = startPay(employee, { ctc, effectiveDate, kind: "revision", remark, payVersion });
  if (problem) return res.status(400).json({ message: problem });
  await employee.save();
  res.json(employee.toObject());
}

// POST /api/employees/bulk-salary-revision  (Employees > Bulk increment)
// Body { employeeIds: [...], mode: "percent" | "amount", value, roundTo (1, 10
// or 100), effectiveDate ("DD-MM-YYYY"), remark, dryRun }.
// Each employee's monthly CTC goes up by value % (or by value rupees; a
// negative value is a cut), rounded up to roundTo. dryRun: work it out and
// check, save nothing. Each employee is saved on its own; one failing does not
// stop the rest. -> { results: [{ employeeId, name, oldCtc, newCtc, ok, message }] }
async function bulkReviseSalary(req, res) {
  const body = bodyOf(req);
  const ids = [...new Set((Array.isArray(body.employeeIds) ? body.employeeIds : []).map((id) => String(id).trim()))].filter(
    Boolean
  );
  const mode = body.mode === "amount" ? "amount" : "percent";
  const value = Number(body.value);
  const roundTo = [1, 10, 100].includes(Number(body.roundTo)) ? Number(body.roundTo) : 1;
  const effectiveDate = String(body.effectiveDate ?? "").trim();
  const remark = String(body.remark ?? "").trim();
  const dryRun = Boolean(body.dryRun);

  if (!ids.length) return res.status(400).json({ message: "Pick at least one employee" });
  if (ids.length > 1000) return res.status(400).json({ message: "At most 1000 employees at once" });
  if (!Number.isFinite(value) || value === 0) return res.status(400).json({ message: "Increase must be a number, not 0" });
  if (mode === "percent" && (value <= -100 || value > 500)) {
    return res.status(400).json({ message: "Percent must be above -100 and at most 500" });
  }
  if (!isDate(effectiveDate)) return res.status(400).json({ message: "Effective date must be a date like 01-08-2026" });

  let employees = await EmployeeProfile.find({ employeeId: { $in: ids } });
  // A user limited to some Daily Register departments may change only those.
  const scope = await registerScope(req);
  if (scope) {
    const scopeIds = new Set(scope.ids);
    employees = employees.filter((employee) => profileInScope(scope, scopeIds, employee));
  }
  const byId = new Map(employees.map((employee) => [employee.employeeId, employee]));
  // One id for this save, kept on each revision: Undo takes the batch back.
  const batch = `bulk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const results = [];
  for (const employeeId of ids) {
    const employee = byId.get(employeeId);
    if (!employee) {
      results.push({ employeeId, name: "", oldCtc: null, newCtc: null, ok: false, message: "Not found" });
      continue;
    }
    const oldCtc = payHistoryOf(employee.toObject()).at(-1).monthlyCtc;
    const row = { employeeId, name: employee.name, oldCtc, newCtc: null, ok: false, message: "" };
    results.push(row);
    if (leftMessage(employee)) {
      row.message = leftMessage(employee);
      continue;
    }
    if (!oldCtc) {
      row.message = "Has no monthly CTC yet";
      continue;
    }
    const raw = mode === "percent" ? oldCtc * (1 + value / 100) : oldCtc + value;
    // toFixed(6) first: 24000 × 1.1 is 26400.000000000004 in floating point,
    // which would round UP to 26401.
    const newCtc = Math.ceil(Number((raw / roundTo).toFixed(6))) * roundTo;
    row.newCtc = newCtc;
    if (newCtc <= 0) {
      row.message = "New CTC would be 0 or less";
      continue;
    }
    const label = mode === "percent" ? `${value}%` : `${value > 0 ? "+" : ""}${value}`;
    const problem = startPay(employee, {
      ctc: newCtc,
      effectiveDate,
      kind: "revision",
      remark: remark ? `Bulk ${label} - ${remark}` : `Bulk ${label}`,
      batch
    });
    if (problem) {
      row.message = problem;
      continue;
    }
    if (!dryRun) {
      try {
        await employee.save();
      } catch (error) {
        row.message = error.message;
        continue;
      }
    }
    row.ok = true;
  }
  res.json({ dryRun, batch: dryRun ? "" : batch, results });
}

// POST /api/employees/:employeeId/transfer  Body { state, city, effectiveDate
// ("DD-MM-YYYY"), remark }. Ends the current stay the day before, starts the
// new one, and works the salary split out again for the new state.
async function transferEmployee(req, res) {
  const body = bodyOf(req);
  const [state, city, effectiveDate, remark] = ["state", "city", "effectiveDate", "remark"].map((key) =>
    String(body[key] ?? "").trim()
  );
  if (!state) return res.status(400).json({ message: "New state is required" });
  if (!isDate(effectiveDate)) {
    return res.status(400).json({ message: "Effective date must be a date like 01-08-2026" });
  }

  const employee = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });

  const problem = moveState(employee, { state, city, effectiveDate, remark });
  if (problem) return res.status(400).json({ message: problem });
  await employee.save();
  res.json(employee.toObject());
}

// Moves one employee (a loaded document, not saved here) to another state from
// effectiveDate: ends the current stay the day before, starts the new one, and
// works the salary split out again for the new state. -> "" or the problem.
function moveState(employee, { state, city, effectiveDate, remark }) {
  if (leftMessage(employee)) return leftMessage(employee);

  const history = stateHistoryOf(employee.toObject()).map((stay) => ({ ...stay }));
  const current = history.at(-1);
  if (state.toLowerCase() === String(current.state).trim().toLowerCase()) {
    return `${employee.name} already works in ${current.state}`;
  }
  if (sortableDate(effectiveDate) <= sortableDate(current.from)) {
    const since = history.length > 1 ? "their last transfer" : "joining";
    return `Effective date must be after ${since} (${current.from})`;
  }

  current.to = dayBefore(effectiveDate);
  history.push({ state, city, from: effectiveDate, to: "", remark });

  employee.stateHistory = history;
  employee.state = state;
  employee.salary = salaryStructure({ ...employee.toObject(), state });
  return "";
}

// POST /api/employees/bulk-state-transfer  (Employees > State change)
// Body { employeeIds: [...], state, city, effectiveDate ("DD-MM-YYYY"),
// remark, dryRun }. Moves every ticked employee to one state (and city) from
// one date; PT and the minimum wage follow the new state from then. Each is
// saved on its own; one failing does not stop the rest. dryRun: check only.
// -> { results: [{ employeeId, name, from, ok, message }] }
async function bulkTransferState(req, res) {
  const body = bodyOf(req);
  const ids = [...new Set((Array.isArray(body.employeeIds) ? body.employeeIds : []).map((id) => String(id).trim()))].filter(
    Boolean
  );
  const [state, city, effectiveDate, remark] = ["state", "city", "effectiveDate", "remark"].map((key) =>
    String(body[key] ?? "").trim()
  );
  const dryRun = Boolean(body.dryRun);

  if (!ids.length) return res.status(400).json({ message: "Pick at least one employee" });
  if (ids.length > 1000) return res.status(400).json({ message: "At most 1000 employees at once" });
  if (!state) return res.status(400).json({ message: "New state is required" });
  if (!isDate(effectiveDate)) return res.status(400).json({ message: "Effective date must be a date like 01-08-2026" });

  let employees = await EmployeeProfile.find({ employeeId: { $in: ids } });
  // A user limited to some Daily Register departments may move only those.
  const scope = await registerScope(req);
  if (scope) {
    const scopeIds = new Set(scope.ids);
    employees = employees.filter((employee) => profileInScope(scope, scopeIds, employee));
  }
  const byId = new Map(employees.map((employee) => [employee.employeeId, employee]));

  const results = [];
  for (const employeeId of ids) {
    const employee = byId.get(employeeId);
    if (!employee) {
      results.push({ employeeId, name: "", from: "", ok: false, message: "Not found" });
      continue;
    }
    const row = { employeeId, name: employee.name, from: employee.state || "", ok: false, message: "" };
    results.push(row);
    const problem = moveState(employee, {
      state,
      city,
      effectiveDate,
      remark: remark ? `Bulk move - ${remark}` : "Bulk move"
    });
    if (problem) {
      row.message = problem;
      continue;
    }
    if (!dryRun) {
      try {
        await employee.save();
      } catch (error) {
        row.message = error.message;
        continue;
      }
    }
    row.ok = true;
  }
  res.json({ dryRun, results });
}

// POST /api/employees/bulk-shift  (Employees > Shift)
// Body { employeeIds: [...], in: "HH:mm", out: "HH:mm" }: gives every ticked
// employee that shift. in and out both "" clears it. Out earlier than In is a
// night shift (Daily Register groups those punches across midnight).
// -> { results: [{ employeeId, name, from, ok, message }] }
async function bulkAssignShift(req, res) {
  const body = bodyOf(req);
  const ids = [...new Set((Array.isArray(body.employeeIds) ? body.employeeIds : []).map((id) => String(id).trim()))].filter(
    Boolean
  );
  const start = String(body.in ?? "").trim();
  const end = String(body.out ?? "").trim();
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  if (!ids.length) return res.status(400).json({ message: "Pick at least one employee" });
  if (ids.length > 1000) return res.status(400).json({ message: "At most 1000 employees at once" });
  const clearing = !start && !end;
  if (!clearing) {
    if (!TIME.test(start)) return res.status(400).json({ message: "Shift in must be a time like 09:30" });
    if (!TIME.test(end)) return res.status(400).json({ message: "Shift out must be a time like 18:30" });
    if (start === end) return res.status(400).json({ message: "Shift in and out cannot be the same time" });
  }

  let employees = await EmployeeProfile.find({ employeeId: { $in: ids } }, { employeeId: 1, name: 1, shift: 1, department: 1, subDepartment: 1, initialsNo: 1 }).lean();
  // A user limited to some Daily Register departments may change only those.
  const scope = await registerScope(req);
  if (scope) {
    const scopeIds = new Set(scope.ids);
    employees = employees.filter((employee) => profileInScope(scope, scopeIds, employee));
  }
  const byId = new Map(employees.map((employee) => [employee.employeeId, employee]));

  const results = ids.map((employeeId) => {
    const employee = byId.get(employeeId);
    if (!employee) return { employeeId, name: "", from: "", ok: false, message: "Not found" };
    const was = employee.shift?.in && employee.shift?.out ? `${employee.shift.in}-${employee.shift.out}` : "";
    return { employeeId, name: employee.name, from: was, ok: true, message: "" };
  });
  const okIds = results.filter((row) => row.ok).map((row) => row.employeeId);
  if (okIds.length) {
    await EmployeeProfile.updateMany({ employeeId: { $in: okIds } }, { $set: { shift: { in: start, out: end } } });
    clearShiftCache(); // the Daily Register sees the new shifts at once
  }
  res.json({ results });
}

// POST /api/employees/:employeeId/department-transfer  Body { department,
// subDepartment, designation, reportingManager, monthlyCtc, effectiveDate
// ("DD-MM-YYYY"), remark }. Ends the current department spell the day before
// and starts the new one; designation, reporting manager and monthly CTC stay
// as they were when left blank. A new CTC sets the yearly one to 12 times it
// and works the salary split out again.
async function transferDepartment(req, res) {
  const body = bodyOf(req);
  const [department, subDepartment, designation, reportingManager, ctcText, effectiveDate, remark] = [
    "department",
    "subDepartment",
    "designation",
    "reportingManager",
    "monthlyCtc",
    "effectiveDate",
    "remark"
  ].map((key) => String(body[key] ?? "").trim());
  if (!department) return res.status(400).json({ message: "New department is required" });
  if (!isDate(effectiveDate)) {
    return res.status(400).json({ message: "Effective date must be a date like 01-08-2026" });
  }
  const { ctc: newCtc, error } = parseCtc(ctcText);
  if (error) return res.status(400).json({ message: error });

  // Only the Department tab's departments and their own sub departments.
  const listProblem = await departmentProblem(department, subDepartment);
  if (listProblem) return res.status(400).json({ message: listProblem });

  const employee = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });

  const problem = moveDepartment(employee, {
    department,
    subDepartment,
    designation,
    reportingManager,
    newCtc,
    effectiveDate,
    remark
  });
  if (problem) return res.status(400).json({ message: problem });
  await employee.save();
  res.json(employee.toObject());
}

// Checks the Department tab's list: "" when department / subDepartment are
// fine, else the message. Shared by the single and the bulk move.
async function departmentProblem(department, subDepartment) {
  const listed = await Department.findOne({ name: department }).lean();
  if (!listed) return `Department "${department}" is not in the Department tab`;
  const subs = listed.subDepartments || [];
  if (subs.length && !subs.includes(subDepartment)) return `Pick a sub department of ${department}`;
  if (!subs.length && subDepartment) return `${department} has no sub departments`;
  return "";
}

// Moves one employee (a loaded document, not saved here) to a department from
// effectiveDate: closes the current spell the day before, opens the new one;
// designation and reporting manager stay as they were when blank, and a new
// CTC (one that differs) starts a new pay the same day. -> "" or the problem.
function moveDepartment(employee, { department, subDepartment, designation, reportingManager, newCtc, effectiveDate, remark }) {
  if (leftMessage(employee)) return leftMessage(employee);

  const spells = departmentHistoryOf(employee.toObject()).map((spell) => ({ ...spell }));
  const current = spells.at(-1);
  if (department === current.department && subDepartment === (current.subDepartment || "")) {
    const where = [department, subDepartment].filter(Boolean).join(" · ");
    return `${employee.name} already works in ${where}`;
  }
  if (sortableDate(effectiveDate) <= sortableDate(current.from)) {
    const since = spells.length > 1 ? "their last department transfer" : "joining";
    return `Effective date must be after ${since} (${current.from})`;
  }

  // A new CTC (one that differs) starts a new pay on the same date.
  if (newCtc != null && newCtc !== employee.monthlyCtc) {
    const problem = startPay(employee, { ctc: newCtc, effectiveDate, kind: "department", remark });
    if (problem) return problem;
  }

  // The spell being closed keeps its reporting manager (older spells were
  // saved without one).
  current.reportingManager ||= employee.reportingManager;
  const next = {
    department,
    subDepartment,
    designation: designation || employee.designation,
    reportingManager: reportingManager || employee.reportingManager
  };
  current.to = dayBefore(effectiveDate);
  spells.push({ ...next, from: effectiveDate, to: "", remark });

  employee.departmentHistory = spells;
  employee.set(next);
  return "";
}

// POST /api/employees/bulk-department-transfer  (Employees > Department change)
// Body { employeeIds: [...], department, subDepartment, designation,
// reportingManager, effectiveDate ("DD-MM-YYYY"), remark, dryRun }.
// Moves every ticked employee to one department / sub department from one
// date; designation and reporting manager change only when given. Each is
// saved on its own; one failing does not stop the rest. dryRun: check only.
// -> { results: [{ employeeId, name, from, ok, message }] }
async function bulkTransferDepartment(req, res) {
  const body = bodyOf(req);
  const ids = [...new Set((Array.isArray(body.employeeIds) ? body.employeeIds : []).map((id) => String(id).trim()))].filter(
    Boolean
  );
  const [department, subDepartment, designation, reportingManager, effectiveDate, remark] = [
    "department",
    "subDepartment",
    "designation",
    "reportingManager",
    "effectiveDate",
    "remark"
  ].map((key) => String(body[key] ?? "").trim());
  const dryRun = Boolean(body.dryRun);

  if (!ids.length) return res.status(400).json({ message: "Pick at least one employee" });
  if (ids.length > 1000) return res.status(400).json({ message: "At most 1000 employees at once" });
  if (!department) return res.status(400).json({ message: "New department is required" });
  if (!isDate(effectiveDate)) return res.status(400).json({ message: "Effective date must be a date like 01-08-2026" });
  const listProblem = await departmentProblem(department, subDepartment);
  if (listProblem) return res.status(400).json({ message: listProblem });

  let employees = await EmployeeProfile.find({ employeeId: { $in: ids } });
  // A user limited to some Daily Register departments may move only those.
  const scope = await registerScope(req);
  if (scope) {
    const scopeIds = new Set(scope.ids);
    employees = employees.filter((employee) => profileInScope(scope, scopeIds, employee));
  }
  const byId = new Map(employees.map((employee) => [employee.employeeId, employee]));

  const results = [];
  for (const employeeId of ids) {
    const employee = byId.get(employeeId);
    if (!employee) {
      results.push({ employeeId, name: "", from: "", ok: false, message: "Not found" });
      continue;
    }
    const row = {
      employeeId,
      name: employee.name,
      from: [employee.department, employee.subDepartment].filter(Boolean).join(" · "),
      ok: false,
      message: ""
    };
    results.push(row);
    const problem = moveDepartment(employee, {
      department,
      subDepartment,
      designation,
      reportingManager,
      newCtc: null,
      effectiveDate,
      remark: remark ? `Bulk move - ${remark}` : "Bulk move"
    });
    if (problem) {
      row.message = problem;
      continue;
    }
    if (!dryRun) {
      try {
        await employee.save();
      } catch (error) {
        row.message = error.message;
        continue;
      }
    }
    row.ok = true;
  }
  res.json({ dryRun, results });
}

const EXIT_TYPES = ["Resigned", "Terminated", "Retired", "Absconding", "Death", "Contract end"];
const NOTICE = ["Yes", "No", "Waived"];

// The state, department and pay histories of an employee, copied:
// [[field, history, label], ...], label naming the history in messages.
function historiesOf(employee) {
  const record = employee.toObject();
  return [
    ["stateHistory", stateHistoryOf(record), "their last transfer"],
    ["departmentHistory", departmentHistoryOf(record), "their last department transfer"],
    ["payHistory", payHistoryOf(record), "their last pay change"]
  ].map(([field, history, label]) => [field, history.map((entry) => ({ ...entry })), label]);
}

// POST /api/employees/:employeeId/exit  Body { exitType, resignationDate,
// lastWorkingDay ("DD-MM-YYYY"), reason, noticeServed, rehireEligible ("Yes" /
// "No"), remark }. Closes the state, department and pay histories on the last
// working day and records the exit; the record itself is kept.
async function exitEmployee(req, res) {
  const body = bodyOf(req);
  const [exitType, resignationDate, lastWorkingDay, reason, noticeServed, rehire, remark] = [
    "exitType",
    "resignationDate",
    "lastWorkingDay",
    "reason",
    "noticeServed",
    "rehireEligible",
    "remark"
  ].map((key) => String(body[key] ?? "").trim());
  if (!EXIT_TYPES.includes(exitType)) return res.status(400).json({ message: "Pick the exit type" });
  if (!isDate(lastWorkingDay)) {
    return res.status(400).json({ message: "Last working day must be a date like 31-10-2026" });
  }
  if (resignationDate && !isDate(resignationDate)) {
    return res.status(400).json({ message: "Resignation date must be a date like 01-10-2026" });
  }
  if (resignationDate && sortableDate(resignationDate) > sortableDate(lastWorkingDay)) {
    return res.status(400).json({ message: "Resignation date must be on or before the last working day" });
  }
  if (!reason) return res.status(400).json({ message: "Reason is required" });
  if (!NOTICE.includes(noticeServed)) return res.status(400).json({ message: "Pick whether notice was served" });
  if (!["Yes", "No"].includes(rehire)) return res.status(400).json({ message: "Pick whether they may be rehired" });

  const employee = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });
  const open = openExitOf(employee);
  if (open) return res.status(400).json({ message: `${employee.name} already left on ${open.lastWorkingDay}` });

  const histories = historiesOf(employee);
  for (const [, history, label] of histories) {
    const current = history.at(-1);
    if (sortableDate(lastWorkingDay) < sortableDate(current.from)) {
      const since = history.length > 1 ? label : "joining";
      return res.status(400).json({ message: `Last working day must be on or after ${since} (${current.from})` });
    }
    current.to = lastWorkingDay;
  }
  for (const [field, history] of histories) employee[field] = history;
  employee.exits = [
    ...employee.toObject().exits,
    {
      exitType,
      resignationDate,
      lastWorkingDay,
      reason,
      noticeServed,
      rehireEligible: rehire === "Yes",
      remark,
      rejoinDate: "",
      rejoinRemark: ""
    }
  ];
  await employee.save();
  res.json(employee.toObject());
}

// POST /api/employees/:employeeId/rejoin  Body { rejoinDate ("DD-MM-YYYY"),
// remark }. Opens the state, department and pay histories again from the
// rejoin date, on what they had when they left (a Transfer or Salary revision
// afterwards changes it). Same employee code, earlier history kept.
async function rejoinEmployee(req, res) {
  const body = bodyOf(req);
  const rejoinDate = String(body.rejoinDate ?? "").trim();
  const remark = String(body.remark ?? "").trim();
  if (!isDate(rejoinDate)) return res.status(400).json({ message: "Rejoin date must be a date like 01-12-2026" });

  const employee = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });
  const exits = employee.toObject().exits;
  const open = exits.at(-1);
  if (!open || open.rejoinDate) return res.status(400).json({ message: `${employee.name} has not left` });
  if (sortableDate(rejoinDate) <= sortableDate(open.lastWorkingDay)) {
    return res.status(400).json({ message: `Rejoin date must be after the last working day (${open.lastWorkingDay})` });
  }

  for (const [field, history] of historiesOf(employee)) {
    history.push({ ...history.at(-1), kind: "rejoin", from: rejoinDate, to: "", remark: remark || "Rejoined" });
    employee[field] = history;
  }
  Object.assign(open, { rejoinDate, rejoinRemark: remark });
  employee.exits = exits;
  await employee.save();
  res.json(employee.toObject());
}

// POST /api/employees/:employeeId/undo-exit  An exit entered by mistake:
// removed, and the histories it closed are open again.
async function undoExit(req, res) {
  const employee = await EmployeeProfile.findOne({ employeeId: req.params.employeeId });
  if (!employee) return res.status(404).json({ message: `Employee ${req.params.employeeId} not found` });
  const open = openExitOf(employee);
  if (!open) return res.status(400).json({ message: `${employee.name} has not left` });
  // An approved or paid F&F for this exit stops it; a draft goes with it.
  const blocked = await fnfBlocksUndo(employee.employeeId, open.lastWorkingDay);
  if (blocked) return res.status(400).json({ message: blocked });

  for (const [field, history] of historiesOf(employee)) {
    if (history.at(-1).to === open.lastWorkingDay) history.at(-1).to = "";
    employee[field] = history;
  }
  employee.exits = employee.toObject().exits.slice(0, -1);
  await employee.save();
  res.json(employee.toObject());
}

// GET /api/employees  Every hand-entered employee, newest first. Records saved
// before the split (or its Professional Tax) was kept get it worked out here.
// A user with a Daily Register department gets only that department's
// employees: same COSEC employee ID, or the same department name.
async function listEmployees(req, res) {
  let employees = await EmployeeProfile.find().sort({ createdAt: -1 }).lean();
  const scope = await registerScope(req);
  if (scope) {
    const ids = new Set(scope.ids);
    employees = employees.filter(
      (employee) => profileInScope(scope, ids, employee)
    );
  }
  for (const employee of employees) {
    if (employee.salary?.professionalTax == null) employee.salary = salaryStructure(employee);
  }
  res.json(employees);
}

const createEmployeeHandler = asyncHandler(createEmployee);
const updateEmployeeHandler = asyncHandler(updateEmployee);
const listEmployeesHandler = asyncHandler(listEmployees);
const transferEmployeeHandler = asyncHandler(transferEmployee);
const transferDepartmentHandler = asyncHandler(transferDepartment);
const reviseSalaryHandler = asyncHandler(reviseSalary);
const bulkReviseSalaryHandler = asyncHandler(bulkReviseSalary);
const undoSalaryRevisionHandler = asyncHandler(undoSalaryRevision);
const bulkUndoSalaryRevisionHandler = asyncHandler(bulkUndoSalaryRevision);
const bulkTransferDepartmentHandler = asyncHandler(bulkTransferDepartment);
const bulkTransferStateHandler = asyncHandler(bulkTransferState);
const bulkAssignShiftHandler = asyncHandler(bulkAssignShift);
const exitEmployeeHandler = asyncHandler(exitEmployee);
const rejoinEmployeeHandler = asyncHandler(rejoinEmployee);
const undoExitHandler = asyncHandler(undoExit);

export {
  exitEmployeeHandler as exitEmployee,
  rejoinEmployeeHandler as rejoinEmployee,
  undoExitHandler as undoExit,
  createEmployeeHandler as createEmployee,
  transferEmployeeHandler as transferEmployee,
  transferDepartmentHandler as transferDepartment,
  reviseSalaryHandler as reviseSalary,
  bulkReviseSalaryHandler as bulkReviseSalary,
  undoSalaryRevisionHandler as undoSalaryRevision,
  bulkUndoSalaryRevisionHandler as bulkUndoSalaryRevision,
  bulkTransferDepartmentHandler as bulkTransferDepartment,
  bulkTransferStateHandler as bulkTransferState,
  bulkAssignShiftHandler as bulkAssignShift,
  updateEmployeeHandler as updateEmployee,
  listEmployeesHandler as listEmployees
};
