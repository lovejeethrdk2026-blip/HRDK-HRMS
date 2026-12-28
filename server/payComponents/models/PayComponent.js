import mongoose from "mongoose";

// Add-on / Less-on (HR meeting, 2026-12-28): pay HR adds to or takes off the
// Attendance Register salary. A component is the kind (code + name); an amount
// gives it to one employee for one month or every month.
const payComponentSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    type: { type: String, enum: ["addon", "lesson"], required: true },
    // Off = not offered for new amounts; amounts already given still count.
    active: { type: Boolean, default: true },
    standard: { type: Boolean, default: false } // HR's starting list: cannot be deleted
  },
  { timestamps: true, collection: "pay_components" }
);

export const PayComponent = mongoose.model("PayComponent", payComponentSchema);

// employeeId is the COSEC ID, months are "YYYY-MM", amount whole rupees a
// month. to "" = every month until HR stops it.
const payComponentAmountSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    code: { type: String, required: true },
    amount: { type: Number, required: true, min: 1 },
    from: { type: String, required: true },
    to: { type: String, default: "" },
    note: { type: String, default: "" },
    by: { type: String, default: "" } // user name of the last change
  },
  { timestamps: true, collection: "pay_component_amounts" }
);
payComponentAmountSchema.index({ employeeId: 1, code: 1, from: 1 });

export const PayComponentAmount = mongoose.model("PayComponentAmount", payComponentAmountSchema);

export const STANDARD_COMPONENTS = [
  { code: "CONVEYANCE", name: "Conveyance Allowance", type: "addon" },
  { code: "BONUS", name: "Bonus", type: "addon" },
  { code: "ARREAR", name: "Arrear", type: "addon" },
  { code: "STIPEND", name: "Stipend", type: "addon" },
  { code: "OTHER_EARNINGS", name: "Other Earnings", type: "addon" },
  { code: "ADVANCE_RECOVERY", name: "Advance Salary Recovery", type: "lesson" },
  { code: "NOTICE_RECOVERY", name: "Notice Period Recovery", type: "lesson" },
  { code: "OTHER_DEDUCTIONS", name: "Other Deductions", type: "lesson" }
];
