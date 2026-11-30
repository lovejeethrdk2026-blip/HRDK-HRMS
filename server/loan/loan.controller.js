import Employee from "../dailyRegister/models/Employee.js";
import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import User from "../users/models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { LoanRequest } from "./models/LoanRequest.js";

// Employee Loan: the employee asks from the app (/api/me/loans), HR approves
// (amount, months, first EMI month), rejects or cancels on the ADMIN Employee
// Loan page (/api/loans). A user limited to some Daily Register departments
// (Users page) sees and handles only those employees, as on the Leave page.

export const LOAN_LIMITS = { minAmount: 500, maxAmount: 500000, maxMonths: 36 };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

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
  asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
      throw error;
    }
  });

const emiOf = (amount, months) => Math.ceil(amount / months);
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

// Amount and months as whole numbers inside the limits, or a 400.
function checkTerms(amount, months) {
  const a = Number(amount);
  const m = Number(months);
  if (!Number.isInteger(a) || a < LOAN_LIMITS.minAmount || a > LOAN_LIMITS.maxAmount) {
    fail(400, `Amount must be a whole number from ${rupees(LOAN_LIMITS.minAmount)} to ${rupees(LOAN_LIMITS.maxAmount)}`);
  }
  if (!Number.isInteger(m) || m < 1 || m > LOAN_LIMITS.maxMonths) fail(400, `Months must be from 1 to ${LOAN_LIMITS.maxMonths}`);
  return { amount: a, months: m, emi: emiOf(a, m) };
}

// Next month in India time, "YYYY-MM": the first EMI month HR is offered.
function nextMonth() {
  const now = new Date(Date.now() + 5.5 * 3600000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function username(req) {
  const user = await User.findById(req.session.userId, { username: 1 }).lean();
  return user?.username || "";
}

// null (everyone) or a Set of employee IDs this user may handle.
async function scopeIds(req) {
  const scope = await registerScope(req);
  return scope ? new Set(scope.ids) : null;
}

async function findInScope(req) {
  const loan = await LoanRequest.findById(req.params.id).catch(() => null);
  if (!loan) fail(404, "No such loan request");
  const ids = await scopeIds(req);
  if (ids && !ids.has(loan.employeeId)) fail(403, "This employee is outside your department");
  return loan;
}

// ---------- ADMIN: /api/loans ----------

// GET /api/loans/requests?status=Pending -> { limits, nextMonth, requests: [...] }, newest first.
export const listRequests = handle(async (req, res) => {
  const match = {};
  const { status } = req.query;
  if (status && status !== "All") match.status = String(status);
  const ids = await scopeIds(req);
  if (ids) match.employeeId = { $in: [...ids] };
  const requests = await LoanRequest.find(match, { __v: 0 }).sort({ createdAt: -1 }).limit(2000).lean();
  res.json({ limits: LOAN_LIMITS, nextMonth: nextMonth(), requests });
});

// POST /api/loans/requests/:id/decision
//   { status: "Approved", amount, months, startMonth, remarks } -- HR may change amount and months
//   { status: "Rejected", remarks }                              -- remarks (why) required
export const decideRequest = handle(async (req, res) => {
  const { status, amount, months, startMonth, remarks = "" } = req.body || {};
  if (!["Approved", "Rejected"].includes(status)) fail(400, "Status must be Approved or Rejected");
  const loan = await findInScope(req);
  if (loan.status !== "Pending") fail(409, `This request is already ${loan.status}`);
  const note = String(remarks).trim();

  if (status === "Approved") {
    const terms = checkTerms(amount ?? loan.amount, months ?? loan.months);
    const start = String(startMonth || nextMonth());
    if (!MONTH.test(start)) fail(400, "Pick the first EMI month");
    loan.approvedAmount = terms.amount;
    loan.approvedMonths = terms.months;
    loan.approvedEmi = terms.emi;
    loan.startMonth = start;
  } else if (!note) {
    fail(400, "Write why the loan is not approved; the employee sees it in the app");
  }

  loan.status = status;
  loan.remarks = note;
  loan.decidedBy = await username(req);
  loan.decidedAt = new Date();
  await loan.save();
  res.json(loan);
});

// POST /api/loans/requests/:id/cancel { remarks } -- a Pending or Approved request.
export const cancelRequest = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (!["Pending", "Approved"].includes(loan.status)) fail(409, `This request is already ${loan.status}`);
  loan.status = "Cancelled";
  loan.remarks = String(req.body?.remarks ?? "").trim() || loan.remarks;
  loan.decidedBy = await username(req);
  loan.decidedAt = new Date();
  await loan.save();
  res.json(loan);
});

// ---------- employee app: /api/me/loans (req.employeeId from the login key) ----------

// GET /api/me/loans -> { limits, requests: [...] } (the employee's own, newest first)
export const myLoans = handle(async (req, res) => {
  const requests = await LoanRequest.find({ employeeId: req.employeeId }, { __v: 0 }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ limits: LOAN_LIMITS, requests });
});

// POST /api/me/loans { amount, months, reason } -> Pending, shown on the ADMIN
// Employee Loan page. One waiting request at a time.
export const applyMyLoan = handle(async (req, res) => {
  const id = req.employeeId;
  const terms = checkTerms(req.body?.amount, req.body?.months);
  const reason = String(req.body?.reason ?? "").trim();
  if (!reason) fail(400, "Write why you need the loan");
  if (reason.length > 500) fail(400, "Keep the reason under 500 letters");
  if (await LoanRequest.exists({ employeeId: id, status: "Pending" })) {
    fail(409, "You already have a loan request waiting for approval. Cancel it first to send a new one.");
  }
  const [master, profile] = await Promise.all([
    Employee.findOne({ employeeId: id }, { _id: 0, name: 1, department: 1, section: 1 }).lean(),
    EmployeeProfile.findOne({ $or: [{ initialsNo: id }, { employeeId: id }] }, { _id: 0, employeeId: 1 }).lean()
  ]);
  if (!master) fail(404, "Employee not found");
  const created = await LoanRequest.create({
    employeeId: id,
    code: profile?.employeeId || "",
    name: master.name || "",
    department: master.department || "",
    section: master.section || "",
    ...terms,
    reason,
    appliedBy: "employee app"
  });
  res.status(201).json(created);
});

// POST /api/me/loans/:id/cancel -- only the employee's own Pending request.
export const cancelMyLoan = handle(async (req, res) => {
  const loan = await LoanRequest.findById(req.params.id).catch(() => null);
  if (!loan || loan.employeeId !== req.employeeId) fail(404, "Loan request not found");
  if (loan.status !== "Pending") fail(409, `This request is already ${loan.status}. Ask HR to change it.`);
  loan.status = "Cancelled";
  loan.remarks = "Cancelled by employee";
  loan.decidedAt = new Date();
  await loan.save();
  res.json(loan);
});
