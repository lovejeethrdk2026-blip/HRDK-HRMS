import express from "express";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import User from "../users/models/User.js";
import { AttendanceIncentive, AttendanceMonth } from "../attendanceMarks/models/AttendanceMark.js";
import { PayComponentAmount } from "../payComponents/models/PayComponent.js";
import { LoanRequest } from "../loan/models/LoanRequest.js";
import { loanState, todayIST } from "../loan/loanCalc.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { SavedSalary } from "./models/SavedSalary.js";
import { checkRows } from "./salaryCheck.js";

// Payroll > Monthly Salary, saved (models/SavedSalary.js):
//   GET    /api/salary/:month          the saved salary, or saved: null
//   POST   /api/salary/:month          { rows } saves it; the month must be over and closed
//   DELETE /api/salary/:month          admin only, while nobody is marked Paid
//   POST   /api/salary/:month/files    { ids } a bank file is being made for them
//   POST   /api/salary/:month/bank     { ids } takes their bank details from the employee cards again
//   POST   /api/salary/:month/payments { ids, status: "Paid", date, ref }
//                                      { ids, status: "Failed", reason }
//                                      { ids, status: "" }  admin only: marked by mistake
// The page works the salary out; checkRows() compares what it sends with the
// incentives, Add-ons, Less-ons and loan EMIs saved here before it is kept.
// A user with Daily Register departments sees only those employees and changes nothing.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const paisa = (n) => Math.round((Number(n) || 0) * 100) / 100;
const text = (value, max = 200) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);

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
      if (!MONTH.test(req.params.month)) fail(400, "Pick a month (YYYY-MM)");
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
      if (["VersionError", "DocumentNotFoundError"].includes(error?.name)) {
        return res.status(409).json({ message: "Someone else just changed this salary. Reload and try again." });
      }
      throw error;
    }
  });

const allowed = (...keys) =>
  asyncHandler(async (req, res, next) => {
    const { permissions } = await accessFor(req.session.role);
    if (!keys.every((key) => permissions.includes(key))) return res.status(403).json({ message: "You are not allowed to do this" });
    next();
  });
const canSee = allowed("attendance.view", "employees.salary");
// Saving and paying are for the whole company at once.
const canPay = [
  allowed("attendance.view", "employees.salary", "loans.view", "payroll.pay"),
  asyncHandler(async (req, res, next) => {
    if (await registerScope(req)) return res.status(403).json({ message: "Only a user who sees every department can do this" });
    next();
  })
];

const userName = async (req) => (await User.findById(req.session.userId, { username: 1 }).lean())?.username || "";
const cosecIdOf = (card) => String(card.initialsNo || card.employeeId || "").trim();
const bankOf = (card) => ({
  bankName: text(card?.bank?.bankName),
  accountNo: text(card?.bank?.accountNo),
  ifscCode: text(card?.bank?.ifscCode).toUpperCase()
});
const cards = () => EmployeeProfile.find({}, { _id: 0, employeeId: 1, initialsNo: 1, bank: 1 }).lean();

const lastDayOf = (month) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const realDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;

// What a user may see of it: their own departments, and no loan (so no net)
// without loans.view, as when the salary is worked out on the page.
async function answer(req, doc) {
  if (!doc) return { month: req.params.month, saved: null };
  const [{ permissions }, scope] = await Promise.all([accessFor(req.session.role), registerScope(req)]);
  const { _id, rows, savedBy, savedAt, files } = doc.toObject ? doc.toObject() : doc;
  let shown = scope ? rows.filter((r) => scope.ids.includes(r.employeeId)) : rows;
  if (!permissions.includes("loans.view")) {
    shown = shown.map((r) => ({ ...r, deductions: paisa(r.deductions - r.loan), loan: null, net: null }));
  }
  return { month: _id, saved: { savedBy, savedAt, files: scope ? [] : files, rows: shown } };
}

async function savedOf(req) {
  const doc = await SavedSalary.findById(req.params.month);
  if (!doc) fail(404, "The salary of this month is not saved yet");
  return doc;
}

// The rows of the ids sent; every id must be in the saved salary.
function rowsOf(req, doc) {
  const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
  if (!ids.size) fail(400, "Pick at least one employee");
  const rows = doc.rows.filter((r) => ids.has(r.employeeId));
  if (rows.length !== ids.size) fail(400, "Some of these employees are not in the saved salary");
  return rows;
}

// Loans with an EMI in the month: Map(COSEC ID -> { cut, open: EMI neither recorded nor skipped }).
async function loansOf(month) {
  const loans = await LoanRequest.find({ status: "Approved", paidOn: { $gt: "" } }, { history: 0 }).lean();
  const byEmployee = new Map();
  for (const loan of loans) {
    const emi = loanState(loan).schedule.find((r) => r.type === "EMI" && r.month === month);
    if (!emi) continue;
    const mine = byEmployee.get(loan.employeeId) || { cut: 0, open: false };
    if (emi.balance === undefined) mine.open = true;
    else mine.cut += emi.amount;
    byEmployee.set(loan.employeeId, mine);
  }
  return byEmployee;
}

