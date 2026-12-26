import { useEffect, useRef, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { idNumber, isIdPath } from "../utils/idProofs";
import { isActive } from "../utils/employeeStatus";
import { printJoiningForm } from "../utils/joiningForm";
import { STATES } from "../data/places";
import DISTRICTS_BY_STATE from "../data/districts";
import { Country, State } from "country-state-city";
import BulkEmployeeUpload from "../components/BulkEmployeeUpload";
import SalarySplit from "../components/SalarySplit";
import EmployeeDocuments, { RowUpload, missingKyc, uploadDocuments } from "../components/EmployeeDocuments";
import FamilyMembers, { aadhaarTitle, emptyFamily, familyFrom, familyRecord } from "../components/FamilyMembers";
import PfNominees, { nomineesFrom, nomineesRecord } from "../components/PfNominees";
import { ageOn, firstPayVersion, latestPayVersion, payVersionIds, salaryStructure, statutoryRule } from "@salary";

// Employees > Add Employee, laid out like the HR joining sheet. Posts to
// POST /api/employees (server/employee/employee.controller.js).

const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Fields kept as DD-MM-YYYY but picked with a date input (YYYY-MM-DD).
const DATE_PATHS = new Set(["dob", "marriageAnniversary", "joiningDate", "confirmationDate"]);

// Today as YYYY-MM-DD: the latest day a birth or marriage date may be.
const TODAY = new Date().toLocaleDateString("en-CA");

// Salutation <-> gender (server/employee/employee.controller.js checks the same list).
const SALUTATIONS = ["Mr.", "Ms.", "Mrs.", "Mx."];
const SALUTATIONS_BY_GENDER = { Male: ["Mr."], Female: ["Ms.", "Mrs."], Other: ["Mx."] };
const GENDER_OF_SALUTATION = { "Mr.": "Male", "Ms.": "Female", "Mrs.": "Female", "Mx.": "Other" };

const MARITAL_STATUSES = ["Single", "Married", "Widowed", "Divorced"];

const RELATIONS = ["Father", "Mother", "Spouse", "Brother", "Sister", "Son", "Daughter", "Friend"];

// Each field is { label, path, ...input props }; path is where the value goes
// in the saved record ("bank.ifscCode" -> { bank: { ifscCode } }). type
// "select" takes options, "yesno" is a Yes / No pick, "city" is the city
// dropdown grouped by state (picking one fills in State and Country),
// "department" / "subDepartment" are the Department tab's list (the sub
// department list follows the picked department), "age" is worked out from the
// date of birth and never saved, wide fields span the row,
// doc puts the field among the ID proofs with an upload of that document beside it
// (IdProofs), docs are uploads beside the field (Qualifications), initial is the value a fresh form starts with.
// Only the employee code and name are required (required: true). Each section is { id, title, note, fields }; id is
// the anchor the side list jumps to.
const SECTIONS = [
  {
    id: "employee",
    title: "Employee",
    note: "Who they are and where they sit.",
    fields: [
      {
        label: "Employee code",
        path: "employeeId",
        autoFocus: true,
        required: true,
        pattern: "[A-Za-z0-9_\\-]{1,32}",
        title: "Letters, digits, - and _ (up to 32)"
      },
      {
        label: "Initials No.",
        path: "initialsNo",
        inputMode: "numeric",
        pattern: "\\d{1,10}",
        title: "BC365 Initials No., digits only (links Pay Sheet salary)"
      },
      // Salutation and gender go together: picking one narrows / fills the other.
      { label: "Salutation", path: "salutation", type: "salutation" },
      { label: "Employee name", path: "name", required: true },
      { label: "Gender", path: "gender", type: "select", options: ["Male", "Female", "Other"] },
      { label: "Date of birth", path: "dob", type: "date", max: TODAY },
      { label: "Age", path: "age", type: "age" },
      { label: "Date of joining", path: "joiningDate", type: "date" },
      { label: "Marital status", path: "maritalStatus", type: "select", options: MARITAL_STATUSES },
      // Optional; locked and blank while the marital status is Single.
      { label: "Marriage anniversary", path: "marriageAnniversary", type: "date", max: TODAY },
      { label: "Department", path: "department", type: "department" },
      { label: "Sub department", path: "subDepartment", type: "subDepartment" },
      // The Designation page's list (GET /api/designations).
      { label: "Designation", path: "designation", type: "designation" },
      // Suggests the Reporting Chart's names, so the new employee lands under the right box.
      { label: "Reporting manager name", path: "reportingManager", list: "reporting-managers", upper: true }
    ]
  },
  {
    id: "pay",
    title: "Salary structure",
    note: "Salary and statutory benefits.",
    fields: [
      // Pay Formulas version the split is worked out with (newest first). First, on top.
      { label: "Pay version", path: "payVersion", type: "select", options: () => [...payVersionIds()].reverse() },
      { label: "Salary type", path: "salaryType", type: "select", options: ["Salary", "Wages"] },
      {
        label: "Employment type",
        path: "employmentType",
        type: "select",
        options: ["Permanent", "Contract", "Trainee", "Probation"]
      },
      { label: "Probation end / confirmation date", path: "confirmationDate", type: "date" },
      { label: "Company / work location", path: "workLocation" },
      { label: "Weekly off", path: "weeklyOff", type: "select", options: WEEK_DAYS },
      { label: "Yearly CTC (₹)", path: "yearlyCtc", type: "number", min: 0, step: "0.01" },
      { label: "Monthly CTC (₹)", path: "monthlyCtc", type: "number", min: 0, step: "0.01" },
      { label: "State", path: "state", type: "select", options: STATES },
      { label: "PF applicable", path: "pfApplicable", type: "yesno" },
      { label: "ESIC applicable", path: "esicApplicable", type: "yesno" },
      {
        label: "UAN no. (PF)",
        path: "uanNo",
        inputMode: "numeric",
        pattern: "\\d{12}",
        title: "12 digits"
      },
      { label: "PF number", path: "pfNo", upper: true },
      {
        label: "ESIC no. (IP number)",
        path: "esicNo",
        inputMode: "numeric",
        pattern: "\\d{10}",
        title: "10 digits"
      },
      { label: "Other benefit, if any", path: "otherBenefits", wide: true },
      { label: "Remarks", path: "remarks", wide: true }
    ]
  },
  {
    id: "personal",
    title: "Personal information",
    note: "ID proofs, phone and email.",
    fields: [
      {
        label: "Aadhaar no.",
        path: "aadhaarNo",
        doc: "Aadhaar card",
        inputMode: "numeric",
        maxLength: 12,
        pattern: "\\d{12}",
        title: "12 digits",
        placeholder: "12 digits"
      },
      {
        label: "PAN no.",
        path: "pan",
        doc: "PAN card",
        maxLength: 10,
        pattern: "[A-Z]{5}[0-9]{4}[A-Z]",
        title: "Like ABCDE1234F",
        placeholder: "ABCDE1234F",
        upper: true
      },
      {
        label: "Voter ID no.",
        path: "voterId",
        doc: "Voter ID",
        upper: true
      },
      { label: "Driving licence no.", path: "drivingLicence", doc: "Driving licence", upper: true },
      { label: "Ration card no.", path: "rationCard", doc: "Ration card", upper: true },
      // Off the form, except the number of a saved Passport (IdProofs); kept for
      // those and for the bulk upload sheet.
      {
        label: "Other ID proof",
        path: "otherId.type",
        hidden: true,
        type: "select",
        options: ["Voter ID", "Driving licence", "Ration card", "Passport"]
      },
      { label: "Other ID no.", path: "otherId.number", hidden: true },
      {
        label: "Mobile no.",
        path: "mobile",
        type: "tel",
        inputMode: "numeric",
        maxLength: 10,
        pattern: "\\d{10}",
        title: "10 digits"
      },
      {
        label: "Alternate contact no.",
        path: "alternateMobile",
        type: "tel",
        inputMode: "numeric",
        maxLength: 10,
        pattern: "\\d{10}",
        title: "10 digits"
      },
      { label: "Email ID", path: "email", type: "email", placeholder: "name@example.com" }
    ]
  },
  {
    id: "emergency",
    title: "Emergency contact",
    note: "Whom to call in an emergency. Pick a family member below to fill it in.",
    fields: [
      { label: "Emergency contact name", path: "emergencyContact.name" },
      {
        label: "Emergency contact no.",
        path: "emergencyContact.phone",
        type: "tel",
        inputMode: "numeric",
        maxLength: 10,
        pattern: "\\d{10}",
        title: "10 digits"
      },
      { label: "Relation", path: "emergencyContact.relation", list: "add-emp-relations" },
      { label: "Emergency contact address", path: "emergencyContact.address" },
      { label: "Second emergency contact name", path: "emergencyContact2.name" },
      {
        label: "Second emergency contact no.",
        path: "emergencyContact2.phone",
        type: "tel",
        inputMode: "numeric",
        maxLength: 10,
        pattern: "\\d{10}",
        title: "10 digits"
      },
      { label: "Second contact relation", path: "emergencyContact2.relation", list: "add-emp-relations" },
      { label: "Second contact address", path: "emergencyContact2.address" }
    ]
  },
  {
    id: "qualification",
    title: "Qualification",
    note: "What they have passed, the board or degree name, and the marksheets.",
    fields: [
      { label: "10th pass", path: "qualification.tenth", type: "yesno" },
      { label: "10th board / school name", path: "qualification.tenthName", docs: ["10th marksheet"] },
      { label: "12th pass", path: "qualification.twelfth", type: "yesno" },
      { label: "12th board / school name", path: "qualification.twelfthName", docs: ["12th marksheet"] },
      { label: "UG", path: "qualification.graduate", type: "yesno" },
      { label: "UG name", path: "qualification.graduateName", docs: ["UG degree", "UG marksheet"] },
      { label: "PG", path: "qualification.postGraduate", type: "yesno" },
      { label: "PG name", path: "qualification.postGraduateName", docs: ["PG degree", "PG marksheet"] }
    ]
  },
  {
    id: "previous",
    title: "Previous employment",
    note: "Fresher or experienced, and their old UAN, PF and ESIC numbers, if any.",
    fields: [
      { label: "Fresher / experienced", path: "previousJob.experience", type: "select", options: ["Fresher", "Experienced"], docs: ["Experience letter", "Resume"] },
      { label: "Previous UAN available", path: "previousJob.uanAvailable", type: "yesno" },
      // Locked and blank while "Previous UAN available" is No.
      {
        label: "Previous UAN no.",
        path: "previousJob.uanNo",
        doc: "Previous UAN",
        inputMode: "numeric",
        maxLength: 12,
        pattern: "\\d{12}",
        title: "12 digits"
      },
      { label: "Previous PF no.", path: "previousJob.pfNo", doc: "Previous PF", upper: true },
      {
        label: "Previous ESIC no.",
        path: "previousJob.esicNo",
        doc: "Previous ESIC",
        inputMode: "numeric",
        maxLength: 10,
        pattern: "\\d{10}",
        title: "10 digits"
      }
    ]
  },
  {
    id: "address",
    title: "Address",
    note: "Local address (where they live now) and permanent address.",
    fields: [
      { label: "Local address", path: "address.line", type: "textarea", wide: true },
      { label: "Country", path: "address.country", type: "country", initial: "India" },
      { label: "State", path: "address.state", type: "state" },
      { label: "District", path: "address.district", type: "district", hidden: true },
      { label: "City", path: "address.city", type: "city" },
      { label: "PIN code", path: "address.pin", type: "pin", inputMode: "numeric", maxLength: 6, pattern: "\\d{6}", title: "6 digits" },
      { label: "Permanent address same as local address", path: "permanentSameAsCurrent", type: "checkbox", wide: true },
      // permanent: hidden while the tick box is ticked; toRecord copies these.
      { label: "Permanent address", path: "permanentAddress.line", type: "textarea", wide: true, permanent: true },
      { label: "Permanent country", path: "permanentAddress.country", type: "country", initial: "India", permanent: true },
      { label: "Permanent state", path: "permanentAddress.state", type: "state", permanent: true },
      // hidden (both districts): kept off the form but still in the draft, so
      // saved values survive an edit and the bulk upload keeps them.
      { label: "Permanent district", path: "permanentAddress.district", type: "district", permanent: true, hidden: true },
      { label: "Permanent city", path: "permanentAddress.city", type: "city", permanent: true },
      {
        label: "Permanent PIN code",
        path: "permanentAddress.pin",
        type: "pin",
        inputMode: "numeric",
        maxLength: 6,
        pattern: "\\d{6}",
        title: "6 digits",
        permanent: true
      }
    ]
  },
  {
    id: "bank",
    title: "Bank details",
    note: "The account salary is paid into.",
    doc: "Bank passbook / cheque", // its upload, under the fields
    fields: [
      { label: "Bank name", path: "bank.bankName" },
      {
        label: "Bank account no.",
        path: "bank.accountNo",
        inputMode: "numeric",
        maxLength: 18,
        pattern: "\\d{6,18}",
        title: "6 to 18 digits"
      },
      {
        label: "IFSC code",
        path: "bank.ifscCode",
        maxLength: 11,
        pattern: "[A-Z]{4}0[A-Z0-9]{6}",
        title: "Like SBIN0001234",
        placeholder: "SBIN0001234",
        upper: true
      }
    ]
  }
  // Shift is not on this form: it is given on Employees > Shift (BulkShift.jsx).
];

// The fields that are saved (age is only shown).
const FIELDS = SECTIONS.flatMap((section) => section.fields).filter((field) => field.type !== "age");

// Fields shown on the form (hidden ones stay in the draft only).
const visibleFields = (section) =>
  section.fields.filter((field) => !(typeof field.hidden === "function" ? field.hidden() : field.hidden));
// The ones the "fields filled" count goes by.
const countedFields = (section) => visibleFields(section).filter((field) => field.type !== "age");
const SHOWN_COUNT = SECTIONS.reduce((sum, section) => sum + countedFields(section).length, 0);

// Order on the page: Address second, then the rest of the SECTIONS with Family after
// Personal information, then Documents.
const STEPS = [
  "employee",
  "address",
  "pay",
  "personal",
  "family",
  "emergency",
  "qualification",
  "previous",
  "nominee",
  "bank",
  "documents"
];

// Fields that do not apply because of another answer: kept blank and locked.
const notNeeded = (path, draft) =>
  (path === "marriageAnniversary" && draft.maritalStatus === "Single") ||
  (path === "previousJob.uanNo" && draft["previousJob.uanAvailable"] === "No");

function emptyDraft() {
  return Object.fromEntries(FIELDS.map((field) => [field.path, field.initial ?? ""]));
}

// "2026-10-20" (date input) -> "20-10-2026", the DD-MM-YYYY the rest of the app uses.
function toDmy(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : isoDate;
}

// "20-10-2026" (saved) -> "2026-10-20", for the date input.
function toIso(dmyDate) {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dmyDate || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : dmyDate;
}

// A saved employee back into form values, for editing.
function draftFrom(employee) {
  const draft = emptyDraft();
  for (const path of Object.keys(draft)) {
    const value = isIdPath(path) ? idNumber(employee, path) : path.split(".").reduce((node, key) => node?.[key], employee);
    if (value == null) continue;
    if (typeof value === "boolean") draft[path] = value ? "Yes" : "No";
    else draft[path] = DATE_PATHS.has(path) ? toIso(String(value)) : String(value);
  }
  // Any other old "Other ID" now shows as its own field (idNumber above).
  if (draft["otherId.type"] !== "Passport") draft["otherId.type"] = draft["otherId.number"] = "";
  return draft;
}

// { "bank.ifscCode": "X" } -> { bank: { ifscCode: "X" } }, leaving blanks out.
function toRecord(form) {
  const draft = { ...form };
  // Permanent address ticked "same as current": save the current address as it.
  if (draft.permanentSameAsCurrent === "Yes") {
    for (const key of ["line", "city", "district", "state", "pin", "country"]) {
      draft[`permanentAddress.${key}`] = draft[`address.${key}`];
    }
  }
  const record = {};
  for (const [path, raw] of Object.entries(draft)) {
    const value = DATE_PATHS.has(path) ? toDmy(raw.trim()) : raw.trim();
    if (!value) continue;
    const keys = path.split(".");
    let node = record;
    for (const key of keys.slice(0, -1)) node = node[key] ??= {};
    node[keys.at(-1)] = value;
  }
  return record;
}

// Monthly split of the CTC, worked out as the form is filled in; the server
// works out the same figures again when it saves.
function SalaryBreakdown({ draft }) {
  if (draft.monthlyCtc === "") {
    return <p className="ae-salary-empty">Enter the CTC to see the monthly salary split.</p>;
  }
  const salary = salaryStructure({
    monthlyCtc: draft.monthlyCtc,
    state: draft.state,
    pfApplicable: draft.pfApplicable === "Yes",
    esicApplicable: draft.esicApplicable === "Yes",
    payVersion: draft.payVersion
  });
  return (
    <div className="ae-salary">
      <h3 className="ae-salary-title">Monthly salary split</h3>
      <SalarySplit salary={salary} />
    </div>
  );
}

// TDS check under the salary split: will income tax have to be deducted from
// this salary, and how much a month (GET /api/tax/estimate, worked with the
// Income Tax > Tax Rules of the year). New regime (the default), no
// investments yet; the exact working is on Income Tax > TDS Working.
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (ym) => (ym ? `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : "");
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;

// code: the employee's code when editing (the server then counts TDS already
// deducted and their declaration). prev / onPrev: the previous job's salary
// and TDS this year (Form 12B), saved with the employee (submit below).
function TdsCheck({ draft, code, prev, onPrev }) {
  const [est, setEst] = useState(null);
  const [hidden, setHidden] = useState(false); // no permission: show nothing
  const ask = useRef(0);
  const salary =
    draft.monthlyCtc === ""
      ? null
      : salaryStructure({
          monthlyCtc: draft.monthlyCtc,
          state: draft.state,
          pfApplicable: draft.pfApplicable === "Yes",
          esicApplicable: draft.esicApplicable === "Yes",
          payVersion: draft.payVersion
        });
  const params = salary && {
    basic: salary.basic || 0,
    hra: salary.hra || 0,
    other: (salary.specialAllowance || 0) + (salary.statutoryBonus || 0),
    pf: salary.pfEmployee || 0,
    pt: salary.professionalTax || 0,
    joiningDate: draft.joiningDate || "",
    pan: draft.pan || "",
    ...(code && { employeeId: code }),
    ...(prev.touched && { prevGross: prev.gross, prevTds: prev.tds })
  };
  const key = params ? JSON.stringify(params) : "";
  // A saved previous job (editing) fills the fields once.
  useEffect(() => {
    if (!est || prev.touched || prev.gross || prev.tds) return;
    const p = est.prevEmployer || {};
    if (p.gross || p.tds) onPrev({ gross: p.gross ? String(p.gross) : "", tds: p.tds ? String(p.tds) : "", touched: false });
  }, [est]);

  useEffect(() => {
    if (!params) return setEst(null);
    const id = ++ask.current;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get("/tax/estimate", { params });
        if (id === ask.current) setEst(data);
      } catch (err) {
        if (err.response?.status === 403) setHidden(true);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [key]);

  if (hidden || !salary || !est) return null;
  const applies = est.tds.required > 0;
  const digitsOnly = (t) => String(t).replace(/[^\d]/g, "").slice(0, 9);
  // Joining mid-year: the previous job's salary and TDS count towards the
  // year's tax (and are saved to the tax declaration with the employee).
  const prevFields = est.midYear ? (
    <div className="ae-tds-prev">
      <span className="ae-tds-prev-title">Previous job this year (Form 12B), if any</span>
      <label>
        Salary there (₹)
        <input className="detail-input" inputMode="numeric" value={prev.gross} onChange={(e) => onPrev({ ...prev, gross: digitsOnly(e.target.value), touched: true })} />
      </label>
      <label>
        TDS deducted there (₹)
        <input className="detail-input" inputMode="numeric" value={prev.tds} onChange={(e) => onPrev({ ...prev, tds: digitsOnly(e.target.value), touched: true })} />
      </label>
    </div>
  ) : null;
  // Within the tax-free limit even for a full year: one line is enough (most
  // employees). A mid-year joiner still gets the previous-job fields.
  if (!applies && !est.fullYear.tax) {
    return (
      <div className="ae-salary ae-tds ae-tds-short" aria-live="polite">
        <p className="ae-tds-lead">
          <span className="pill pill-good">No TDS</span> Gross {inr(est.monthlyGross)} a month ({inr(est.fullYear.gross)} a year) is within the tax-free limit of{" "}
          {inr(est.noTaxUpTo)} (new regime).
        </p>
        {prevFields}
      </div>
    );
  }
  const inHandAfterTds = applies && est.tds.perMonth ? (salary.inHand || 0) - est.tds.perMonth : null;
  return (
    <div className={`ae-salary ae-tds ${applies ? "ae-tds-yes" : "ae-tds-no"}`} aria-live="polite">
      <h3 className="ae-salary-title">
        TDS check (income tax on salary, FY {est.fy})
        <span className={`pill ${applies ? "pill-warn" : "pill-good"}`}>{applies ? "TDS applies" : "No TDS"}</span>
      </h3>
      <p className="ae-tds-lead">
        {applies
          ? `Deduct about ${inr(est.tds.perMonth)} a month from ${monthName(est.firstTdsMonth)} (${est.tdsMonths} month${est.tdsMonths === 1 ? "" : "s"})${est.tds.noPanFloor > est.new.total ? ", at least 20% of taxable income as there is no PAN" : ""}.`
          : `Salary this year stays within the no-tax limit: gross up to ${inr(est.noTaxUpTo)} a year pays no tax (new regime, rebate s.87A / new s.156).`}
      </p>
      <dl className="ae-tds-grid">
        <div>
          <dt>Gross a month</dt>
          <dd>{inr(est.monthlyGross)}</dd>
        </div>
        <div>
          <dt>Salary this year ({est.payMonths} month{est.payMonths === 1 ? "" : "s"})</dt>
          <dd>{inr(est.yearGross)}</dd>
        </div>
        <div>
          <dt>Taxable income ({est.applied === "old" ? "old" : "new"} regime)</dt>
          <dd>{inr(est.applied === "old" ? est.old.taxable : est.new.taxable)}</dd>
        </div>
        <div>
          <dt>Tax this year: new / old regime</dt>
          <dd>
            {inr(est.new.total)} / {inr(est.old.total)}
          </dd>
        </div>
        {est.tds.paid || est.tds.prevTds ? (
          <div>
            <dt>TDS already deducted</dt>
            <dd>
              {inr(est.tds.paid + est.tds.prevTds)} · {inr(est.tds.remaining)} left
            </dd>
          </div>
        ) : null}
        {inHandAfterTds !== null && (
          <div className="ae-tds-inhand">
            <dt>In hand after TDS</dt>
            <dd>{inr(inHandAfterTds)} a month</dd>
          </div>
        )}
        <div>
          <dt>Full year from next April</dt>
          <dd>
            {est.fullYear.tax
              ? `${inr(est.fullYear.tax)} tax, ${inr(est.fullYear.perMonth)} a month${est.fullYear.noPan ? " (20% rule: no PAN)" : ""}`
              : "No tax"}
          </dd>
        </div>
      </dl>
      {prevFields}
      {est.flags.length > 0 && (
        <ul className="ae-tds-flags">
          {est.flags.map((f, i) => (
            <li key={i} className={`ae-tds-flag-${f.level}`}>
              {f.text}
            </li>
          ))}
        </ul>
      )}
      <p className="ae-tds-note">
        {est.source === "working"
          ? "Worked like Income Tax > TDS Working: salary and TDS already paid from BC365, their tax declaration, and this form's salary for the months left."
          : "Estimate with the new regime (the default) and no investments. Regime, rent and investments go on Income Tax > Tax Declarations."}
      </p>
    </div>
  );
}

const OTHER_CITY = "__other__";

// PF and ESIC by law (statutoryRule in server/utils/salaryFormulas.js, limits
// from Payroll Settings; the server applies the same rule on save).
// New employee: PF Yes when basic is within the PF wage limit; ESIC Yes / No
// by the gross ceiling. Editing (saved = the saved employee): PF already on
// stays on while within the limit, ESIC turns on within the ceiling; the rest
// is HR's choice, with a hint. -> { fixed: { pfApplicable, esicApplicable }, hints }
const STATUTORY_PATHS = ["pfApplicable", "esicApplicable"];
const inr0 = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
function statutoryOf(draft, saved) {
  const fixed = {};
  const hints = {};
  const ctc = Number(draft.monthlyCtc);
  if (draft.monthlyCtc === "" || !(ctc >= 0)) return { fixed, hints };
  // The rule runs the pay formulas: an option may be off only from the CTC
  // at which the split without it fits and stays above the limit.
  const r = statutoryRule({ monthlyCtc: ctc, state: draft.state, payVersion: draft.payVersion });
  if (r.pfLimit) {
    const pfWhy = r.pfOffFrom
      ? `below a CTC of ${inr0(r.pfOffFrom)} the pay formulas cannot keep PF wages above the PF limit ${inr0(r.pfLimit)}`
      : `PF wages stay within the PF limit ${inr0(r.pfLimit)}`;
    if (r.pfCompulsory && (!saved || saved.pfApplicable)) {
      fixed.pfApplicable = "Yes";
      hints.pfApplicable = `${saved ? "Stays Yes" : "Always Yes"}: ${pfWhy}.`;
    } else if (r.pfCompulsory) {
      hints.pfApplicable = `Note: ${pfWhy}, so PF is compulsory by law. Check with your CA.`;
    } else {
      hints.pfApplicable = `Your choice: from a CTC of ${inr0(r.pfOffFrom)} PF wages can stay above ${inr0(r.pfLimit)}.`;
    }
  }
  if (r.esic === "yes") {
    fixed.esicApplicable = "Yes";
    hints.esicApplicable = r.esicOffFrom
      ? `Always Yes: below a CTC of ${inr0(r.esicOffFrom)} gross cannot go above the ESIC limit ${inr0(r.esicLimit)}.`
      : `Always Yes: gross stays within the ESIC limit ${inr0(r.esicLimit)}.`;
  } else if (r.esic === "no" && !saved) {
    fixed.esicApplicable = "No";
    hints.esicApplicable = `No: from a CTC of ${inr0(r.esicOffFrom)} gross stays above the ESIC limit ${inr0(r.esicLimit)}.`;
  } else if (r.esic === "no") {
    hints.esicApplicable = `Gross is above the ESIC limit ${inr0(r.esicLimit)} from a CTC of ${inr0(r.esicOffFrom)}: ESIC usually stops from the next contribution period (April / October).`;
  } else {
    hints.esicApplicable = "ESIC ceiling is not set in Payroll Settings (by law ₹21,000 gross a month).";
  }
  return { fixed, hints };
}
const withStatutoryRule = (draft, saved) => ({ ...draft, ...statutoryOf(draft, saved).fixed });

// Country and State dropdowns from the country-state-city package: every
// country, and the states of the picked one. Saved as names ("India",
// "Rajasthan"). A saved name missing from the list stays selectable.
const COUNTRY_NAMES = Country.getAllCountries().map((c) => c.name);
const COUNTRY_CODE = Object.fromEntries(Country.getAllCountries().map((c) => [c.name, c.isoCode]));
const statesOf = (country) => State.getStatesOfCountry(COUNTRY_CODE[country] || "").map((s) => s.name);

function NameSelect({ path, value, onChange, names, empty = "Select…", disabled }) {
  const choices = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <select className="detail-input" value={value} disabled={disabled} onChange={(e) => onChange(path, e.target.value)}>
      <option value="">{empty}</option>
      {choices.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}

// District dropdown: the districts of the State picked beside it, plus
// "Other" for one not listed (typed in below). Empty until a state is picked;
// a saved district missing from the list opens as "Other".
function DistrictSelect({ path, value, onChange, state }) {
  const districts = DISTRICTS_BY_STATE[state] || [];
  const [other, setOther] = useState(value !== "" && !districts.includes(value));
  const showOther = other || (value !== "" && !districts.includes(value));
  return (
    <>
      <select
        className="detail-input"
        value={showOther ? OTHER_CITY : value}
        disabled={!state}
        onChange={(e) => {
          const picked = e.target.value;
          setOther(picked === OTHER_CITY);
          onChange(path, picked === OTHER_CITY ? "" : picked);
        }}
      >
        <option value="">{state ? "Select…" : "Pick a state first"}</option>
        {districts.map((district) => (
          <option key={district} value={district}>
            {district}
          </option>
        ))}
        {state && <option value={OTHER_CITY}>Other (type it in)</option>}
      </select>
      {showOther && (
        <input
          className="detail-input"
          value={value}
          placeholder="District name"
          aria-label="District name"
          onChange={(e) => onChange(path, e.target.value)}
        />
      )}
    </>
  );
}

// City dropdown: the cities of the picked State from the country-state-city
// package (it has no district data, so the whole state is listed, with towns
// named like the picked District first), plus "Other" to type one in. The
// package's city data is large, so it loads only when this dropdown shows.
let cityModule = null;
const loadCities = () => (cityModule ??= import("country-state-city/lib/city").then((m) => m.default));

function CitySelect({ path, value, onChange, country, state, district }) {
  const [cities, setCities] = useState(null); // null while loading
  const [other, setOther] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const countryCode = COUNTRY_CODE[country];
    const stateCode = State.getStatesOfCountry(countryCode || "").find((s) => s.name === state)?.isoCode;
    if (!countryCode || !stateCode) {
      setCities([]);
      return undefined;
    }
    setCities(null);
    loadCities()
      .then((City) => !cancelled && setCities(City.getCitiesOfState(countryCode, stateCode).map((c) => c.name)))
      .catch(() => !cancelled && setCities([]));
    return () => {
      cancelled = true;
    };
  }, [country, state]);

  const key = district.trim().toLowerCase();
  const near = key ? (cities || []).filter((c) => c.toLowerCase().startsWith(key)) : [];
  const rest = (cities || []).filter((c) => !near.includes(c));
  const listed = (cities || []).includes(value);
  const showOther = other || (value !== "" && cities !== null && !listed);
  const option = (city) => (
    <option key={city} value={city}>
      {city}
    </option>
  );

  if (state && cities && !cities.length && country !== "India") {
    // No cities in the package for this state: type it in.
    return <input className="detail-input" value={value} onChange={(e) => onChange(path, e.target.value)} />;
  }
  return (
    <>
      <select
        className="detail-input"
        value={showOther ? OTHER_CITY : value}
        disabled={!state || cities === null}
        onChange={(e) => {
          const picked = e.target.value;
          setOther(picked === OTHER_CITY);
          onChange(path, picked === OTHER_CITY ? "" : picked);
        }}
      >
        <option value="">{!state ? "Pick a state first" : cities === null ? "Loading cities…" : "Select…"}</option>
        {near.length > 0 ? (
          <>
            <optgroup label={`${district} district`}>{near.map(option)}</optgroup>
            <optgroup label={`Other cities in ${state}`}>{rest.map(option)}</optgroup>
          </>
        ) : (
          rest.map(option)
        )}
        {state && <option value={OTHER_CITY}>Other (type it in)</option>}
      </select>
      {showOther && (
        <input
          className="detail-input"
          value={value}
          placeholder="City name"
          aria-label="City name"
          onChange={(e) => onChange(path, e.target.value)}
        />
      )}
    </>
  );
}

// PIN code dropdown: the picked City's post offices and their PINs, from the
// free India Post API (api.postalpincode.in; only the city name is sent).
// It finds offices by name, so the list keeps those in the picked State whose
// name has the city in it, one line per PIN. "Other" (or no internet, or no
// match) lets the PIN be typed in.
const pinCache = {};
const plain = (text) => String(text || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();

function loadPins(city, state) {
  const key = `${city}|${state}`;
  pinCache[key] ??= fetch(`https://api.postalpincode.in/postoffice/${encodeURIComponent(city)}`)
    .then((r) => r.json())
    .then((data) => {
      // The city as a whole word of the office name ("Jaipur City", not "Bijaipur").
      const word = ` ${plain(city)} `;
      const found = (data?.[0]?.PostOffice || []).filter(
        (o) => plain(o.State) === plain(state) && ` ${plain(o.Name)} `.includes(word) && /^\d{6}$/.test(o.Pincode)
      );
      // A city with its own district keeps that district's offices only
      // (Jodhpur, not "Jodhpur Khurd" in Udaipur district).
      const inDistrict = found.filter((o) => plain(o.District) === plain(city));
      const offices = inDistrict.length ? inDistrict : found;
      const byPin = {};
      for (const o of offices) (byPin[o.Pincode] ??= []).push(o.Name.trim());
      return Object.entries(byPin)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([pin, names]) => ({ pin, names }));
    })
    .catch(() => {
      delete pinCache[key]; // try again next time
      return [];
    });
  return pinCache[key];
}

