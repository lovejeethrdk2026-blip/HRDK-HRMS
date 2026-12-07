import express from "express";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import Employee from "../dailyRegister/models/Employee.js";
import { LeaveType } from "../leave/models/Leave.js";
import { checkRegisterLeave } from "../leave/leave.controller.js";
import User from "../users/models/User.js";
import { AttendanceMark, AttendanceMonth, FIXED_MARKS } from "./models/AttendanceMark.js";

// Attendance Register marks, saved (models/AttendanceMark.js):
//   GET  /api/attendance-marks?month=YYYY-MM      the month's hand-picked marks + whether it is closed
//   PUT  /api/attendance-marks                    { employeeId, date, mark } saves one mark
//   POST /api/attendance-marks/months/:month/close    locks the month's marks
//   POST /api/attendance-marks/months/:month/reopen   admin only: unlocks it again
// A user with Daily Register departments (Users page) sees and marks only
// those employees (registerScope.js).
// A leave mark (PL, CL ...) is taken from the employee's leave balance for
// the financial year of its date (Leave Balances, the employee app, F&F); it
// is refused when less than 1 day is left (leave.controller.js checkRegisterLeave).

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^(\d{4}-(0[1-9]|1[0-2]))-(0[1-9]|[12]\d|3[01])$/;

// Signed-in users whose role has one of these permissions (admins always do).
const allowed =
  (...keys) =>
  async (req, res, next) => {
    try {
      const { permissions } = await accessFor(req.session.role);
      if (keys.some((key) => permissions.includes(key))) return next();
      res.status(403).json({ message: "You are not allowed to do this" });
    } catch (error) {
      next(error);
    }
  };

const userName = async (req) => (await User.findById(req.session.userId, { username: 1 }).lean())?.username || "";

// "2026-02-30" is not a day.
function realDate(date) {
  const match = DATE.exec(date);
  if (!match) return false;
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
}

// What the register needs to know about a month: open, or closed by whom and when.
const monthState = (month, doc) => ({
  month,
  closed: Boolean(doc?.closed),
  closedBy: doc?.closedBy || "",
  closedAt: doc?.closedAt || null,
  reopenedBy: doc?.reopenedBy || "",
  reopenedAt: doc?.reopenedAt || null
});

const toMark = (doc) => ({ employeeId: doc.employeeId, date: doc.date, mark: doc.mark, by: doc.by, at: doc.updatedAt });

const router = express.Router();
router.use(isLoggedIn);

router.get("/", allowed("attendance.view"), async (req, res, next) => {
  try {
    const month = String(req.query.month ?? "");
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    const scope = await registerScope(req);
    const filter = { date: { $regex: `^${month}-` }, ...(scope && { employeeId: { $in: scope.ids } }) };
    const [marks, state] = await Promise.all([
      AttendanceMark.find(filter, { _id: 0, employeeId: 1, date: 1, mark: 1, by: 1, updatedAt: 1 }).lean(),
      AttendanceMonth.findOne({ month }).lean()
    ]);
    res.json({ month: monthState(month, state), marks: marks.map(toMark) });
  } catch (error) {
    next(error);
  }
});

router.put("/", allowed("attendance.mark"), async (req, res, next) => {
  try {
    const employeeId = String(req.body?.employeeId ?? "").trim();
    const date = String(req.body?.date ?? "").trim();
    const mark = String(req.body?.mark ?? "").trim();
    if (!employeeId) return res.status(400).json({ message: "Which employee?" });
    if (!realDate(date)) return res.status(400).json({ message: "Pick a date (YYYY-MM-DD)" });

    if (mark && !FIXED_MARKS.includes(mark) && !(await LeaveType.exists({ code: mark, active: { $ne: false } }))) {
      return res.status(400).json({ message: `${mark} is not an attendance mark or a leave type in use` });
    }
    const scope = await registerScope(req);
    if (scope ? !scope.ids.includes(employeeId) : !(await Employee.exists({ employeeId }))) {
      return res.status(scope ? 403 : 404).json({ message: scope ? "This employee is not in your department" : "Employee not found" });
    }
    const month = date.slice(0, 7);
    const state = await AttendanceMonth.findOne({ month }, { closed: 1, closedBy: 1 }).lean();
    if (state?.closed) {
      return res.status(409).json({ message: `${month} is closed${state.closedBy ? ` by ${state.closedBy}` : ""}. An admin must reopen it to change marks.` });
    }
    if (mark && !FIXED_MARKS.includes(mark)) {
      try {
        await checkRegisterLeave(employeeId, date, mark);
      } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        throw error;
      }
    }

    const doc = await AttendanceMark.findOneAndUpdate(
      { employeeId, date },
      { $set: { mark, by: await userName(req) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json(toMark(doc));
  } catch (error) {
    next(error);
  }
});

router.post("/months/:month/close", allowed("attendance.close"), async (req, res, next) => {
  try {
    const { month } = req.params;
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    const doc = await AttendanceMonth.findOneAndUpdate(
      { month },
      { $set: { closed: true, closedBy: await userName(req), closedAt: new Date() } },
      { upsert: true, new: true }
    ).lean();
    res.json(monthState(month, doc));
  } catch (error) {
    next(error);
  }
});

router.post("/months/:month/reopen", async (req, res, next) => {
  try {
    if (req.session.role !== "admin") return res.status(403).json({ message: "Only an admin can reopen a closed month" });
    const { month } = req.params;
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    const doc = await AttendanceMonth.findOneAndUpdate(
      { month },
      { $set: { closed: false, reopenedBy: await userName(req), reopenedAt: new Date() } },
      { upsert: true, new: true }
    ).lean();
    res.json(monthState(month, doc));
  } catch (error) {
    next(error);
  }
});

export default router;
