import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { profileInScope, registerScope } from "../dailyRegister/registerScope.js";
import { isWorkingOn, openExitOf } from "../utils/salaryFormulas.js";
import User from "../users/models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { DEFAULT_LEAVE_TYPES, FIXED_LEAVE_CODES, LeaveAdjustment, LeaveApplication, LeaveQuota, LeaveType } from "./models/Leave.js";
import { clearLeaveCache, fyOf, isIsoDate, leaveDays, registerLeaveMarks, registerLeaveUse } from "./leaveDays.js";

// Leave page: leave types, applications (apply -> approve / reject / cancel)
// and each employee's balance per financial year. A user limited to some
// Daily Register departments (Users page) sees and handles only those employees.

const CODE = /^[A-Z][A-Z0-9]{0,5}$/;
const PAY_SHARES = [1, 0.5, 0];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

// Wraps a handler so an HttpError answers with its status and message.
const handle = (fn) =>
  asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
      throw error;
    }
  });

async function username(req) {
  const user = await User.findById(req.session.userId, { username: 1 }).lean();
  return user?.username || "";
}

// null (everyone) or a Set of employee IDs this user may handle.
async function scopeIds(req) {
  const scope = await registerScope(req);
  return scope ? new Set(scope.ids) : null;
}

// Every type: the built-in ones first (PL, CL, SL, LWP; always there, only
// their days, In use and Attendance Register button change; LWP has
// no yearly limit), then those HR added, oldest first. Each has fixed: true / false,
// payShare (1, 0.5 or 0) and inRegister. Earned Leave (EL) from before is the
// same leave as PL: renamed once, with any applications and adjustments that used it.
export async function allTypes() {
  if ((await LeaveType.exists({ code: "EL" })) && !(await LeaveType.exists({ code: "PL" }))) {
    await LeaveType.updateOne({ code: "EL" }, { $set: { code: "PL", name: "Privilege Leave" } });
    await LeaveApplication.updateMany({ type: "EL" }, { $set: { type: "PL" } });
    await LeaveAdjustment.updateMany({ type: "EL" }, { $set: { type: "PL" } });
  }
  for (const type of DEFAULT_LEAVE_TYPES) {
    if (!(await LeaveType.exists({ code: type.code }))) await LeaveType.create(type).catch(() => {});
  }
  const types = await LeaveType.find({}, { _id: 0, __v: 0, updatedAt: 0 }).sort({ createdAt: 1 }).lean();
  const strip = ({ createdAt, ...t }) => {
    const payShare = PAY_SHARES.includes(t.payShare) ? t.payShare : t.paid ? 1 : 0;
    return { ...t, payShare, paid: payShare > 0, inRegister: t.inRegister ?? payShare > 0, fixed: FIXED_LEAVE_CODES.includes(t.code) };
  };
  return [
    ...FIXED_LEAVE_CODES.map((code) => types.find((t) => t.code === code)).filter(Boolean),
    ...types.filter((t) => !FIXED_LEAVE_CODES.includes(t.code))
  ].map(strip);
}

// ---------- leave types ----------

// GET /api/leave/types
export const listTypes = handle(async (req, res) => {
  res.json({ types: await allTypes() });
});

function typeFields(body, { creating }) {
  const fields = {};
  if (creating) {
    fields.code = String(body.code ?? "").trim().toUpperCase();
    if (!CODE.test(fields.code)) fail(400, "Code must be 1-6 letters or digits, e.g. CL");
  }
  if (creating || body.name !== undefined) {
    fields.name = String(body.name ?? "").trim();
    if (!fields.name) fail(400, "Give the leave type a name");
  }
  if (creating || body.yearlyDays !== undefined) {
    fields.yearlyDays = Number(body.yearlyDays ?? 0);
    if (!Number.isFinite(fields.yearlyDays) || fields.yearlyDays < 0 || fields.yearlyDays > 366) {
      fail(400, "Days a year must be between 0 and 366");
    }
  }
  // payShare 1 (paid), 0.5 (half paid) or 0 (unpaid); the older `paid` flag follows it.
  if (body.payShare !== undefined) {
    fields.payShare = Number(body.payShare);
    if (!PAY_SHARES.includes(fields.payShare)) fail(400, "Pay must be paid, half paid or unpaid");
    fields.paid = fields.payShare > 0;
  } else if (body.paid !== undefined) {
    fields.paid = Boolean(body.paid);
    fields.payShare = fields.paid ? 1 : 0;
  }
  if (body.inRegister !== undefined) fields.inRegister = Boolean(body.inRegister);
  if (body.active !== undefined) fields.active = Boolean(body.active);
  return fields;
}

