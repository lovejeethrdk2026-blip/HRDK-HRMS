import express from "express";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import Employee from "../dailyRegister/models/Employee.js";
import { LeaveType } from "../leave/models/Leave.js";
import { checkRegisterLeave } from "../leave/leave.controller.js";
import User from "../users/models/User.js";
import { AttendanceIncentive, AttendanceMark, AttendanceMonth, AttendanceOt, FIXED_MARKS } from "./models/AttendanceMark.js";
import { savedSalaryBlocks } from "../salary/models/SavedSalary.js";

// Attendance Register marks, saved (models/AttendanceMark.js):
//   GET  /api/attendance-marks?month=YYYY-MM      the month's hand-picked marks, OT days from the sheet + whether it is closed
//   PUT  /api/attendance-marks                    { employeeId, date, mark } saves one mark
//   PUT  /api/attendance-marks/bulk               { items: [...] } saves many (month sheet upload)
//   PUT  /api/attendance-marks/ot/bulk            { month, items: [{ employeeId, days }] } OT days typed in the sheet's OT column
//   GET  /api/attendance-marks/incentives?month=YYYY-MM   each employee's incentive for the month
//   PUT  /api/attendance-marks/incentives         { employeeId, month, amount } saves one (0 = none)
//   PUT  /api/attendance-marks/incentives/bulk    { month, items: [{ employeeId, amount }] } saves many (Upload incentives)
//   POST /api/attendance-marks/months/:month/close    locks the month's marks and incentives
//   POST /api/attendance-marks/months/:month/reopen   admin only: unlocks it again (not once its salary is saved)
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
    const [marks, state, ot] = await Promise.all([
      AttendanceMark.find(filter, { _id: 0, employeeId: 1, date: 1, mark: 1, by: 1, updatedAt: 1 }).lean(),
      AttendanceMonth.findOne({ month }).lean(),
      AttendanceOt.find({ month, days: { $gt: 0 }, ...(scope && { employeeId: { $in: scope.ids } }) }, { _id: 0, employeeId: 1, days: 1, by: 1 }).lean()
    ]);
    res.json({ month: monthState(month, state), marks: marks.map(toMark), ot });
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

// PUT /api/attendance-marks/bulk { items: [{ employeeId, date, mark }] } -- many
// marks at once (Attendance Register > Upload month sheet), at most 1000 a
// call. Same rules as one mark: the user's departments, an open month, a mark
// or a leave type in use, and a leave mark needs 1 day left. A mark that
// cannot be saved is reported, the rest are saved:
// -> { saved, failed: [{ employeeId, date, mark, message }] }.
router.put("/bulk", allowed("attendance.mark"), async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ message: "Nothing to save" });
    if (items.length > 1000) return res.status(400).json({ message: "At most 1000 marks at once" });

    const [scope, leaveCodes, closedMonths, by] = await Promise.all([
      registerScope(req),
      LeaveType.distinct("code", { active: { $ne: false } }),
      AttendanceMonth.distinct("month", { closed: true }),
      userName(req)
    ]);
    const wantedIds = [...new Set(items.map((item) => String(item?.employeeId ?? "").trim()).filter(Boolean))];
    const known = new Set(
      scope ? scope.ids : (await Employee.distinct("employeeId", { employeeId: { $in: wantedIds } })).map(String)
    );

    const failed = [];
    const plain = []; // P, H/D, OT, A or cleared
    const leave = []; // a leave type code: checked against the balance one by one
    const seen = new Set();
    for (const item of items) {
      const row = {
        employeeId: String(item?.employeeId ?? "").trim(),
        date: String(item?.date ?? "").trim(),
        mark: String(item?.mark ?? "").trim()
      };
      const refuse = (message) => failed.push({ ...row, message });
      if (!row.employeeId) refuse("No employee ID");
      else if (!realDate(row.date)) refuse("Not a date (YYYY-MM-DD)");
      else if (seen.has(`${row.employeeId}|${row.date}`)) refuse("This day is in the upload twice");
      else if (!known.has(row.employeeId)) refuse(scope ? "This employee is not in your department" : "Employee not found");
      else if (closedMonths.includes(row.date.slice(0, 7))) refuse(`${row.date.slice(0, 7)} is closed`);
      else if (row.mark && !FIXED_MARKS.includes(row.mark) && !leaveCodes.includes(row.mark)) {
        refuse(`${row.mark} is not an attendance mark or a leave type in use`);
      } else {
        seen.add(`${row.employeeId}|${row.date}`);
        (row.mark && !FIXED_MARKS.includes(row.mark) ? leave : plain).push(row);
      }
    }

    const save = ({ employeeId, date, mark }) => ({
      updateOne: { filter: { employeeId, date }, update: { $set: { mark, by } }, upsert: true }
    });
    // Plain marks first: one that replaces a leave mark gives that day back.
    if (plain.length) await AttendanceMark.bulkWrite(plain.map(save), { ordered: false });
    let saved = plain.length;
    // Oldest first, each saved before the next is checked, so the balance
    // counts the days this upload has already taken.
    leave.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const row of leave) {
      try {
        await checkRegisterLeave(row.employeeId, row.date, row.mark);
        await AttendanceMark.bulkWrite([save(row)]);
        saved += 1;
      } catch (error) {
        if (!error.status) throw error;
        failed.push({ ...row, message: error.message });
      }
    }
    res.json({ saved, failed });
  } catch (error) {
    next(error);
  }
});