function PinSelect({ path, value, onChange, city, state, country, inputProps }) {
  const [pins, setPins] = useState(null); // null while loading
  const [other, setOther] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!city || !state || country !== "India") {
      setPins([]);
      return undefined;
    }
    setPins(null);
    loadPins(city, state).then((list) => !cancelled && setPins(list));
    return () => {
      cancelled = true;
    };
  }, [city, state, country]);

  const typed = (
    <input
      className="detail-input"
      value={value}
      placeholder="6 digit PIN"
      onChange={(e) => onChange(path, e.target.value)}
      {...inputProps}
    />
  );
  // No city yet, outside India, or nothing found: type it in.
  if (!city || country !== "India" || (pins && !pins.length)) return typed;

  const listed = (pins || []).some((p) => p.pin === value);
  const showOther = other || (value !== "" && pins !== null && !listed);
  return (
    <>
      <select
        className="detail-input"
        value={showOther ? OTHER_CITY : value}
        disabled={pins === null}
        onChange={(e) => {
          const picked = e.target.value;
          setOther(picked === OTHER_CITY);
          onChange(path, picked === OTHER_CITY ? "" : picked);
        }}
      >
        <option value="">{pins === null ? "Loading PIN codes…" : "Select…"}</option>
        {(pins || []).map(({ pin, names }) => (
          <option key={pin} value={pin}>
            {pin} — {names.slice(0, 3).join(", ")}
            {names.length > 3 ? ` +${names.length - 3} more` : ""}
          </option>
        ))}
        <option value={OTHER_CITY}>Other (type it in)</option>
      </select>
      {showOther && typed}
    </>
  );
}