// POST /api/leave/types { code, name, yearlyDays, payShare, inRegister } -- a
// type HR adds beside the built-in PL, CL, SL and LWP (e.g. ML Medical Leave).
export const createType = handle(async (req, res) => {
  await allTypes();
  const fields = typeFields(req.body || {}, { creating: true });
  if (fields.payShare === undefined) Object.assign(fields, { payShare: 1, paid: true });
  if (fields.inRegister === undefined) fields.inRegister = fields.payShare > 0;
  if (await LeaveType.exists({ code: fields.code })) fail(409, `There is already a ${fields.code} leave type`);
  await LeaveType.create(fields);
  res.status(201).json({ types: await allTypes() });
});

// PUT /api/leave/types/:code -- built-in types: { yearlyDays?, active?,
// inRegister? } (LWP: active and inRegister only; it has no limit);
// added types: { name?, yearlyDays?, payShare?, active?, inRegister? }.
export const updateType = handle(async (req, res) => {
  await allTypes();
  const code = req.params.code;
  const builtIn = FIXED_LEAVE_CODES.includes(code);
  const body = req.body || {};
  const fields = builtIn
    ? typeFields(
        code === "LWP"
          ? { active: body.active, inRegister: body.inRegister }
          : { yearlyDays: body.yearlyDays, active: body.active, inRegister: body.inRegister },
        { creating: false }
      )
    : typeFields(body, { creating: false });
  if (!Object.keys(fields).length) fail(400, code === "LWP" ? "Leave Without Pay has no limit" : "Nothing to change");
  const done = await LeaveType.updateOne({ code }, { $set: fields });
  if (!done.matchedCount) fail(404, `No leave type ${req.params.code}`);
  res.json({ types: await allTypes() });
});

// ---------- employees ----------

// Today in India as "YYYY-MM-DD" (Render's clock is UTC).
const todayInIndia = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

