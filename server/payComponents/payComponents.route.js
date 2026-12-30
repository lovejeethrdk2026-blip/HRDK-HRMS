import express from "express";
import mongoose from "mongoose";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import Employee from "../dailyRegister/models/Employee.js";
import User from "../users/models/User.js";
import { AttendanceMonth } from "../attendanceMarks/models/AttendanceMark.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { PayComponent, PayComponentAmount, STANDARD_COMPONENTS } from "./models/PayComponent.js";

// Payroll > Add-on / Less-on, and what Monthly Salary and Month summary add to
// or take off the net salary:
//   GET    /api/pay-components                  the components
//   POST   /api/pay-components                  { code, name, type } adds one
//   PUT    /api/pay-components/:code            { name, active }
//   DELETE /api/pay-components/:code            one HR added and nobody has
//   GET    /api/pay-components/amounts?month=   the amounts of a month (no month: all)
//   POST   /api/pay-components/amounts          { employeeIds, code, amount, from, to, note }
//   POST   /api/pay-components/amounts/bulk     { items } one row per employee and
//                                               component, from the Excel upload
//   POST   /api/pay-components/amounts/:id/stop { to } its last month
//   DELETE /api/pay-components/amounts/:id      takes a wrong one out
// A closed month (Attendance Register) never changes: any save that would
// touch one is refused. A user with Daily Register departments sees and gives
// amounts to those employees only, and cannot change the component list.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const CODE = /^[A-Z][A-Z0-9_]{0,29}$/;
const MAX_AMOUNT = 1000000;
const FOREVER = "9999-12"; // sorts after every month

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};
const handle = (fn) =>
  asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      res.status(error.status).json({ message: error.message });
    }
  });

// Pay is only for users who may see salary; changing it also needs attendance.mark,
// as for incentives.
const allowed = (...keys) =>
  asyncHandler(async (req, res, next) => {
    const { permissions } = await accessFor(req.session.role);
    if (keys.every((key) => permissions.includes(key))) return next();
    res.status(403).json({ message: "You are not allowed to do this" });
  });
const canSee = allowed("employees.salary");
const canChange = allowed("employees.salary", "attendance.mark");

const userName = async (req) => (await User.findById(req.session.userId, { username: 1 }).lean())?.username || "";
const text = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// Incentive and Loan EMI have their own place in the salary: a second one here
// would count twice.
const TAKEN = [
  [/^INCENTIVES?$/, "Incentive is already typed in Attendance Register > Month summary"],
  [/^LOAN([ _]?(RECOVERY|EMI))?$/, "Loan Recovery already comes from Employee Loan"]
];
const takenBy = (...names) => TAKEN.find(([pattern]) => names.some((n) => pattern.test(n.toUpperCase())))?.[1];

// HR's starting list, put in once per server start (never overwrites).
let seeded = null;
function seed() {
  seeded ??= PayComponent.bulkWrite(
    STANDARD_COMPONENTS.map((c) => ({ updateOne: { filter: { code: c.code }, update: { $setOnInsert: { ...c, standard: true, active: true } }, upsert: true } })),
    { ordered: false }
  ).catch((error) => {
    seeded = null;
    if (error.code !== 11000) throw error; // another server put them in at the same moment
  });
  return seeded;
}

async function components() {
  await seed();
  const [list, used] = await Promise.all([PayComponent.find().sort({ _id: 1 }).lean(), PayComponentAmount.distinct("code")]);
  // The starting list in its own order, then HR's own, oldest first.
  const place = (c) => (STANDARD_COMPONENTS.findIndex((s) => s.code === c.code) + 1 || STANDARD_COMPONENTS.length + 1);
  list.sort((a, b) => place(a) - place(b));
  return list.map((c) => ({ code: c.code, name: c.name, type: c.type, active: c.active, standard: c.standard, used: used.includes(c.code) }));
}

const toAmount = (doc) => ({
  id: String(doc._id),
  employeeId: doc.employeeId,
  code: doc.code,
  amount: doc.amount,
  from: doc.from,
  to: doc.to,
  note: doc.note,
  by: doc.by,
  at: doc.updatedAt
});

// Refuses when a closed month lies in from..to.
async function mustBeOpen(from, to) {
  const closed = await AttendanceMonth.findOne({ closed: true, month: { $gte: from, $lte: to || FOREVER } }).sort({ month: 1 }).lean();
  if (closed) fail(409, `${closed.month} is closed. An admin must reopen it, or pick months that are not closed.`);
}

async function amountFor(req) {
  if (!mongoose.isValidObjectId(req.params.id)) fail(404, "Amount not found");
  const [doc, scope] = await Promise.all([PayComponentAmount.findById(req.params.id), registerScope(req)]);
  if (!doc) fail(404, "Amount not found");
  if (scope && !scope.ids.includes(doc.employeeId)) fail(403, "This employee is not in your department");
  return doc;
}

