import Employee from "../dailyRegister/models/Employee.js";
import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import User from "../users/models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { notifyEmployee } from "../live/appLive.js";
import { loanState, todayIST } from "./loanCalc.js";
import { savedSalaryBlocks } from "../salary/models/SavedSalary.js";
import { accessFor } from "../roles/roles.controller.js";
import { LoanCounter, LoanRequest } from "./models/LoanRequest.js";

// Employee Loan: the employee asks from the app (/api/me/loans), HR approves
// (amount, months, first EMI month), rejects or cancels on the ADMIN Employee
// Loan page (/api/loans). Once approved, HR fills the loan form (final amount,
// guarantor, security cheques), then records the money given, each
// month's EMI, skipped months and extra payments; loanCalc.js works out the
// balance. All of it lives in HRMS only: nothing is read from or sent to BC365,
// and no interest is charged. A user limited to some Daily Register departments
// (Users page) sees and handles only those employees, as on the Leave page.

export const LOAN_LIMITS = { minAmount: 500, maxAmount: 500000, maxMonths: 36 };
export const PAY_MODES = ["Salary", "Bank", "Cash", "Cheque"];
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
      if (error?.name === "VersionError") return res.status(409).json({ message: "Someone else just changed this loan. Reload and try again." });
      throw error;
    }
  });

// A month's EMI cannot change once that month's salary is saved with it.
async function mustNotBeSaved(month) {
  const blocked = await savedSalaryBlocks(month);
  if (blocked) fail(409, blocked);
}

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

const withState = (loan) => {
  // The form (guarantor's ID, salary) only goes out with GET .../details.
  const { __v, form, ...plain } = loan.toObject ? loan.toObject() : loan;
  return {
    ...plain,
    state: loanState(plain),
    formMissing: plain.status === "Approved" ? formMissing(form) : [],
    previousOutstanding: form?.previousLoan?.balance > 0
  };
};

// A real calendar day, not in the future.
function checkDate(value, what) {
  const date = String(value || "");
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) fail(400, `Pick the ${what} date`);
  if (date > todayIST()) fail(400, `The ${what} date cannot be in the future`);
  return date;
}
function checkMode(value, modes = PAY_MODES) {
  if (!modes.includes(value)) fail(400, `Pick how it was paid: ${modes.join(", ")}`);
  return value;
}
const shortText = (value, max = 200) => String(value ?? "").trim().slice(0, max);

function log(loan, by, line) {
  loan.history.push({ at: new Date(), by, text: line });
}

// The loan must have been given to the employee before anything is paid back.
function mustBeRunning(loan) {
  const state = loanState(loan.toObject());
  if (!state) fail(409, `This request is ${loan.status}, not a running loan`);
  if (state.stage === "To pay") fail(409, "First record that the loan was paid to the employee");
  if (state.stage === "Closed") fail(409, "This loan is already fully paid back");
  return state;
}

function addPayment(loan, state, payment) {
  const { amount } = payment;
  if (!Number.isInteger(amount) || amount < 1) fail(400, "Amount must be a whole number above 0");
  if (amount > state.balance) fail(400, `Only ${rupees(state.balance)} is left to pay on this loan`);
  loan.payments.push(payment);
  if (amount === state.balance) loan.closedAt = new Date();
}

// ---------- employee card, loan number, loan form ----------

// The loan's employeeId is the card's initialsNo; the employee code is only the
// fallback. -> (loan) => card or undefined
async function cardsOf(loans, fields) {
  const ids = [...new Set(loans.map((loan) => loan.employeeId))];
  const cards = await EmployeeProfile.find(
    { $or: [{ initialsNo: { $in: ids } }, { employeeId: { $in: ids } }] },
    { _id: 0, employeeId: 1, initialsNo: 1, ...fields }
  ).lean();
  const map = new Map([...cards.map((c) => [c.employeeId, c]), ...cards.filter((c) => c.initialsNo).map((c) => [c.initialsNo, c])]);
  return (loan) => map.get(loan.employeeId);
}

