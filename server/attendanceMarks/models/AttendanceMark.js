import mongoose from "mongoose";

// Attendance Register marks picked by hand (P, H/D, OT, A or a leave type code
// such as CL), one per employee per day. Only hand picks are stored: a day
// nobody marked keeps its automatic mark (punch = P, no punch = A, Leave page
// leave, weekly off, holiday), worked out again each time the register opens.
// mark "" = the automatic mark was cleared by hand (no mark, unpaid).
// employeeId is the COSEC ID (profile Initials No.); date is "YYYY-MM-DD" so it
// sorts and matches a month as text with no timezone shifting.
const attendanceMarkSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    date: { type: String, required: true },
    mark: { type: String, default: "" },
    by: { type: String, default: "" } // user name of the last change
  },
  { timestamps: true, collection: "attendance_marks" }
);
attendanceMarkSchema.index({ employeeId: 1, date: 1 }, { unique: true });
attendanceMarkSchema.index({ date: 1 });

export const AttendanceMark = mongoose.model("AttendanceMark", attendanceMarkSchema);

// Marks that are not leave. Any other mark is a leave type code, taken from
// that employee's leave balance (server/leave/leaveDays.js registerLeaveUse).
// OT = overtime day: present, paid double (HR, 2026-12-26).
export const FIXED_MARKS = ["P", "H/D", "OT", "A"];

// A closed month (Attendance Register "Close month"): its marks are locked
// until an admin reopens it. month is "YYYY-MM". No document = open.
const attendanceMonthSchema = new mongoose.Schema(
  {
    month: { type: String, required: true, unique: true },
    closed: { type: Boolean, default: false },
    closedBy: { type: String, default: "" },
    closedAt: { type: Date, default: null },
    reopenedBy: { type: String, default: "" },
    reopenedAt: { type: Date, default: null }
  },
  { timestamps: true, collection: "attendance_months" }
);

export const AttendanceMonth = mongoose.model("AttendanceMonth", attendanceMonthSchema);

// OT days HR typed in the month sheet's OT column (Upload month sheet) on top
// of the ones the day marks give: extra paid days not tied to a date.
// employeeId is the COSEC ID, month "YYYY-MM", in half days; 0 = none.
const attendanceOtSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    month: { type: String, required: true },
    days: { type: Number, required: true, min: 0 },
    by: { type: String, default: "" } // user name of the last change
  },
  { timestamps: true, collection: "attendance_ot" }
);
attendanceOtSchema.index({ month: 1, employeeId: 1 }, { unique: true });

export const AttendanceOt = mongoose.model("AttendanceOt", attendanceOtSchema);

// Incentive of one employee for one month (Attendance Register > Month
// summary), typed by HR and added to the net salary. No PF or ESIC is cut on it
// (HR, 2026-12-28). employeeId is the COSEC ID, month "YYYY-MM", whole rupees.
const attendanceIncentiveSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    month: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    by: { type: String, default: "" } // user name of the last change
  },
  { timestamps: true, collection: "attendance_incentives" }
);
attendanceIncentiveSchema.index({ month: 1, employeeId: 1 }, { unique: true });

export const AttendanceIncentive = mongoose.model("AttendanceIncentive", attendanceIncentiveSchema);