async function wholeCompany(req) {
  if (await registerScope(req)) fail(403, "Only a user who sees every department can change the component list");
}

const router = express.Router();
router.use(isLoggedIn);

router.get("/amounts", canSee, handle(async (req, res) => {
  const month = String(req.query.month ?? "");
  if (month && !MONTH.test(month)) fail(400, "Pick a month (YYYY-MM)");
  const scope = await registerScope(req);
  const filter = {
    ...(scope && { employeeId: { $in: scope.ids } }),
    ...(month && { from: { $lte: month }, $or: [{ to: "" }, { to: { $gte: month } }] })
  };
  const [list, docs] = await Promise.all([components(), PayComponentAmount.find(filter).sort({ from: -1, _id: -1 }).lean()]);
  res.json({ month, components: list, amounts: docs.map(toAmount) });
}));

router.post("/amounts", canChange, handle(async (req, res) => {
  const body = req.body || {};
  const ids = [...new Set((Array.isArray(body.employeeIds) ? body.employeeIds : []).map(text).filter(Boolean))];
  const code = text(body.code).toUpperCase();
  const from = text(body.from);
  const to = text(body.to);
  const { amount } = body;
  if (!ids.length) fail(400, "Pick at least one employee");
  if (ids.length > 1000) fail(400, "At most 1000 employees at once");
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
    fail(400, `Amount must be a whole number from 1 to ${MAX_AMOUNT.toLocaleString("en-IN")}`);
  }
  if (!MONTH.test(from)) fail(400, "Pick the month it starts");
  if (to && !MONTH.test(to)) fail(400, "Pick the last month");
  if (to && to < from) fail(400, "The last month is before the first");
  await seed();
  const component = await PayComponent.findOne({ code }).lean();
  if (!component) fail(400, "Pick a component");
  if (!component.active) fail(400, `${component.name} is switched off`);
  await mustBeOpen(from, to);

  const scope = await registerScope(req);
  const known = new Set(scope ? scope.ids : (await Employee.distinct("employeeId", { employeeId: { $in: ids } })).map(String));
  // The same component twice in one month is almost always a double entry.
  const overlap = await PayComponentAmount.find({
    employeeId: { $in: ids },
    code,
    from: { $lte: to || FOREVER },
    $or: [{ to: "" }, { to: { $gte: from } }]
  }).lean();
  const has = new Map(overlap.map((o) => [o.employeeId, o]));

  const failed = [];
  const good = [];
  for (const employeeId of ids) {
    const old = has.get(employeeId);
    if (!known.has(employeeId)) failed.push({ employeeId, message: scope ? "This employee is not in your department" : "Employee not found in COSEC" });
    else if (old) {
      const when = old.to === old.from ? `for ${old.from}` : `from ${old.from}${old.to ? ` to ${old.to}` : ""}`;
      failed.push({ employeeId, message: `Already has ${component.name} of ${old.amount} ${when}. Stop or delete that first.` });
    } else good.push(employeeId);
  }
  const by = await userName(req);
  const note = text(body.note).slice(0, 200);
  if (good.length) await PayComponentAmount.insertMany(good.map((employeeId) => ({ employeeId, code, amount, from, to, note, by })));
  res.json({ saved: good.length, failed });
}));

// Upload amounts (the Excel template): many employees, components and months
// at once. Every row is checked on its own; a row with a problem is left out
// and named back, the rest are saved.
router.post("/amounts/bulk", canChange, handle(async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!items.length) fail(400, "There is nothing to save");
  if (items.length > 1000) fail(400, "At most 1000 rows at once");
  await seed();
  const byCode = new Map((await PayComponent.find().lean()).map((c) => [c.code, c]));
  const ids = [...new Set(items.map((item) => text(item.employeeId)).filter(Boolean))];
  const scope = await registerScope(req);
  const [known, closed, saved, by] = await Promise.all([
    scope ? scope.ids : Employee.distinct("employeeId", { employeeId: { $in: ids } }),
    AttendanceMonth.find({ closed: true }, { month: 1 }).lean(),
    PayComponentAmount.find({ employeeId: { $in: ids } }).lean(),
    userName(req)
  ]);
  const people = new Set(known.map(String));
  const closedMonths = closed.map((month) => month.month);
  // The months already given, this upload's own rows added as they are taken.
  const taken = saved.map((doc) => ({ employeeId: doc.employeeId, code: doc.code, amount: doc.amount, from: doc.from, to: doc.to }));

  const failed = [];
  const good = [];
  items.forEach((item, at) => {
    const row = Number.isInteger(item.row) ? item.row : at + 1;
    const employeeId = text(item.employeeId);
    const code = text(item.code).toUpperCase();
    const from = text(item.from);
    const to = text(item.to);
    const { amount } = item;
    const component = byCode.get(code);
    const no = (message) => failed.push({ row, employeeId, message });

    if (!employeeId) return no("No employee");
    if (!component) return no(`${code || "No component code"} is not a component`);
    if (!component.active) return no(`${component.name} is switched off`);
    if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
      return no(`Amount must be a whole number from 1 to ${MAX_AMOUNT.toLocaleString("en-IN")}`);
    }
    if (!MONTH.test(from)) return no("Pick the month it starts");
    if (to && !MONTH.test(to)) return no("Pick the last month");
    if (to && to < from) return no("The last month is before the first");
    if (!people.has(employeeId)) return no(scope ? "This employee is not in your department" : "Employee not found in COSEC");
    const shut = closedMonths.find((month) => month >= from && month <= (to || FOREVER));
    if (shut) return no(`${shut} is closed. An admin must reopen it, or pick months that are not closed.`);
    const old = taken.find((a) => a.employeeId === employeeId && a.code === code && a.from <= (to || FOREVER) && (!a.to || a.to >= from));
    if (old) {
      const when = old.to === old.from ? `for ${old.from}` : `from ${old.from}${old.to ? ` to ${old.to}` : ""}`;
      return no(`Already has ${component.name} of ${old.amount} ${when}. Stop or delete that first.`);
    }
    taken.push({ employeeId, code, amount, from, to });
    good.push({ employeeId, code, amount, from, to, note: text(item.note).slice(0, 200), by });
  });
  if (good.length) await PayComponentAmount.insertMany(good);
  res.json({ saved: good.length, failed });
}));