const CARD_FIELDS = { designation: 1, salutation: 1, mobile: 1, joiningDate: 1, address: 1, bank: 1, monthlyCtc: 1 };
// What the printed letter, form and register show from the card.
function employeeOf(card, withSalary) {
  const a = card?.address || {};
  return {
    salutation: card?.salutation || "",
    designation: card?.designation || "",
    mobile: card?.mobile || "",
    joiningDate: card?.joiningDate || "", // "DD-MM-YYYY"
    address: [a.line, a.city, a.district, a.state, a.pin].filter(Boolean).join(", "),
    bankName: card?.bank?.bankName || "",
    accountNo: card?.bank?.accountNo || "",
    ifscCode: card?.bank?.ifscCode || "",
    monthlySalary: withSalary ? card?.monthlyCtc ?? null : null
  };
}
const maySeeSalary = async (req) => (await accessFor(req.session.role)).permissions.includes("employees.salary");
// The saved form, without the salary for a user who may not see salaries.
const formFor = (form, withSalary) => (form && !withSalary ? { ...form, monthlySalary: null } : form || null);

async function nextLoanNo() {
  const { last } = await LoanCounter.findOneAndUpdate({ _id: "loan" }, { $inc: { last: 1 } }, { upsert: true, new: true }).lean();
  return `LN-${String(last).padStart(4, "0")}`;
}
// Loans approved before loan numbers existed get theirs, oldest first.
async function numberOldLoans() {
  const old = await LoanRequest.find({ status: "Approved", loanNo: { $in: ["", null] } }, { _id: 1 }).sort({ decidedAt: 1 }).lean();
  for (const { _id } of old) {
    await LoanRequest.updateOne({ _id, loanNo: { $in: ["", null] } }, { $set: { loanNo: await nextLoanNo() } });
  }
}

// The employee's last loan given before this one, as it stands now, or null.
function previousLoan(loan, others) {
  const before = others
    .filter((o) => String(o._id) !== String(loan._id) && o.employeeId === loan.employeeId && o.status === "Approved" && o.paidOn && o.createdAt < loan.createdAt)
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn))[0];
  if (!before) return null;
  const state = loanState(before);
  return { date: before.paidOn, amount: state.amount, balance: state.balance, emisPaid: state.emisPaid, emisLeft: state.emisLeft };
}

// What the loan form still needs before the money may be given.
function formMissing(form) {
  return [
    ["loan date", form?.loanDate],
    ["guarantor name", form?.guarantor?.name],
    ["guarantor mobile", form?.guarantor?.mobile],
    ["employee cheque bank", form?.employeeCheque?.bank],
    ["employee cheque number", form?.employeeCheque?.number],
    ["guarantor cheque bank", form?.guarantorCheque?.bank],
    ["guarantor cheque number", form?.guarantorCheque?.number]
  ]
    .filter(([, value]) => !value)
    .map(([label]) => label);
}

// ---------- ADMIN: /api/loans ----------

// GET /api/loans/requests?status=Pending -> { limits, nextMonth, requests: [...] }, newest first.
export const listRequests = handle(async (req, res) => {
  await numberOldLoans();
  const match = {};
  const { status } = req.query;
  if (status && status !== "All") match.status = String(status);
  const ids = await scopeIds(req);
  if (ids) match.employeeId = { $in: [...ids] };
  const requests = await LoanRequest.find(match, { __v: 0 }).sort({ createdAt: -1 }).limit(2000).lean();
  res.json({
    limits: LOAN_LIMITS,
    nextMonth: nextMonth(),
    today: todayIST(),
    requests: requests.map(withState)
  });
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
    loan.loanNo ||= await nextLoanNo();
  } else if (!note) {
    fail(400, "Write why the loan is not approved; the employee sees it in the app");
  }

  loan.status = status;
  loan.remarks = note;
  loan.decidedBy = await username(req);
  loan.decidedAt = new Date();
  log(loan, loan.decidedBy, status === "Approved" ? `Approved ${rupees(loan.approvedAmount)} over ${loan.approvedMonths} months, from ${loan.startMonth}` : `Rejected: ${note}`);
  await loan.save();
  res.json(withState(loan));
});

// POST /api/loans/requests/:id/cancel { remarks } -- a Pending or Approved
// request whose money has not been given yet.
export const cancelRequest = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (!["Pending", "Approved"].includes(loan.status)) fail(409, `This request is already ${loan.status}`);
  if (loan.paidOn) fail(409, "The money was already given, so this loan cannot be cancelled");
  loan.status = "Cancelled";
  loan.remarks = String(req.body?.remarks ?? "").trim() || loan.remarks;
  loan.decidedBy = await username(req);
  loan.decidedAt = new Date();
  log(loan, loan.decidedBy, "Cancelled");
  await loan.save();
  res.json(withState(loan));
});