const router = express.Router();
router.use(isLoggedIn);

router.get("/:month", canSee, handle(async (req, res) => {
  res.json(await answer(req, await SavedSalary.findById(req.params.month).lean()));
}));

router.post("/:month", canPay, handle(async (req, res) => {
  const { month } = req.params;
  if (lastDayOf(month) > todayIST()) fail(409, `${month} is not over yet, so its days are not all counted. Save the salary on its last day or later.`);
  const [state, exists] = await Promise.all([AttendanceMonth.findOne({ month }).lean(), SavedSalary.exists({ _id: month })]);
  if (!state?.closed) fail(409, `Close ${month} in Attendance Register first: until then attendance and incentives can still change.`);
  if (exists) fail(409, `The salary of ${month} is already saved`);

  const [cardList, incentives, amounts, loans, by] = await Promise.all([
    cards(),
    AttendanceIncentive.find({ month }, { _id: 0, employeeId: 1, amount: 1 }).lean(),
    PayComponentAmount.find({ from: { $lte: month }, $or: [{ to: "" }, { to: { $gte: month } }] }, { _id: 0, employeeId: 1, code: 1, amount: 1 }).lean(),
    loansOf(month),
    userName(req)
  ]);
  const cardOf = new Map(cardList.map((card) => [cosecIdOf(card), card]));
  const { rows, problem } = checkRows(req.body?.rows, { cardOf, incentives, amounts, loans });
  if (problem) fail(409, problem);
  for (const row of rows) Object.assign(row, { code: cardOf.get(row.employeeId).employeeId, bank: bankOf(cardOf.get(row.employeeId)) });

  let doc;
  try {
    doc = await SavedSalary.create({ _id: month, savedBy: by, savedAt: new Date(), rows });
  } catch (error) {
    if (error?.code === 11000) fail(409, `The salary of ${month} is already saved`);
    throw error;
  }
  res.status(201).json(await answer(req, doc));
}));

router.delete("/:month", handle(async (req, res) => {
  if (req.session.role !== "admin") fail(403, "Only an admin can delete a saved salary");
  // In one step, so a payment marked at the same moment is never lost.
  const { deletedCount } = await SavedSalary.deleteOne({ _id: req.params.month, "rows.payment.status": { $ne: "Paid" } });
  if (!deletedCount) {
    await savedOf(req);
    fail(409, "Someone is already marked Paid, so this salary is locked");
  }
  res.json({ month: req.params.month, saved: null });
}));

router.post("/:month/files", canPay, handle(async (req, res) => {
  const doc = await savedOf(req);
  const rows = rowsOf(req, doc);
  const paid = rows.find((r) => r.payment.status === "Paid");
  if (paid) fail(409, `${paid.name || paid.employeeId} is already marked Paid. Reload the page.`);
  doc.files.push({ by: await userName(req), at: new Date(), count: rows.length, total: paisa(rows.reduce((sum, r) => sum + (r.net || 0), 0)) });
  await doc.save();
  res.json(await answer(req, doc));
}));

router.post("/:month/bank", canPay, handle(async (req, res) => {
  const [doc, cardList] = await Promise.all([savedOf(req), cards()]);
  const cardOf = new Map(cardList.map((card) => [cosecIdOf(card), card]));
  for (const row of rowsOf(req, doc)) {
    // The account a paid salary went to stays as it was.
    if (row.payment.status !== "Paid" && cardOf.has(row.employeeId)) row.bank = bankOf(cardOf.get(row.employeeId));
  }
  await doc.save();
  res.json(await answer(req, doc));
}));

router.post("/:month/payments", canPay, handle(async (req, res) => {
  const status = String(req.body?.status ?? "");
  const date = String(req.body?.date ?? "");
  const ref = text(req.body?.ref, 60);
  const reason = text(req.body?.reason);
  if (!["", "Paid", "Failed"].includes(status)) fail(400, "Status must be Paid or Failed");
  if (status === "" && req.session.role !== "admin") fail(403, "Only an admin can take back a payment mark");
  if (status === "Paid") {
    if (!realDate(date)) fail(400, "Pick the day the salary was paid");
    if (date > todayIST()) fail(400, "The payment date cannot be after today");
    if (date < `${req.params.month}-01`) fail(400, "The payment date cannot be before the salary month");
  }
  if (status === "Failed" && !reason) fail(400, "Write why the payment failed");

  const doc = await savedOf(req);
  const rows = rowsOf(req, doc);
  for (const row of rows) {
    const who = row.name || row.employeeId;
    if (status === "Paid" && row.payment.status === "Paid") fail(409, `${who} is already marked Paid`);
    if (status && !(row.net >= 1)) fail(400, `${who} has no net salary to pay`);
  }
  const payment = {
    status,
    date: status === "Paid" ? date : "",
    ref: status === "Paid" ? ref : "",
    reason: status === "Failed" ? reason : "",
    by: await userName(req),
    at: new Date()
  };
  for (const row of rows) {
    row.payment = payment;
    row.history.push(payment);
  }
  await doc.save();
  res.json(await answer(req, doc));
}));

export default router;