router.post("/amounts/:id/stop", canChange, handle(async (req, res) => {
  const to = text(req.body?.to);
  if (!MONTH.test(to)) fail(400, "Pick the last month");
  const doc = await amountFor(req);
  if (to < doc.from) fail(400, `It starts in ${doc.from}. To take it out fully, delete it.`);
  if (doc.to && to >= doc.to) fail(400, `It already ends in ${doc.to}`);
  // Only the months after the new last one change.
  const [y, m] = to.split("-").map(Number);
  await mustBeOpen(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`, doc.to);
  doc.to = to;
  doc.by = await userName(req);
  await doc.save();
  res.json(toAmount(doc));
}));

router.delete("/amounts/:id", canChange, handle(async (req, res) => {
  const doc = await amountFor(req);
  await mustBeOpen(doc.from, doc.to);
  await doc.deleteOne();
  res.json({ ok: true });
}));

router.get("/", canSee, handle(async (_req, res) => {
  res.json({ components: await components() });
}));

router.post("/", canChange, handle(async (req, res) => {
  await wholeCompany(req);
  const code = text(req.body?.code).toUpperCase().replace(/[ -]+/g, "_");
  const name = text(req.body?.name);
  const type = text(req.body?.type);
  if (!CODE.test(code)) fail(400, "Code must start with a letter and use only A-Z, 0-9 and _ (up to 30)");
  if (!name || name.length > 60) fail(400, "Give it a name (up to 60 letters)");
  if (!["addon", "lesson"].includes(type)) fail(400, "Pick Add-on or Less-on");
  const taken = takenBy(code, name);
  if (taken) fail(409, taken);
  const list = await components();
  if (list.some((c) => c.code === code)) fail(409, `Code ${code} already exists`);
  if (list.some((c) => c.name.toUpperCase() === name.toUpperCase())) fail(409, `${name} already exists`);
  try {
    await PayComponent.create({ code, name, type });
  } catch (error) {
    if (error.code === 11000) fail(409, `Code ${code} already exists`);
    throw error;
  }
  res.status(201).json({ components: await components() });
}));

router.put("/:code", canChange, handle(async (req, res) => {
  await wholeCompany(req);
  const list = await components();
  const old = list.find((c) => c.code === req.params.code);
  if (!old) fail(404, "Component not found");
  const name = req.body?.name === undefined ? old.name : text(req.body.name);
  if (!name || name.length > 60) fail(400, "Give it a name (up to 60 letters)");
  const taken = takenBy(name);
  if (taken) fail(409, taken);
  if (list.some((c) => c.code !== old.code && c.name.toUpperCase() === name.toUpperCase())) fail(409, `${name} already exists`);
  const active = typeof req.body?.active === "boolean" ? req.body.active : old.active;
  await PayComponent.updateOne({ code: old.code }, { $set: { name, active } });
  res.json({ components: await components() });
}));

router.delete("/:code", canChange, handle(async (req, res) => {
  await wholeCompany(req);
  const old = (await components()).find((c) => c.code === req.params.code);
  if (!old) fail(404, "Component not found");
  if (old.standard) fail(409, `${old.name} is a standard component: switch it off instead`);
  if (old.used) fail(409, `${old.name} has been given to employees: switch it off instead`);
  await PayComponent.deleteOne({ code: old.code });
  res.json({ components: await components() });
}));

export default router;