// GET /api/loans/requests/:id/details -> { loan, form, employee, previous }: what
// the advance letter, loan form and NOC print. employee: from the employee card.
export const loanDetails = handle(async (req, res) => {
  const loan = (await findInScope(req)).toObject();
  const [cardOf, others, withSalary] = await Promise.all([
    cardsOf([loan], CARD_FIELDS),
    LoanRequest.find({ employeeId: loan.employeeId, status: "Approved" }, { history: 0 }).lean(),
    maySeeSalary(req)
  ]);
  res.json({
    loan: withState(loan),
    form: formFor(loan.form, withSalary),
    employee: employeeOf(cardOf(loan), withSalary),
    previous: previousLoan(loan, others)
  });
});

function checkMobile(value, whose) {
  const mobile = shortText(value, 20);
  if (mobile && !/^\d{10}$/.test(mobile)) fail(400, `${whose} mobile must be 10 digits`);
  return mobile;
}
function checkCheque(value, whose) {
  const cheque = { bank: shortText(value?.bank, 100), number: shortText(value?.number, 20) };
  if (cheque.number && !/^\d{6}$/.test(cheque.number)) fail(400, `${whose} cheque no. must be 6 digits`);
  return cheque;
}
function checkPrevious(value) {
  if (!value) return null;
  const whole = (n, what) => {
    const x = Number(n || 0);
    if (!Number.isInteger(x) || x < 0) fail(400, `Previous loan ${what} must be a whole number`);
    return x;
  };
  const previous = {
    date: value.date ? checkDate(value.date, "previous loan") : "",
    amount: whole(value.amount, "amount"),
    balance: whole(value.balance, "balance"),
    emisPaid: whole(value.emisPaid, "EMIs paid"),
    emisLeft: whole(value.emisLeft, "EMIs left")
  };
  if (!previous.amount) fail(400, "Write the previous loan amount");
  if (previous.balance > previous.amount) fail(400, "The previous loan balance is more than its amount");
  return previous;
}

// PUT /api/loans/requests/:id/form { amount, months, startMonth, loanDate, ... }
// The loan form. It may be saved half filled (e.g. cheques not in yet); the
// money can be recorded as given only once formMissing is empty. The final
// amount, months and first EMI month can change only until then.
export const saveForm = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (loan.status !== "Approved") fail(409, `This request is ${loan.status}, not Approved`);
  if (loan.chequesReturnedOn) fail(409, "The cheques of this loan were already returned, so its form cannot change");
  const body = req.body || {};
  const by = await username(req);

  if (!loan.paidOn) {
    const terms = checkTerms(body.amount ?? loan.approvedAmount, body.months ?? loan.approvedMonths);
    const start = String(body.startMonth || loan.startMonth);
    if (!MONTH.test(start)) fail(400, "Pick the first EMI month");
    if (terms.amount !== loan.approvedAmount || terms.months !== loan.approvedMonths || start !== loan.startMonth) {
      log(loan, by, `Final terms: ${rupees(terms.amount)} over ${terms.months} months, from ${start} (was ${rupees(loan.approvedAmount)} over ${loan.approvedMonths}, from ${loan.startMonth})`);
    }
    loan.approvedAmount = terms.amount;
    loan.approvedMonths = terms.months;
    loan.approvedEmi = terms.emi;
    loan.startMonth = start;
  }

  // A user who may not see salaries does not send one: keep what is saved.
  let monthlySalary = loan.form?.monthlySalary ?? null;
  if (body.monthlySalary !== undefined) {
    monthlySalary = body.monthlySalary === null || body.monthlySalary === "" ? null : Number(body.monthlySalary);
    if (monthlySalary !== null && !(monthlySalary >= 0)) fail(400, "Monthly salary must be a number");
  }
  const form = {
    loanDate: checkDate(body.loanDate, "loan"),
    monthlySalary,
    bankBranch: shortText(body.bankBranch, 100),
    guarantor: {
      name: shortText(body.guarantor?.name, 100),
      relation: shortText(body.guarantor?.relation, 100),
      mobile: checkMobile(body.guarantor?.mobile, "Guarantor"),
      idNo: shortText(body.guarantor?.idNo, 40),
      address: shortText(body.guarantor?.address, 300)
    },
    employeeCheque: checkCheque(body.employeeCheque, "Employee"),
    guarantorCheque: checkCheque(body.guarantorCheque, "Guarantor"),
    previousLoan: checkPrevious(body.previousLoan)
  };
  // After the money is given the form stays complete.
  const missing = formMissing(form);
  if (loan.paidOn && missing.length && !formMissing(loan.form).length) fail(400, `Cannot be left blank now: ${missing.join(", ")}`);
  loan.form = form;
  log(loan, by, missing.length ? "Loan form saved (not complete)" : "Loan form saved");
  await loan.save();
  res.json(withState(loan));
});

