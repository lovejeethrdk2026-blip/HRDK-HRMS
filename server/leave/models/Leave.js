import mongoose from "mongoose";

// Leave management (Leave page). Employees are the COSEC master's
// (dailyRegister/models/Employee.js), keyed by employeeId, the same ID the
// Daily Register shows. Dates are "YYYY-MM-DD" strings, so they compare and
// sort as text with no timezone shifting.

const text = { type: String, default: "" };

// A kind of leave and how many days a year everyone gets by default (Leave >
// Leave Types; Employee Leave Setup sets an employee's own days).
// yearlyDays 0 on an unpaid type means no limit (e.g. LWP).
const leaveTypeSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true }, // "CL"
    name: { type: String, required: true }, // "Casual Leave"
    yearlyDays: { type: Number, default: 0 },
    paid: { type: Boolean, default: true }, // payShare > 0
    // Share of a day's salary paid for a day of this leave: 1, 0.5 or 0.
    // Missing on types from before 2026-12-02: paid ? 1 : 0.
    payShare: { type: Number },
    // An Attendance Mark button in the Attendance Register. Missing: paid types yes.
    inRegister: { type: Boolean },
    active: { type: Boolean, default: true }
  },
  { timestamps: true, collection: "leave_types" }
);

// One leave application, applied by an HR user for an employee.
const leaveApplicationSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    name: text,
    department: text,
    section: text,
    type: { type: String, required: true }, // leave type code
    fromDate: { type: String, required: true },
    toDate: { type: String, required: true },
    halfDay: { type: Boolean, default: false },
    days: { type: Number, required: true }, // Sundays not counted; 0.5 for a half day
    reason: text,
    status: { type: String, enum: ["Pending", "Approved", "Rejected", "Cancelled"], default: "Pending" },
    appliedBy: text, // username
    decidedBy: text,
    decidedAt: { type: Date, default: null },
    remarks: text
  },
  { timestamps: true, collection: "leave_applications" }
);
leaveApplicationSchema.index({ employeeId: 1, fromDate: 1 });
leaveApplicationSchema.index({ status: 1, fromDate: 1, toDate: 1 });

// Extra (or fewer) days of one type for one employee in one financial year,
// e.g. Privilege Leave carried forward: +6. Leave > Balances > Adjust.
const leaveAdjustmentSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    fy: { type: Number, required: true }, // 2026 = April 2026 .. March 2027
    type: { type: String, required: true },
    days: { type: Number, default: 0 },
    note: text,
    updatedBy: text
  },
  { timestamps: true, collection: "leave_adjustments" }
);
leaveAdjustmentSchema.index({ employeeId: 1, fy: 1, type: 1 }, { unique: true });

// One employee's own days a year of one type, in place of the type's default,
// every financial year (Leave > Employee Leave Setup). 0 = this employee does
// not get that leave. No row = the type's default.
const leaveQuotaSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    type: { type: String, required: true },
    days: { type: Number, required: true },
    updatedBy: text
  },
  { timestamps: true, collection: "leave_quotas" }
);
leaveQuotaSchema.index({ employeeId: 1, type: 1 }, { unique: true });

export const LeaveType = mongoose.model("LeaveType", leaveTypeSchema);
export const LeaveApplication = mongoose.model("LeaveApplication", leaveApplicationSchema);
export const LeaveAdjustment = mongoose.model("LeaveAdjustment", leaveAdjustmentSchema);
export const LeaveQuota = mongoose.model("LeaveQuota", leaveQuotaSchema);

// Built-in leave types: always there; HR only sets how many days a year each
// one gives (Leave > Leave types). HR can add more types beside these.
// Created the first time the Leave page asks. CL (Casual Leave) and LWP
// (Leave Without Pay) were built in too until 2027-01-02, when HR had them
// removed: HR can add either again as a type of its own (an unpaid type
// coded LWP still has no yearly limit).
export const DEFAULT_LEAVE_TYPES = [
  { code: "PL", name: "Privilege Leave", yearlyDays: 15, paid: true },
  { code: "SL", name: "Sick Leave", yearlyDays: 7, paid: true }
];
export const FIXED_LEAVE_CODES = DEFAULT_LEAVE_TYPES.map((t) => t.code);