// Department and sub department dropdowns from the Department tab's list
// (GET /api/departments). The sub department list is the picked department's;
// a saved value missing from the list stays selectable so editing keeps it.
function DepartmentSelect({ path, value, onChange, departments }) {
  const names = departments.map((d) => d.name);
  const choices = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <select className="detail-input" value={value} onChange={(e) => onChange(path, e.target.value)}>
      <option value="">{departments.length ? "Select…" : "No departments yet (add in Department tab)"}</option>
      {choices.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}

function SubDepartmentSelect({ path, value, onChange, departments, department }) {
  const picked = departments.find((d) => d.name === department);
  const names = picked ? picked.subDepartments.map((s) => s.name) : [];
  const choices = value && !names.includes(value) ? [value, ...names] : names;
  const none = Boolean(department) && !choices.length;
  return (
    <select
      className="detail-input"
      value={value}
      disabled={!department || none}
      onChange={(e) => onChange(path, e.target.value)}
    >
      <option value="">{!department ? "Pick a department first" : none ? "No sub departments" : "Select…"}</option>
      {choices.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}

// Designation dropdown from the Designation page's list (GET /api/designations).
// A saved value missing from the list stays selectable, so editing keeps it.
function DesignationSelect({ path, value, onChange, designations }) {
  const names = designations.map((d) => d.name);
  const choices = value && !names.includes(value) ? [value, ...names] : names;
  return (
    <select className="detail-input" value={value} onChange={(e) => onChange(path, e.target.value)}>
      <option value="">{designations.length ? "Select…" : "No designations yet (add on the Designation page)"}</option>
      {choices.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}

// One input in the form; see SECTIONS for the field shape. locked shows the
// value without letting it change (the employee code while editing, PF and
// ESIC below the CTC limit); hint is a line under it saying why. lists holds
// the Department tab's departments and the draft's picked department.
function Field({ field, value, onChange, locked, hint, lists }) {
  const { label, path, type, options, wide, upper, initial, permanent, docs, ...fieldProps } = field;
  const inputProps = locked ? { ...fieldProps, readOnly: true, autoFocus: false } : fieldProps;

  let control;
  if (type === "checkbox") {
    return (
      <label className="detail-row detail-row-wide ae-check">
        <input
          type="checkbox"
          checked={value === "Yes"}
          onChange={(e) => onChange(path, e.target.checked ? "Yes" : "No")}
        />
        <span>{label}</span>
      </label>
    );
  } else if (type === "age") {
    // Blank while the year is still being typed (0019 is not a birth year).
    const age = ageOn(toDmy(lists.draft?.dob));
    control = (
      <input
        className="detail-input"
        value={age != null && age <= 120 ? `${age} years` : ""}
        placeholder="From date of birth"
        disabled
      />
    );
  } else if (type === "city") {
    const group = path.replace(/\.city$/, "");
    control = (
      <CitySelect
        path={path}
        value={value}
        onChange={onChange}
        country={lists.draft?.[`${group}.country`] || ""}
        state={lists.draft?.[`${group}.state`] || ""}
        district={lists.draft?.[`${group}.district`] || ""}
      />
    );
  } else if (type === "pin") {
    const group = path.replace(/\.pin$/, "");
    control = (
      <PinSelect
        path={path}
        value={value}
        onChange={onChange}
        city={lists.draft?.[`${group}.city`] || ""}
        state={lists.draft?.[`${group}.state`] || ""}
        country={lists.draft?.[`${group}.country`] || ""}
        inputProps={inputProps}
      />
    );
  } else if (type === "country") {
    control = <NameSelect path={path} value={value} onChange={onChange} names={COUNTRY_NAMES} />;
  } else if (type === "state") {
    // address.state goes with address.country (permanentAddress likewise).
    const country = lists.draft?.[path.replace(/state$/, "country")] || "";
    const states = statesOf(country);
    control =
      country && !states.length ? (
        <input className="detail-input" value={value} onChange={(e) => onChange(path, e.target.value)} />
      ) : (
        <NameSelect
          path={path}
          value={value}
          onChange={onChange}
          names={states}
          empty={country ? "Select…" : "Pick a country first"}
          disabled={!country}
        />
      );
  } else if (type === "district" && (lists.draft?.[path.replace(/district$/, "country")] || "") !== "India") {
    // Districts are listed for India only; elsewhere it is typed in.
    control = <input className="detail-input" value={value} onChange={(e) => onChange(path, e.target.value)} />;
  } else if (type === "district") {
    // address.district goes with address.state, permanentAddress.district with permanentAddress.state.
    const state = lists.draft?.[path.replace(/district$/, "state")] || "";
    control = <DistrictSelect key={state} path={path} value={value} onChange={onChange} state={state} />;
  } else if (type === "salutation") {
    // Only the salutations that fit the picked gender (all when none picked).
    const choices = SALUTATIONS_BY_GENDER[lists.gender] || SALUTATIONS;
    control = (
      <select className="detail-input" value={value} onChange={(e) => onChange(path, e.target.value)}>
        <option value="">Select…</option>
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    );
  } else if (type === "department") {
    control = <DepartmentSelect path={path} value={value} onChange={onChange} departments={lists.departments} />;
  } else if (type === "designation") {
    control = <DesignationSelect path={path} value={value} onChange={onChange} designations={lists.designations || []} />;
  } else if (type === "subDepartment") {
    control = (
      <SubDepartmentSelect
        path={path}
        value={value}
        onChange={onChange}
        departments={lists.departments}
        department={lists.department}
      />
    );
  } else if (type === "select" || type === "yesno") {
    const choices = type === "yesno" ? ["Yes", "No"] : typeof options === "function" ? options() : options;
    control = (
      <select
        className="detail-input"
        value={value}
        disabled={locked}
        onChange={(e) => onChange(path, e.target.value)}
      >
        <option value="">Select…</option>
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    );
  } else if (type === "textarea") {
    control = (
      <textarea
        className="detail-input"
        rows={3}
        value={value}
        onChange={(e) => onChange(path, e.target.value)}
        {...inputProps}
      />
    );
  } else {
    control = (
      <input
        className="detail-input"
        type={type || "text"}
        value={value}
        disabled={type === "date" && locked}
        onChange={(e) => onChange(path, upper ? e.target.value.toUpperCase() : e.target.value)}
        {...inputProps}
      />
    );
  }

  return (
    <label className={`detail-row detail-row-edit${wide ? " detail-row-wide" : ""}`}>
      <span className="detail-label">
        {label}
        {field.required && <span className="field-required"> *</span>}
      </span>
      {control}
      {hint && <span className="ae-field-note">{hint}</span>}
    </label>
  );
}

// Documents uploaded in their own section (ID proofs, marksheets, bank passbook), so not
// listed under Documents.
const SECTION_DOCS = SECTIONS.flatMap((section) => [section, ...section.fields]).flatMap(({ doc, docs }) => docs || doc || []);

// Qualification: one row each, "passed [Yes / No], name, its uploads". fields
// come in pairs: the Yes / No, then the name that has the docs.
function Qualifications({ fields, draft, onChange, ...upload }) {
  return fields
    .filter((field) => field.docs)
    .map((name) => {
      const passed = fields[fields.indexOf(name) - 1];
      return (
        <div key={name.path} className="ae-grid ae-qual-row">
          {[passed, name].map((field) => (
            <Field key={field.path} field={field} value={draft[field.path]} onChange={onChange} lists={{ draft }} />
          ))}
          {name.docs.map((title) => (
            <div key={title} className="detail-row">
              <span className="detail-label">{title}</span>
              <RowUpload title={title} {...upload} />
            </div>
          ))}
        </div>
      );
    });
}

// Personal information > ID proofs, side by side on one row: "name [number] [upload]".
// Also Previous employment's old UAN / PF / ESIC (below: under the section's
// other fields, and no passport row).
function IdProofs({ fields, draft, onChange, below, ...upload }) {
  const row = ({ label, path, doc, upper, ...inputProps }) => (
    <div key={path} className="ae-id-row">
      <label className="detail-label" htmlFor={`ae-id-${path}`}>
        {label}
      </label>
      <input
        id={`ae-id-${path}`}
        className="detail-input"
        type="text"
        value={draft[path]}
        readOnly={notNeeded(path, draft)}
        onChange={(e) => onChange(path, upper ? e.target.value.toUpperCase() : e.target.value)}
        {...inputProps}
      />
      {doc && <RowUpload title={doc} {...upload} />}
    </div>
  );
  return (
    <div className={`ae-ids${below ? " ae-ids-below" : ""}`}>
      {fields.map(row)}
      {!below && draft["otherId.type"] === "Passport" && row({ label: "Passport no.", path: "otherId.number", upper: true })}
    </div>
  );
}

// Add Employee page, and the same form opened from an Employees card's Edit
// button: with `employee`, it starts from that record, keeps its code, saves
// with PUT and hands the saved record to onSaved (onCancel goes back).
export default function AddEmployee({ onNavigate, employee, onSaved, onCancel }) {
  const editing = Boolean(employee);
  const { can } = useAuth();
  // Reporting manager suggestions: active employees in the employee master.
  const [managerNames, setManagerNames] = useState([]);
  useEffect(() => {
    let cancelled = false;
    api
      .get("/employees")
      .then(({ data }) => {
        if (cancelled || !Array.isArray(data)) return;
        const names = data
          .filter(isActive)
          .map((e) => String(e.name || "").replace(/\s+/g, " ").trim().toUpperCase())
          .filter(Boolean);
        setManagerNames([...new Set(names)].sort());
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  // Pay version: a new employee starts on the latest; one saved before pay
  // versions shows the first (the one their pay is worked out with).
  const [draft, setDraft] = useState(() =>
    editing
      ? withStatutoryRule({ ...draftFrom(employee), payVersion: employee.payVersion || firstPayVersion() }, employee)
      : { ...emptyDraft(), payVersion: latestPayVersion() }
  );
  // Monthly CTC follows yearly / 12 until the admin types their own figure; a
  // saved figure that differs from yearly / 12 counts as typed.
  const [monthlyTyped, setMonthlyTyped] = useState(
    () => editing && employee.monthlyCtc !== Math.round((employee.yearlyCtc ?? 0) / 12)
  );
  // Whether the admin has chosen PF / ESIC themselves (a saved employee has);
  // ones the law does not fix and nobody chose go back to blank when the CTC changes.
  const [statutoryPicked, setStatutoryPicked] = useState(editing);
  // TDS check: previous job this year (Form 12B); touched = typed on this form.
  const [taxPrev, setTaxPrev] = useState({ gross: "", tds: "", touched: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(null); // the record of the last save
  // Bumped on Clear, so fields with their own state (the City dropdown) start over.
  const [formKey, setFormKey] = useState(0);
  // The Department tab's list, for the Department / Sub department dropdowns.
  const [departments, setDepartments] = useState([]);
  // The Designation page's list, for the Designation dropdown.
  const [designations, setDesignations] = useState([]);
  // Documents section: files saved on the server, and files picked that upload on save.
  const [savedDocs, setSavedDocs] = useState(() => employee?.documents || []);
  const [appLocked, setAppLocked] = useState(() => employee?.appLockedDocs || []);
  const [pendingDocs, setPendingDocs] = useState([]);
  // Family section: father, mother, spouse and children (FamilyMembers rows).
  const [family, setFamily] = useState(() => (editing ? familyFrom(employee.family) : emptyFamily()));
  // PF nominee section: its own list (PfNominees rows).
  const [nominees, setNominees] = useState(() => (editing ? nomineesFrom(employee.pfNominees) : []));
  const formRef = useRef(null);

  // First field the browser says is wrong inside `root`, if any.
  const firstInvalid = (root) => root?.querySelector("input:invalid, select:invalid, textarea:invalid");

  // Scrolls to `el` and shows the browser's message on it.
  function showInvalid(el) {
    el.scrollIntoView({ block: "center" });
    el.reportValidity();
  }

  // Enter in a field of a new employee must not save a half-filled form.
  function stopEnter(e) {
    if (!editing && e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type !== "file") e.preventDefault();
  }

  useEffect(() => {
    let cancelled = false;
    api
      .get("/departments")
      .then(({ data }) => !cancelled && setDepartments(data.departments || []))
      .catch(() => {});
    api
      .get("/designations")
      .then(({ data }) => !cancelled && setDesignations(data.designations || []))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function changeField(path, value) {
    if (path === "monthlyCtc") setMonthlyTyped(value !== "");
    if (path === "pfApplicable" || path === "esicApplicable") setStatutoryPicked(true);
    setDraft((prev) => {
      const next = { ...prev, [path]: value };
      // The sub department belongs to the department; a new department starts it over.
      if (path === "department" && value !== prev.department) next.subDepartment = "";
      // Salutation fills the gender; a gender that does not fit the salutation clears it.
      if (path === "salutation" && GENDER_OF_SALUTATION[value]) next.gender = GENDER_OF_SALUTATION[value];
      if (path === "gender" && value && !(SALUTATIONS_BY_GENDER[value] || []).includes(prev.salutation)) {
        next.salutation = "";
      }
      // Single: no marriage anniversary.
      if (path === "maritalStatus" && value === "Single") next.marriageAnniversary = "";
      if (path === "previousJob.uanAvailable" && value === "No") next["previousJob.uanNo"] = "";
      // A new city starts its PIN code over.
      for (const group of ["address", "permanentAddress"]) {
        if (path === `${group}.city` && value !== prev[`${group}.city`]) next[`${group}.pin`] = "";
      }
      // A new country starts its state and district over.
      for (const group of ["address", "permanentAddress"]) {
        if (path === `${group}.country` && value !== prev[`${group}.country`]) {
          next[`${group}.state`] = "";
          next[`${group}.district`] = "";
          next[`${group}.city`] = "";
        }
      }
      // A new state starts its district over (unless the district is in it).
      for (const group of ["address", "permanentAddress"]) {
        if (path === `${group}.state` && value !== prev[`${group}.state`]) {
          next[`${group}.city`] = "";
          if (!(DISTRICTS_BY_STATE[value] || []).includes(prev[`${group}.district`])) next[`${group}.district`] = "";
        }
      }
      if (path === "yearlyCtc" && !monthlyTyped) {
        const yearly = Number(value);
        next.monthlyCtc = value !== "" && yearly >= 0 ? String(Math.round(yearly / 12)) : "";
      }
      if (["monthlyCtc", "yearlyCtc", "state", "payVersion"].includes(path)) {
        const { fixed } = statutoryOf(next, editing ? employee : null);
        if (!statutoryPicked) for (const key of STATUTORY_PATHS) if (!(key in fixed)) next[key] = "";
        return { ...next, ...fixed };
      }
      return next;
    });
  }

  function clearForm() {
    setDraft({ ...emptyDraft(), payVersion: latestPayVersion() });
    setMonthlyTyped(false);
    setStatutoryPicked(false);
    setTaxPrev({ gross: "", tds: "", touched: false });
    setPendingDocs([]);
    setFamily(emptyFamily());
    setNominees([]);
    setError("");
    window.scrollTo(0, 0);
    setFormKey((key) => key + 1);
  }

  // The previous job typed in the TDS check goes to the employee's tax
  // declaration once the employee is saved. -> "" or why it did not.
  async function savePrevJob(code) {
    if (!taxPrev.touched) return "";
    try {
      await api.put("/tax/prev-employer", { employeeId: code, gross: Number(taxPrev.gross) || 0, tds: Number(taxPrev.tds) || 0 });
      return "";
    } catch (err) {
      return `Previous job (for TDS) not saved: ${err.response?.data?.message || err.message}`;
    }
  }

  async function submit(e) {
    e.preventDefault();
    // All fields are checked here (the form has noValidate).
    const bad = firstInvalid(formRef.current);
    if (bad) return showInvalid(bad);
    const kycMissing = missingKyc(savedDocs, pendingDocs);
    if (kycMissing.length) {
      setSaved(null);
      setError(`Upload the KYC documents first: ${kycMissing.join(", ")}`);
      document.getElementById("ae-documents")?.scrollIntoView({ block: "start" });
      return;
    }
    setSaving(true);
    setError("");
    setSaved(null);
    try {
      if (editing) {
        const { data } = await api.put(`/employees/${employee.employeeId}`, {
          ...toRecord(draft),
          family: familyRecord(family),
          pfNominees: nomineesRecord(nominees, employeeAddress)
        });
        const prevError = await savePrevJob(data.employeeId);
        if (prevError) {
          setError(`Details saved. ${prevError}`);
          window.scrollTo(0, 0);
          return;
        }
        setTaxPrev((p) => ({ ...p, touched: false }));
        const { uploaded, failed } = await uploadDocuments(data.employeeId, pendingDocs);
        data.documents = [...(data.documents || []), ...uploaded];
        if (failed.length) {
          // Keep the form open so the failed files can be tried again.
          setSavedDocs(data.documents);
          setPendingDocs((list) => list.filter((p) => failed.some((f) => f.startsWith(`${p.file.name}:`))));
          setError(`Details saved, but some documents did not upload: ${failed.join("; ")}`);
          window.scrollTo(0, 0);
          return;
        }
        onSaved(data);
        return;
      }
      const { data } = await api.post("/employees", {
        ...toRecord(draft),
        family: familyRecord(family),
        pfNominees: nomineesRecord(nominees, employeeAddress)
      });
      const prevError = await savePrevJob(data.employeeId);
      const { uploaded, failed } = await uploadDocuments(data.employeeId, pendingDocs);
      data.documents = [...(data.documents || []), ...uploaded]; // the joining form prints the photo
      setSaved(data);
      clearForm();
      const problems = [
        prevError ? `${prevError} (enter it on Income Tax > Tax Declarations)` : "",
        failed.length ? `some documents did not upload (add them from Edit): ${failed.join("; ")}` : ""
      ].filter(Boolean);
      if (problems.length) setError(`Employee saved, but ${problems.join("; ")}`);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      window.scrollTo(0, 0);
    } finally {
      setSaving(false);
    }
  }

  // A department with no sub departments leaves that field with nothing to
  // pick, so it counts as done.
  const pickedDepartment = departments.find((d) => d.name === draft.department);
  const subOptional = Boolean(draft.department) && (!pickedDepartment || !pickedDepartment.subDepartments.length);
  const sameAsCurrent = draft.permanentSameAsCurrent === "Yes";
  // PF / ESIC the law fixes for this draft, with the hint under each field.
  const legal = statutoryOf(draft, editing ? employee : null);
  const filledIn = (section) =>
    countedFields(section).filter(
      (field) =>
        (draft[field.path] ?? "").trim() ||
        (field.path === "subDepartment" && subOptional) ||
        notNeeded(field.path, draft) ||
        field.type === "checkbox" || // a tick box is an answer either way
        (field.permanent && sameAsCurrent) // copied from the current address
    ).length;
  const filled = SECTIONS.reduce((sum, section) => sum + filledIn(section), 0);
  // The employee's current address on one line, for PF nominees living there too.
  const employeeAddress = ["line", "city", "district", "state", "pin", "country"]
    .map((key) => draft[`address.${key}`].trim())
    .filter(Boolean)
    .join(", ");

  // What every RowUpload on this page needs.
  const uploadProps = {
    employeeId: employee?.employeeId,
    saved: savedDocs,
    onSavedChange: setSavedDocs,
    pending: pendingDocs,
    onPendingChange: setPendingDocs
  };

  return (
    <form className="ae" onSubmit={submit} onKeyDown={stopEnter} noValidate ref={formRef}>
      <datalist id="reporting-managers">
        {managerNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className="page-header">
        <div>
          <h1 className="page-title">{editing ? `Edit ${employee.name}` : "Add Employee"}</h1>
          <p className="page-subtitle">
            {editing
              ? `Employee ${employee.employeeId}. Change any detail and save; the salary split is worked out again.`
              : "New joiner's details, as on the HR joining sheet. Only employee code and name are required."}
          </p>
        </div>
      </div>

      {saved && (
        <div className="detail-banner" role="status">
          <span>
            Employee {saved.employeeId} ({saved.name}) saved.
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (!printJoiningForm(saved, { seeSalary: can("employees.salary") })) setError("Allow pop-ups for this site to print the joining form.");
            }}
          >
            Print joining form
          </button>
          <button type="button" className="btn" onClick={() => onNavigate("employees")}>
            View in Employees
          </button>
        </div>
      )}
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}

      {!editing && <BulkEmployeeUpload fields={FIELDS} departments={departments} onNavigate={onNavigate} />}

      <datalist id="add-emp-relations">
        {RELATIONS.map((relation) => (
          <option key={relation} value={relation} />
        ))}
      </datalist>

      <div className="ae-sections" key={formKey}>
        {STEPS.map((id, i) => {
          if (id === "family") {
            return (
              <section key={id} id="ae-family" className="card ae-card">
                <header className="ae-card-head">
                  <span className="ae-card-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <h2 className="ae-card-title">Family (ESIC)</h2>
                    <p className="ae-card-note">Father, mother, wife / husband and children, their Aadhaar, and whom ESIC covers.</p>
                  </div>
                </header>
                <FamilyMembers
                  rows={family}
                  onChange={setFamily}
                  esicApplicable={draft.esicApplicable}
                  employeeId={employee?.employeeId}
                  savedDocs={savedDocs}
                  onSavedDocsChange={setSavedDocs}
                  pendingDocs={pendingDocs}
                  onPendingDocsChange={setPendingDocs}
                />
              </section>
            );
          }
          if (id === "nominee") {
            return (
              <section key={id} id="ae-nominee" className="card ae-card">
                <header className="ae-card-head">
                  <span className="ae-card-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <h2 className="ae-card-title">PF nominee</h2>
                    <p className="ae-card-note">Who gets the PF if the employee dies, their share, and their bank details.</p>
                  </div>
                </header>
                <PfNominees
                  nominees={nominees}
                  onChange={setNominees}
                  family={family}
                  pfApplicable={draft.pfApplicable}
                  employeeAddress={employeeAddress}
                />
              </section>
            );
          }
          if (id === "documents") return null; // below, always last
          const section = SECTIONS.find((s) => s.id === id);
          return (
            <section key={section.id} id={`ae-${section.id}`} className="card ae-card">
              <header className="ae-card-head">
                <span className="ae-card-num" aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  <h2 className="ae-card-title">{section.title}</h2>
                  <p className="ae-card-note">{section.note}</p>
                </div>
              </header>
              {section.id === "personal" && (
                <IdProofs
                  fields={section.fields.filter((field) => field.doc)}
                  draft={draft}
                  onChange={changeField}
                  {...uploadProps}
                />
              )}
              {section.id === "qualification" && (
                <Qualifications fields={section.fields} draft={draft} onChange={changeField} {...uploadProps} />
              )}
              {section.id !== "qualification" && <div className="ae-grid">
                {visibleFields(section).filter((field) => !field.doc && !(field.permanent && sameAsCurrent)).map((field) => (
                  <Field
                    key={field.path}
                    field={field}
                    value={draft[field.path]}
                    onChange={changeField}
                    lists={{ departments, designations, department: draft.department, subOptional, gender: draft.gender, draft }}
                    locked={
                      (editing && field.path === "employeeId") ||
                      notNeeded(field.path, draft) ||
                      field.path in legal.fixed
                    }
                    hint={legal.hints[field.path]}
                  />
                ))}
              </div>}
              {section.id === "previous" &&
                section.fields.flatMap((field) => field.docs || []).map((title) => (
                  <div key={title} className="ae-section-doc">
                    <span className="detail-label">{title}</span>
                    <RowUpload title={title} {...uploadProps} />
                  </div>
                ))}
              {section.id === "previous" && (
                <IdProofs
                  below
                  fields={section.fields.filter((field) => field.doc)}
                  draft={draft}
                  onChange={changeField}
                  {...uploadProps}
                />
              )}
              {section.doc && (
                <div className="ae-section-doc">
                  <span className="detail-label">{section.doc}</span>
                  <RowUpload title={section.doc} {...uploadProps} />
                </div>
              )}
              {section.id === "pay" && <SalaryBreakdown draft={draft} />}
              {section.id === "pay" && <TdsCheck draft={draft} code={editing ? employee.employeeId : ""} prev={taxPrev} onPrev={setTaxPrev} />}
              {/* Fill the emergency contact from someone in the Family section. */}
              {section.id === "emergency" && family.some((m) => m.name.trim()) && (
                <div className="ae-nominee-add ae-emergency-pick">
                  {family
                    .filter((m) => m.name.trim())
                    .map((m) => (
                      <button
                        key={`${m.relation}-${m.name}`}
                        type="button"
                        className="btn"
                        onClick={() => {
                          changeField("emergencyContact.name", m.name.trim());
                          changeField("emergencyContact.relation", m.relation === "Child" ? "" : m.relation);
                        }}
                      >
                        Use {m.name.trim()} ({m.relation === "Spouse" ? "wife / husband" : m.relation.toLowerCase()})
                      </button>
                    ))}
                </div>
              )}
            </section>
          );
        })}
        <section id="ae-documents" className="card ae-card">
          <header className="ae-card-head">
            <span className="ae-card-num" aria-hidden="true">
              {STEPS.length}
            </span>
            <div>
              <h2 className="ae-card-title">Documents</h2>
              <p className="ae-card-note">Photo and other papers. ID proofs, marksheets and the bank passbook are uploaded in their own sections above.</p>
            </div>
          </header>
          <EmployeeDocuments
            elsewhere={[...SECTION_DOCS, ...family.map(aadhaarTitle)]}
            employeeId={employee?.employeeId}
            employeeCode={draft.employeeId.trim()}
            employeeName={draft.name}
            saved={savedDocs}
            onSavedChange={setSavedDocs}
            pending={pendingDocs}
            onPendingChange={setPendingDocs}
            appLocked={appLocked}
            onAppLockedChange={setAppLocked}
          />
        </section>
      </div>

      {/* Always in reach while scrolling the long form. */}
      <div className="ae-bar">
        <div className="ae-progress">
          <span className="ae-progress-text">
            {filled} of {SHOWN_COUNT} fields filled
          </span>
          <span className="ae-progress-track" aria-hidden="true">
            <span className="ae-progress-fill" style={{ width: `${(filled / SHOWN_COUNT) * 100}%` }} />
          </span>
        </div>
        <div className="ae-bar-actions">
          <button
            type="button"
            className="btn"
            onClick={editing ? onCancel : clearForm}
            disabled={saving}
          >
            {editing ? "Cancel" : "Clear"}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving && <span className="spinner" aria-hidden="true" />}
            {saving ? "Saving…" : editing ? "Save changes" : "Save employee"}
          </button>
        </div>
      </div>
    </form>
  );
}