// POST /api/loans/requests/:id/cheques { returnedOn } -- both security cheques
// given back after the loan closed; returnedOn "" undoes it.
export const saveCheques = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (loanState(loan.toObject())?.stage !== "Closed") fail(409, "Cheques are returned once the loan is fully paid back");
  if (!loan.form?.employeeCheque?.number) fail(409, "No security cheques are recorded on this loan");
  const date = req.body?.returnedOn ? checkDate(req.body.returnedOn, "return") : "";
  loan.chequesReturnedOn = date;
  log(loan, await username(req), date ? `Security cheques returned on ${date}` : "Cheque return removed");
  await loan.save();
  res.json(withState(loan));
});

// GET /api/loans/register -> { withSalary, rows: [{ loan, form, employee }] },
// every approved loan by loan number: the Staff Loan Register.
export const loanRegister = handle(async (req, res) => {
  await numberOldLoans();
  const match = { status: "Approved" };
  const ids = await scopeIds(req);
  if (ids) match.employeeId = { $in: [...ids] };
  const [loans, withSalary] = await Promise.all([LoanRequest.find(match, { history: 0 }).sort({ loanNo: 1 }).lean(), maySeeSalary(req)]);
  const cardOf = await cardsOf(loans, CARD_FIELDS);
  res.json({
    withSalary,
    rows: loans.map((loan) => ({ loan: withState(loan), form: formFor(loan.form, withSalary), employee: employeeOf(cardOf(loan), withSalary) }))
  });
});

// POST /api/loans/requests/:id/payout { date, mode, reference, startMonth }
// The money was given to the employee; the loan is running from now.
export const payOut = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (loan.status !== "Approved") fail(409, `This request is ${loan.status}, not Approved`);
  if (loan.paidOn) fail(409, "This loan is already marked as paid to the employee");
  const missing = formMissing(loan.form);
  if (missing.length) fail(409, `Complete the loan form first. Still blank: ${missing.join(", ")}`);
  const date = checkDate(req.body?.date, "payment");
  const mode = checkMode(req.body?.mode, PAY_MODES.filter((m) => m !== "Salary"));
  const start = String(req.body?.startMonth || loan.startMonth);
  if (!MONTH.test(start)) fail(400, "Pick the first EMI month");
  if (start < date.slice(0, 7)) fail(400, "The first EMI month cannot be before the month the loan was paid");
  await mustNotBeSaved(start);
  loan.paidOn = date;
  loan.paidMode = mode;
  loan.paidRef = shortText(req.body?.reference, 60);
  loan.startMonth = start;
  log(loan, await username(req), `Paid ${rupees(loan.approvedAmount)} to the employee on ${date} (${mode}${loan.paidRef ? `, ${loan.paidRef}` : ""}), first EMI ${start}`);
  await loan.save();
  res.json(withState(loan));
});

// DELETE /api/loans/requests/:id/payout -- entered by mistake; only while nothing is paid back.
export const undoPayOut = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (!loan.paidOn) fail(409, "This loan is not marked as paid to the employee");
  if (loan.payments.length) fail(409, "Remove the payments recorded on this loan first");
  log(loan, await username(req), `Removed the payout of ${loan.paidOn}`);
  loan.paidOn = "";
  loan.paidMode = "";
  loan.paidRef = "";
  loan.skips = [];
  loan.emiChanges = [];
  await loan.save();
  res.json(withState(loan));
});

// POST /api/loans/requests/:id/payments { amount, date, mode, note }
// A payment besides the monthly EMI, e.g. cash to close the loan early.
export const addExtraPayment = handle(async (req, res) => {
  const loan = await findInScope(req);
  const state = mustBeRunning(loan);
  const by = await username(req);
  const date = checkDate(req.body?.date, "payment");
  if (date < loan.paidOn) fail(400, `The loan was given on ${loan.paidOn}; the payment cannot be before that`);
  const payment = { kind: "Extra", date, amount: Number(req.body?.amount), mode: checkMode(req.body?.mode), note: shortText(req.body?.note), by };
  addPayment(loan, state, payment);
  log(loan, by, `Extra payment ${rupees(payment.amount)} on ${date} (${payment.mode})`);
  await loan.save();
  res.status(201).json(withState(loan));
});

