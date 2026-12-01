import mongoose from "mongoose";

// Income Tax: what one employee declared for one financial year (Form 12BB
// details) and HR's check of each proof. Entered by HR on Income Tax >
// Declarations (later also from the employee app). employeeId is the COSEC /
// Matrix ID (BC365 Initials No.), as on the Pay Sheet rows and loans.

const text = { type: String, default: "" };
const amount = { type: Number, default: 0, min: 0 };

const itemSchema = new mongoose.Schema(
  {
    section: { type: String, required: true }, // key from SECTIONS (taxRules.js)
    item: text, // what it is: "LIC policy 12345", "Rent, Jan-Mar"
    declared: amount,
    proof: amount, // amount the proof shows
    // Declared: no proof yet; Submitted: proof given, not checked;
    // Verified: HR checked, proof amount counts; Rejected: counts nothing.
    status: { type: String, enum: ["Declared", "Submitted", "Verified", "Rejected"], default: "Declared" },
    note: text, // HR's note; for Rejected, the reason the employee sees in the app
    // Proof file the employee uploaded from the app: one of their documents
    // (EmployeeProfile.documents id; Google Drive or server/uploads).
    proofFile: text,
    proofName: text, // name it was uploaded with
    submittedAt: { type: Date, default: null },
    by: text // "app" (employee) or "hr"
  },
  { _id: true }
);

const taxDeclarationSchema = new mongoose.Schema(
  {
    fy: { type: String, required: true }, // "2026-27"
    employeeId: { type: String, required: true },
    code: text, // EMP_00012 on the employee master, when there is one
    name: text,
    regime: { type: String, enum: ["", "new", "old"], default: "" }, // "" = not chosen: new regime
    dob: text, // "DD-MM-YYYY": senior-citizen slabs (old regime) and limits
    metro: { type: String, enum: ["", "Yes", "No"], default: "" }, // rented house in a metro city (HRA 50%)
    parentsSenior: { type: Boolean, default: false }, // 80D parents limit
    landlordName: text,
    landlordPan: text,
    // Joined this year: salary, PT and TDS of the previous employer (Form 12B).
    prevEmployer: { name: text, gross: amount, pt: amount, tds: amount },
    otherIncome: amount, // other income the employee asked to be taxed here
    extraPay: amount, // bonus / incentive still expected this year (not projected from BC365)
    items: { type: [itemSchema], default: [] },
    remarks: text,
    // HR locks a declaration when it is final: the employee app can then only
    // look at it.
    locked: { type: Boolean, default: false },
    updatedBy: text, // HR username, or "employee app"
    appUpdatedAt: { type: Date, default: null } // last change from the employee app
  },
  { timestamps: true, collection: "tax_declarations" }
);
taxDeclarationSchema.index({ fy: 1, employeeId: 1 }, { unique: true });

export const TaxDeclaration = mongoose.model("TaxDeclaration", taxDeclarationSchema);