// OT days on top of the day marks' (Upload month sheet, OT column), at most
// 1000 a call. days replaces what was saved; 0 removes it.
// -> { saved, failed: [{ employeeId, message }] }.
router.put("/ot/bulk", allowed("attendance.mark"), async (req, res, next) => {
  try {
    const month = String(req.body?.month ?? "").trim();
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    if (!items.length) return res.status(400).json({ message: "Nothing to save" });
    if (items.length > 1000) return res.status(400).json({ message: "At most 1000 employees at once" });
    const state = await AttendanceMonth.findOne({ month }, { closed: 1, closedBy: 1 }).lean();
    if (state?.closed) {
      return res.status(409).json({ message: `${month} is closed${state.closedBy ? ` by ${state.closedBy}` : ""}. An admin must reopen it to change OT.` });
    }
    const rows = items.map((item) => ({ employeeId: String(item?.employeeId ?? "").trim(), days: item?.days }));
    const [scope, by] = await Promise.all([registerScope(req), userName(req)]);
    const known = new Set(
      scope ? scope.ids : (await Employee.distinct("employeeId", { employeeId: { $in: rows.map((r) => r.employeeId) } })).map(String)
    );
    const failed = [];
    const good = new Map();
    for (const { employeeId, days } of rows) {
      const refuse = (message) => failed.push({ employeeId, message });
      if (good.has(employeeId)) refuse("In the upload twice");
      else if (!known.has(employeeId)) refuse(scope ? "This employee is not in your department" : "Employee not found");
      else if (!Number.isInteger(days * 2) || days < 0 || days > 31) refuse("OT must be 0 to 31 days");
      else good.set(employeeId, days);
    }
    if (good.size) {
      await AttendanceOt.bulkWrite(
        [...good].map(([employeeId, days]) => ({ updateOne: { filter: { employeeId, month }, update: { $set: { days, by } }, upsert: true } })),
        { ordered: false }
      );
    }
    res.json({ saved: good.size, failed });
  } catch (error) {
    next(error);
  }
});

// Incentives are pay: only for users who may see salary, and only those who may
// also mark attendance can change them. A closed month's are locked.
const toIncentive = (doc) => ({ employeeId: doc.employeeId, amount: doc.amount, by: doc.by, at: doc.updatedAt });
const MAX_INCENTIVE = 1000000;

router.get("/incentives", allowed("employees.salary"), async (req, res, next) => {
  try {
    const month = String(req.query.month ?? "");
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    const scope = await registerScope(req);
    const docs = await AttendanceIncentive.find({ month, ...(scope && { employeeId: { $in: scope.ids } }) }).lean();
    res.json({ month, incentives: docs.map(toIncentive) });
  } catch (error) {
    next(error);
  }
});