// DELETE /api/loans/requests/:id/payments/:paymentId -- recorded by mistake.
export const removePayment = handle(async (req, res) => {
  const loan = await findInScope(req);
  const payment = loan.payments.find((p) => String(p._id) === req.params.paymentId);
  if (!payment) fail(404, "No such payment on this loan");
  if (loan.chequesReturnedOn) fail(409, "The security cheques were already returned. Undo that first.");
  if (payment.kind === "EMI") await mustNotBeSaved(payment.month);
  log(loan, await username(req), `Removed ${payment.kind === "EMI" ? `EMI of ${payment.month}` : `extra payment of ${payment.date}`}: ${rupees(payment.amount)}`);
  loan.payments.pull(payment._id);
  loan.closedAt = null;
  await loan.save();
  res.json(withState(loan));
});

// POST /api/loans/requests/:id/skips { month, reason } -- no EMI that month; it moves to the end.
export const skipMonth = handle(async (req, res) => {
  const loan = await findInScope(req);
  const state = mustBeRunning(loan);
  const month = String(req.body?.month || "");
  const reason = shortText(req.body?.reason);
  if (!reason) fail(400, "Write why the EMI is skipped; the employee sees it in the app");
  const row = state.schedule.find((r) => r.type === "EMI" && r.month === month);
  if (!row) fail(400, "This loan has no EMI in that month");
  if (row.balance !== undefined) fail(409, `The EMI of ${month} is already ${row.status.toLowerCase()}`);
  await mustNotBeSaved(month);
  const by = await username(req);
  loan.skips.push({ month, reason, by, at: new Date() });
  log(loan, by, `Skipped the EMI of ${month}: ${reason}`);
  await loan.save();
  res.status(201).json(withState(loan));
});

// DELETE /api/loans/requests/:id/skips/:month
export const undoSkip = handle(async (req, res) => {
  const loan = await findInScope(req);
  if (!loan.skips.some((s) => s.month === req.params.month)) fail(404, "That month is not skipped");
  await mustNotBeSaved(req.params.month);
  loan.skips = loan.skips.filter((s) => s.month !== req.params.month);
  log(loan, await username(req), `EMI of ${req.params.month} no longer skipped`);
  await loan.save();
  res.json(withState(loan));
});

// POST /api/loans/requests/:id/emi-changes { month, amount, reason } -- another
// amount for one month not recorded yet; the difference moves to the end.
export const changeEmi = handle(async (req, res) => {
  const loan = await findInScope(req);
  const state = mustBeRunning(loan);
  const month = String(req.body?.month || "");
  const amount = Number(req.body?.amount);
  const reason = shortText(req.body?.reason);
  if (!reason) fail(400, "Write why the EMI is changed; the employee sees it in the app");
  const row = state.schedule.find((r) => r.type === "EMI" && r.month === month);
  if (!row) fail(400, "This loan has no EMI in that month");
  if (row.balance !== undefined) fail(409, `The EMI of ${month} is already ${row.status.toLowerCase()}`);
  if (!Number.isInteger(amount) || amount < 1) fail(400, "EMI must be a whole number above 0. For no EMI in this month, use Skip.");
  // What is still to pay when this month comes.
  const before = state.schedule.filter((r) => r.type === "EMI" && r.balance === undefined && r.month < month).reduce((sum, r) => sum + r.amount, 0);
  if (amount > state.balance - before) fail(400, `Only ${rupees(state.balance - before)} is left to pay in that month`);
  if (amount === row.amount) fail(400, `The EMI of ${month} is already ${rupees(amount)}`);
  await mustNotBeSaved(month);
  const by = await username(req);
  loan.emiChanges = loan.emiChanges.filter((c) => c.month !== month);
  if (amount !== state.emi) loan.emiChanges.push({ month, amount, reason, by, at: new Date() });
  log(loan, by, `EMI of ${month} changed from ${rupees(row.amount)} to ${rupees(amount)}: ${reason}`);
  await loan.save();
  res.status(201).json(withState(loan));
});

// DELETE /api/loans/requests/:id/emi-changes/:month -- back to the usual EMI.
export const undoEmiChange = handle(async (req, res) => {
  const loan = await findInScope(req);
  const { month } = req.params;
  if (!loan.emiChanges.some((c) => c.month === month)) fail(404, "The EMI of that month is not changed");
  if (loan.payments.some((p) => p.kind === "EMI" && p.month === month)) fail(409, `The EMI of ${month} is already recorded. Remove that payment first.`);
  loan.emiChanges = loan.emiChanges.filter((c) => c.month !== month);
  log(loan, await username(req), `EMI of ${month} back to the usual amount`);
  await loan.save();
  res.json(withState(loan));
});