// Who gets leave: the active employees of the HRMS employee master (Employees
// page), not the COSEC machine's list -- HR's choice, 2026-12-26. Leave is
// kept under the COSEC ID (the card's Matrix ID, initialsNo), the employee
// code when a card has none. Only this user's departments when they are
// limited to some. -> [{ employeeId, name, department, section }] by name.
async function leaveEmployees(req) {
  const today = todayInIndia();
  const [profiles, scope] = await Promise.all([
    EmployeeProfile.find({}, { _id: 0, employeeId: 1, initialsNo: 1, name: 1, department: 1, subDepartment: 1, joiningDate: 1, exits: 1 }).lean(),
    registerScope(req)
  ]);
  const ids = scope && new Set(scope.ids);
  const seen = new Set();
  return profiles
    .filter((p) => !openExitOf(p) || isWorkingOn(p, today))
    .filter((p) => !scope || profileInScope(scope, ids, p))
    .map((p) => ({
      employeeId: String(p.initialsNo || p.employeeId || "").trim(),
      code: String(p.employeeId || "").trim(), // the card's own code (EMP_00314), for the balances Excel
      name: p.name || "",
      department: p.department || "",
      section: p.subDepartment || ""
    }))
    .filter((e) => e.employeeId && !seen.has(e.employeeId) && seen.add(e.employeeId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// GET /api/leave/employees -> [{ employeeId, name, department, section }]
export const listEmployees = handle(async (req, res) => {
  res.json(await leaveEmployees(req));
});

// ---------- applications ----------

// GET /api/leave/applications?status=Pending&employeeId=&from=YYYY-MM-DD&to=YYYY-MM-DD
export const listApplications = handle(async (req, res) => {
  const { status, employeeId, from, to } = req.query;
  const match = {};
  if (status && status !== "All") match.status = status;
  if (employeeId) match.employeeId = String(employeeId);
  if (isIsoDate(to)) match.fromDate = { $lte: to };
  if (isIsoDate(from)) match.toDate = { $gte: from };
  const ids = await scopeIds(req);
  if (ids) match.employeeId = { $in: employeeId ? [...ids].filter((id) => id === String(employeeId)) : [...ids] };
  const rows = await LeaveApplication.find(match, { __v: 0 }).sort({ fromDate: -1, createdAt: -1 }).limit(2000).lean();
  res.json(rows);
});

// The employee's days a year of `type`: their own (Employee Leave Setup) or
// the type's default.
async function quotaOf(employeeId, type) {
  const own = await LeaveQuota.findOne({ employeeId, type: type.code }, { _id: 0, days: 1 }).lean();
  return own ? own.days : type.yearlyDays;
}

// One employee's balance of `type` in financial year `fy`: { quota, adjust,
// used, register, left, apps }. left = days a year + adjustment − applications
// (Pending and Approved) − leave clicked in the Attendance Register; Infinity
// for an unpaid type without a yearly limit. Application `exceptId` is left
// out, and so are Register marks on dates in `alsoCovered` ([{ fromDate,
// toDate }]: the application being checked counts those days itself).
// apps: the employee's Pending / Approved applications in the year, any type.
async function balanceOf(employeeId, type, fy, { exceptId, alsoCovered = [] } = {}) {
  const fyStart = `${fy}-04-01`;
  const fyEnd = `${fy + 1}-03-31`;
  const [quota, adjustment, apps, marks] = await Promise.all([
    quotaOf(employeeId, type),
    LeaveAdjustment.findOne({ employeeId, fy, type: type.code }).lean(),
    LeaveApplication.find(
      {
        employeeId,
        status: { $in: ["Pending", "Approved"] },
        fromDate: { $lte: fyEnd },
        toDate: { $gte: fyStart },
        ...(exceptId && { _id: { $ne: exceptId } })
      },
      { _id: 0, employeeId: 1, type: 1, fromDate: 1, toDate: 1, halfDay: 1 }
    ).lean(),
    registerLeaveMarks({ employeeId, date: { $gte: fyStart, $lte: fyEnd } })
  ]);
  const adjust = adjustment?.days || 0;
  const used = apps
    .filter((app) => app.type === type.code)
    .flatMap((app) => leaveDays(app))
    .filter((day) => fyOf(day.date) === fy)
    .reduce((sum, day) => sum + day.value, 0);
  const covered = [...apps, ...alsoCovered.map((range) => ({ employeeId, ...range }))];
  const register = registerLeaveUse(marks, covered).get(`${employeeId}|${type.code}`) || 0;
  const left = !type.paid && !quota ? Infinity : quota + adjust - used - register;
  return { quota, adjust, used, register, left, apps };
}

// Throws when the days asked for are more than the balance in any financial year they fall in.
async function checkBalance(app, type, exceptId) {
  const byFy = new Map();
  for (const day of leaveDays(app)) byFy.set(fyOf(day.date), (byFy.get(fyOf(day.date)) || 0) + day.value);
  for (const [fy, days] of byFy) {
    const { left } = await balanceOf(app.employeeId, type, fy, {
      exceptId,
      alsoCovered: [{ fromDate: app.fromDate, toDate: app.toDate }]
    });
    if (days > left) {
      fail(400, `${app.name || app.employeeId} has ${Math.max(0, left)} ${type.code} left in FY ${fy}-${String(fy + 1).slice(2)}, but this needs ${days}`);
    }
  }
}

// Before a leave code is saved as a day's mark in the Attendance Register
// (PUT /api/attendance-marks): throws 400 when the employee has less than the
// 1 day it takes. A day a Pending / Approved application already covers takes
// nothing more, and an unpaid type without a yearly limit (LWP) never runs out.
export async function checkRegisterLeave(employeeId, date, code) {
  const row = await LeaveType.findOne({ code }, { _id: 0, code: 1, paid: 1, payShare: 1, yearlyDays: 1 }).lean();
  if (!row) return;
  const payShare = PAY_SHARES.includes(row.payShare) ? row.payShare : row.paid ? 1 : 0;
  const type = { ...row, paid: payShare > 0 };
  const fy = fyOf(date);
  // This day's own mark (if any) is the one being replaced: not counted.
  const b = await balanceOf(employeeId, type, fy, { alsoCovered: [{ fromDate: date, toDate: date }] });
  if (b.left >= 1 || b.apps.some((app) => app.fromDate <= date && app.toDate >= date)) return;
  const year = `FY ${fy}-${String(fy + 1).slice(2)}`;
  const total = b.quota + b.adjust;
  fail(
    400,
    `${b.left > 0 ? `Only ${b.left}` : "No"} ${code} left in ${year} (${Math.max(0, b.left)} of ${total} days)` +
      `${b.left > 0 ? ", but a mark takes 1 day" : ""}. Mark A instead, or add days in Leave > Leave Balances.`
  );
}

// POST /api/leave/applications { employeeId, type, fromDate, toDate, halfDay, reason }
export const applyLeave = handle(async (req, res) => {
  const body = req.body || {};
  const employeeId = String(body.employeeId ?? "").trim();
  const { fromDate, reason = "" } = body;
  const toDate = body.toDate || fromDate;
  const halfDay = Boolean(body.halfDay);

  if (!employeeId) fail(400, "Pick the employee");
  const ids = await scopeIds(req);
  if (ids && !ids.has(employeeId)) fail(403, "This employee is outside your department");
  const employee = (await leaveEmployees(req)).find((e) => e.employeeId === employeeId);
  if (!employee) fail(404, `No employee ${employeeId}`);

  const type = (await allTypes()).find((t) => t.code === body.type);
  if (!type || !type.active) fail(400, "Pick a leave type");
  if (!isIsoDate(fromDate) || !isIsoDate(toDate)) fail(400, "Pick the From and To dates");
  if (toDate < fromDate) fail(400, "To date is before the From date");
  if (halfDay && toDate !== fromDate) fail(400, "A half day is one date: From and To must be the same");
  if (!String(reason).trim()) fail(400, "Write the reason");

  const app = {
    employeeId,
    name: employee.name || "",
    department: employee.department || "",
    section: employee.section || "",
    type: type.code,
    fromDate,
    toDate,
    halfDay,
    reason: String(reason).trim()
  };
  app.days = leaveDays(app).reduce((sum, day) => sum + day.value, 0);
  if (!app.days) fail(400, "Those dates are all Sundays: no leave needed");

  const clash = await LeaveApplication.findOne({
    employeeId,
    status: { $in: ["Pending", "Approved"] },
    fromDate: { $lte: toDate },
    toDate: { $gte: fromDate }
  }).lean();
  if (clash) {
    fail(409, `${app.name} already has ${clash.type} (${clash.status}) from ${clash.fromDate} to ${clash.toDate}`);
  }
  await checkBalance(app, type);

  const created = await LeaveApplication.create({ ...app, appliedBy: await username(req) });
  res.status(201).json(created);
});

async function findInScope(req) {
  const app = await LeaveApplication.findById(req.params.id).catch(() => null);
  if (!app) fail(404, "No such leave application");
  const ids = await scopeIds(req);
  if (ids && !ids.has(app.employeeId)) fail(403, "This employee is outside your department");
  return app;
}

// POST /api/leave/applications/:id/decision { status: "Approved" | "Rejected", remarks }
export const decideLeave = handle(async (req, res) => {
  const { status, remarks = "" } = req.body || {};
  if (!["Approved", "Rejected"].includes(status)) fail(400, "Status must be Approved or Rejected");
  const app = await findInScope(req);
  if (app.status !== "Pending") fail(409, `This application is already ${app.status}`);
  if (status === "Approved") {
    const type = (await allTypes()).find((t) => t.code === app.type);
    if (type) await checkBalance(app.toObject(), type, app._id);
  }
  app.status = status;
  app.remarks = String(remarks).trim();
  app.decidedBy = await username(req);
  app.decidedAt = new Date();
  await app.save();
  clearLeaveCache();
  res.json(app);
});

// POST /api/leave/applications/:id/cancel { remarks }
export const cancelLeave = handle(async (req, res) => {
  const app = await findInScope(req);
  if (!["Pending", "Approved"].includes(app.status)) fail(409, `This application is already ${app.status}`);
  app.status = "Cancelled";
  app.remarks = String(req.body?.remarks ?? "").trim() || app.remarks;
  app.decidedBy = await username(req);
  app.decidedAt = new Date();
  await app.save();
  clearLeaveCache();
  res.json(app);
});

// ---------- balances ----------

// GET /api/leave/balances?fy=2026 -> { fy, types, rows: [{ employeeId, name,
// department, section, balances: { CL: { quota, own, adjust, used, register, pending, left } } }] }
// (quota: the employee's own days a year when set (own: true), else the
// type's; used: approved applications + leave clicked in the Attendance
// Register, register: that last part; left: null for an unpaid type with no
// yearly limit).
export const listBalances = handle(async (req, res) => {
  const fy = Number(req.query.fy) || fyOf(new Date().toISOString().slice(0, 10));
  const ids = await scopeIds(req);
  const idFilter = ids ? { employeeId: { $in: [...ids] } } : {};
  const fyStart = `${fy}-04-01`;
  const fyEnd = `${fy + 1}-03-31`;

  const [types, employees, apps, adjustments, quotas, marks] = await Promise.all([
    allTypes(),
    leaveEmployees(req),
    LeaveApplication.find({
      ...idFilter,
      status: { $in: ["Pending", "Approved"] },
      fromDate: { $lte: fyEnd },
      toDate: { $gte: fyStart }
    }).lean(),
    LeaveAdjustment.find({ ...idFilter, fy }).lean(),
    LeaveQuota.find(idFilter, { _id: 0, employeeId: 1, type: 1, days: 1 }).lean(),
    registerLeaveMarks({ ...idFilter, date: { $gte: fyStart, $lte: fyEnd } })
  ]);
  const ownDays = new Map(quotas.map((q) => [`${q.employeeId}|${q.type}`, q.days]));
  // Leave clicked in the Attendance Register: "id|PL" -> days.
  const fromRegister = registerLeaveUse(marks, apps);

  const used = new Map(); // "id|CL|Approved" -> days
  for (const app of apps) {
    const days = leaveDays(app)
      .filter((day) => fyOf(day.date) === fy)
      .reduce((sum, day) => sum + day.value, 0);
    const key = `${app.employeeId}|${app.type}|${app.status}`;
    used.set(key, (used.get(key) || 0) + days);
  }
  const adjust = new Map(adjustments.map((a) => [`${a.employeeId}|${a.type}`, a]));

  const rows = employees
    .map((e) => {
      const id = e.employeeId;
      const balances = {};
      for (const type of types) {
        const extra = adjust.get(`${id}|${type.code}`);
        const register = fromRegister.get(`${id}|${type.code}`) || 0;
        const taken = (used.get(`${id}|${type.code}|Approved`) || 0) + register;
        const pending = used.get(`${id}|${type.code}|Pending`) || 0;
        const own = ownDays.get(`${id}|${type.code}`);
        const quota = own ?? type.yearlyDays;
        const limited = type.paid || quota > 0;
        balances[type.code] = {
          quota,
          own: own !== undefined,
          adjust: extra?.days || 0,
          note: extra?.note || "",
          used: taken, // approved applications + register
          register, // of which clicked in the Attendance Register
          pending,
          left: limited ? quota + (extra?.days || 0) - taken - pending : null
        };
      }
      return { ...e, balances };
    });

  res.json({ fy, types, rows });
});

// ---------- each employee's own days a year (Employee Leave Setup) ----------

// GET /api/leave/quotas -> [{ employeeId, type, days }]: employees with their
// own days a year (the rest get each type's default), in this user's departments.
export const listQuotas = handle(async (req, res) => {
  const ids = await scopeIds(req);
  const rows = await LeaveQuota.find(ids ? { employeeId: { $in: [...ids] } } : {}, { _id: 0, employeeId: 1, type: 1, days: 1 }).lean();
  res.json(rows);
});

// PUT /api/leave/quotas { employeeIds: [...], type, days } -- sets those
// employees' own days a year of `type` (0 = they don't get it); days null or
// "" = back to the type's default.
export const setQuotas = handle(async (req, res) => {
  const { employeeIds, type, days } = req.body || {};
  const list = [...new Set((Array.isArray(employeeIds) ? employeeIds : []).map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (!list.length) fail(400, "Pick the employees");
  if (list.length > 5000) fail(400, "Too many employees at once");
  const leaveType = (await allTypes()).find((t) => t.code === type);
  if (!leaveType) fail(400, "Pick a leave type");
  if (leaveType.code === "LWP") fail(400, "Leave Without Pay has no limit");
  const ids = await scopeIds(req);
  if (ids && list.some((id) => !ids.has(id))) fail(403, "Some of these employees are outside your department");

  const clear = days === null || days === undefined || days === "";
  const value = Number(days);
  if (!clear && (!Number.isFinite(value) || value < 0 || value > 366 || (value * 2) % 1)) {
    fail(400, "Days a year must be between 0 and 366, in halves (e.g. 7 or 7.5)");
  }
  if (clear) {
    await LeaveQuota.deleteMany({ employeeId: { $in: list }, type: leaveType.code });
  } else {
    const by = await username(req);
    await LeaveQuota.bulkWrite(
      list.map((employeeId) => ({
        updateOne: {
          filter: { employeeId, type: leaveType.code },
          update: { $set: { days: value, updatedBy: by } },
          upsert: true
        }
      }))
    );
  }
  res.json({ ok: true, count: list.length });
});

// PUT /api/leave/adjustments/bulk { fy, items: [{ employeeId, type, days, note }] }
// -- sets (not adds) many adjustments at once (Leave Balances: edited cells,
// or one leave for the selected employees). The page works out each `days`
// from the balance it shows (e.g. "set days left to 5").
export const setAdjustments = handle(async (req, res) => {
  const { fy, items } = req.body || {};
  const year = Number(fy);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, "Pick the financial year");
  if (!Array.isArray(items) || !items.length) fail(400, "Nothing to save");
  if (items.length > 20000) fail(400, "Too many at once");
  const codes = new Set((await allTypes()).filter((t) => t.code !== "LWP").map((t) => t.code));
  const ids = await scopeIds(req);
  const rows = items.map((item) => {
    const employeeId = String(item?.employeeId ?? "").trim();
    const value = Number(item?.days);
    if (!employeeId) fail(400, "An item has no employee");
    if (!codes.has(item?.type)) fail(400, `Pick a leave type (${item?.type || "none"} can't be adjusted)`);
    if (!Number.isFinite(value) || Math.abs(value) > 366 || (value * 2) % 1) fail(400, `${employeeId} ${item.type}: days must be a number like 3 or -1.5`);
    if (ids && !ids.has(employeeId)) fail(403, `${employeeId} is outside your department`);
    return { employeeId, type: item.type, days: value, note: String(item?.note ?? "").trim().slice(0, 200) };
  });
  const by = await username(req);
  await LeaveAdjustment.bulkWrite(
    rows.map((row) => ({
      updateOne: {
        filter: { employeeId: row.employeeId, fy: year, type: row.type },
        update: { $set: { days: row.days, note: row.note, updatedBy: by } },
        upsert: true
      }
    }))
  );
  res.json({ ok: true, count: rows.length });
});

// PUT /api/leave/adjustments { employeeId, fy, type, days, note }: sets (not adds) the adjustment.
export const setAdjustment = handle(async (req, res) => {
  const { employeeId, fy, type, days, note = "" } = req.body || {};
  const id = String(employeeId ?? "");
  const year = Number(fy);
  const value = Number(days);
  if (!id) fail(400, "Pick the employee");
  if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, "Pick the financial year");
  if (!Number.isFinite(value) || Math.abs(value) > 366 || (value * 2) % 1) fail(400, "Days must be a number like 3 or -1.5");
  if (!(await allTypes()).some((t) => t.code === type)) fail(400, "Pick a leave type");
  const ids = await scopeIds(req);
  if (ids && !ids.has(id)) fail(403, "This employee is outside your department");
  await LeaveAdjustment.updateOne(
    { employeeId: id, fy: year, type },
    { $set: { days: value, note: String(note).trim(), updatedBy: await username(req) } },
    { upsert: true }
  );
  res.json({ ok: true });
});