router.put("/incentives", allowed("employees.salary"), allowed("attendance.mark"), async (req, res, next) => {
  try {
    const employeeId = String(req.body?.employeeId ?? "").trim();
    const month = String(req.body?.month ?? "").trim();
    const amount = req.body?.amount;
    if (!employeeId) return res.status(400).json({ message: "Which employee?" });
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    if (!Number.isInteger(amount) || amount < 0 || amount > MAX_INCENTIVE) {
      return res.status(400).json({ message: `Incentive must be a whole number from 0 to ${MAX_INCENTIVE.toLocaleString("en-IN")}` });
    }
    const scope = await registerScope(req);
    if (scope ? !scope.ids.includes(employeeId) : !(await Employee.exists({ employeeId }))) {
      return res.status(scope ? 403 : 404).json({ message: scope ? "This employee is not in your department" : "Employee not found" });
    }
    const state = await AttendanceMonth.findOne({ month }, { closed: 1, closedBy: 1 }).lean();
    if (state?.closed) {
      return res.status(409).json({ message: `${month} is closed${state.closedBy ? ` by ${state.closedBy}` : ""}. An admin must reopen it to change incentives.` });
    }
    const doc = await AttendanceIncentive.findOneAndUpdate(
      { employeeId, month },
      { $set: { amount, by: await userName(req) } },
      { upsert: true, new: true }
    ).lean();
    res.json(toIncentive(doc));
  } catch (error) {
    next(error);
  }
});

// Upload incentives: at most 1000 a call, same rules as one. A row that cannot
// be saved is reported, the rest are saved: -> { saved, failed: [{ employeeId, message }] }.
router.put("/incentives/bulk", allowed("employees.salary"), allowed("attendance.mark"), async (req, res, next) => {
  try {
    const month = String(req.body?.month ?? "").trim();
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!MONTH.test(month)) return res.status(400).json({ message: "Pick a month (YYYY-MM)" });
    if (!items.length) return res.status(400).json({ message: "Nothing to save" });
    if (items.length > 1000) return res.status(400).json({ message: "At most 1000 incentives at once" });
    const state = await AttendanceMonth.findOne({ month }, { closed: 1, closedBy: 1 }).lean();
    if (state?.closed) {
      return res.status(409).json({ message: `${month} is closed${state.closedBy ? ` by ${state.closedBy}` : ""}. An admin must reopen it to change incentives.` });
    }
    const rows = items.map((item) => ({ employeeId: String(item?.employeeId ?? "").trim(), amount: item?.amount }));
    const [scope, by] = await Promise.all([registerScope(req), userName(req)]);
    const known = new Set(
      scope ? scope.ids : (await Employee.distinct("employeeId", { employeeId: { $in: rows.map((r) => r.employeeId) } })).map(String)
    );
    const failed = [];
    const good = new Map();
    for (const { employeeId, amount } of rows) {
      const refuse = (message) => failed.push({ employeeId, message });
      if (good.has(employeeId)) refuse("In the upload twice");
      else if (!known.has(employeeId)) refuse(scope ? "This employee is not in your department" : "Employee not found");
      else if (!Number.isInteger(amount) || amount < 0 || amount > MAX_INCENTIVE) refuse(`Incentive must be a whole number from 0 to ${MAX_INCENTIVE.toLocaleString("en-IN")}`);
      else good.set(employeeId, amount);
    }
    if (good.size) {
      await AttendanceIncentive.bulkWrite(
        [...good].map(([employeeId, amount]) => ({ updateOne: { filter: { employeeId, month }, update: { $set: { amount, by } }, upsert: true } })),
        { ordered: false }
      );
    }
    res.json({ saved: good.size, failed });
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
    const blocked = await savedSalaryBlocks(month);
    if (blocked) return res.status(409).json({ message: blocked });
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