// GET /api/loans/emis?month=YYYY-MM -> every loan with an EMI in that month:
// { month, canRecord, rows: [{ loanId, employeeId, code, name, department, amount, status, balance, earlier }] }
// earlier: EMIs of months before this one that nobody has recorded.
export const monthEmis = handle(async (req, res) => {
  const thisMonth = todayIST().slice(0, 7);
  const month = String(req.query.month || thisMonth);
  if (!MONTH.test(month)) fail(400, "Pick a month");
  const match = { status: "Approved", paidOn: { $gt: "" } };
  const ids = await scopeIds(req);
  if (ids) match.employeeId = { $in: [...ids] };
  const loans = await LoanRequest.find(match, { history: 0 }).sort({ name: 1 }).lean();
  const rows = [];
  for (const loan of loans) {
    const state = loanState(loan, thisMonth);
    const row = state.schedule.find((r) => r.type === "EMI" && r.month === month);
    if (!row) continue;
    const earlier = state.schedule.filter((r) => r.status === "Not recorded" && r.month < month);
    rows.push({
      loanId: String(loan._id),
      employeeId: loan.employeeId,
      code: loan.code,
      name: loan.name,
      department: loan.department,
      amount: row.amount,
      status: row.status,
      note: row.note || "",
      changed: Boolean(row.changed),
      balance: state.balance,
      earlier: { count: earlier.length, amount: earlier.reduce((sum, r) => sum + r.amount, 0) }
    });
  }
  res.json({ month, thisMonth, canRecord: month <= thisMonth, rows });
});

// POST /api/loans/emis { month, date, rows: [{ loanId, amount }] } -- EMIs cut
// from that month's salary. Each loan is saved on its own: one that cannot be
// saved is reported in failed and the others still go in.
export const recordEmis = handle(async (req, res) => {
  const { month, rows } = req.body || {};
  if (!MONTH.test(String(month || ""))) fail(400, "Pick a month");
  if (month > todayIST().slice(0, 7)) fail(400, "This month has not started yet. For money paid early, add an extra payment on the loan.");
  if (!Array.isArray(rows) || !rows.length) fail(400, "Tick at least one EMI");
  if (rows.length > 2000) fail(400, "Too many EMIs at once");
  await mustNotBeSaved(month);
  const date = checkDate(req.body.date || todayIST(), "salary");
  const [by, ids] = await Promise.all([username(req), scopeIds(req)]);
  const failed = [];
  let saved = 0;
  let total = 0;
  for (const row of rows) {
    const loan = await LoanRequest.findById(String(row?.loanId || "")).catch(() => null);
    try {
      if (!loan) fail(404, "No such loan");
      if (ids && !ids.has(loan.employeeId)) fail(403, "This employee is outside your department");
      const state = mustBeRunning(loan);
      const due = state.schedule.find((r) => r.type === "EMI" && r.month === month);
      if (!due) fail(400, "No EMI in this month");
      if (due.balance !== undefined) fail(409, `EMI already ${due.status.toLowerCase()}`);
      const payment = { kind: "EMI", month, date, amount: Number(row.amount), mode: "Salary", by };
      addPayment(loan, state, payment);
      log(loan, by, `EMI of ${month} recorded: ${rupees(payment.amount)}`);
      await loan.save();
      saved += 1;
      total += payment.amount;
      notifyEmployee(loan.employeeId, "loans");
    } catch (error) {
      if (!(error instanceof HttpError) && error?.name !== "VersionError") throw error;
      failed.push({ loanId: String(row?.loanId || ""), name: loan?.name || "", message: error instanceof HttpError ? error.message : "Someone else just changed this loan" });
    }
  }
  res.json({ saved, total, failed });
});

// ---------- employee app: /api/me/loans (req.employeeId from the login key) ----------

// GET /api/me/loans -> { limits, requests: [...] } (the employee's own, newest
// first; an approved one has state: balance, EMIs left, schedule)
export const myLoans = handle(async (req, res) => {
  const requests = await LoanRequest.find({ employeeId: req.employeeId }, { __v: 0, history: 0, decidedBy: 0, form: 0, chequesReturnedOn: 0 }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({
    limits: LOAN_LIMITS,
    // The schedule carries what the employee needs; who recorded it stays with HR.
    requests: requests.map(({ payments, skips, emiChanges, ...loan }) => ({ ...loan, state: loanState({ ...loan, payments, skips, emiChanges }) }))
  });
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
