import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import Holiday from "../holidays/models/Holiday.js";
import User from "../users/models/User.js";
import { LeaveAdjustment, LeaveApplication, LeaveQuota } from "../leave/models/Leave.js";
import { allTypes } from "../leave/leave.controller.js";
import { fyOf, leaveDays, registerLeaveMarks, registerLeaveUse } from "../leave/leaveDays.js";
import { LoanRequest } from "../loan/models/LoanRequest.js";
import { monthRecords } from "../dailyRegister/attendanceCache.js";
import { profileInScope, registerScope } from "../dailyRegister/registerScope.js";
import { fetchPaySheet } from "../paySheet/paySheet.controller.js";
import { isWorkingOn, professionalTax, salaryOn, workSpans } from "../utils/salaryFormulas.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { addDays, computeFnf, toDmy, toIso, workingDaysAfter } from "./fnfCalc.js";
import { DEFAULT_FNF_RULES, cleanFnfRules, loadFnfRules, saveFnfRules } from "./fnfRules.js";
import { FnfSettlement } from "./models/FnfSettlement.js";

// Payroll > F&F Settlement (/api/fnf): the Full and Final settlement of an
// employee who left (People > Employee Exit). HR prepares a draft (figures
// worked out from the exit, Daily Register, leave balance, salary split and
// BC365 loan balance; any input or amount may be changed with a remark),
// someone with fnf.approve approves it (figures frozen) and marks it paid.
// For someone still working, an estimate for a chosen last working day can
// be seen, never saved. A user limited to some Daily Register departments
// (Users page) sees only those employees.

const DMY = /^\d{2}-\d{2}-\d{4}$/;
const EXIT_TYPES = ["Resigned", "Terminated", "Retired", "Absconding", "Death", "Contract end"];
const NOTICE = ["Yes", "No", "Waived"];
const LINE_KEY = /^(salary|gratuity|pf|esic|pt|notice|loan|tds|(encash|excess):[A-Z][A-Z0-9]{0,5})$/;
const LEAVE_CODE = /^[A-Z][A-Z0-9]{0,5}$/;
const PAIR_KEY = /^pair\d+$/;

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

async function username(req) {
  const user = await User.findById(req.session.userId, { username: 1 }).lean();
  return user?.username || "";
}

// A promise, or a rejection after ms (the work itself carries on).
const within = (promise, ms) =>
  Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error("timed out")), ms).unref())]);

const cosecIdOf = (profile) => String(profile.initialsNo || profile.employeeId).trim();
const punched = (record) => Object.keys(record).some((key) => PAIR_KEY.test(key) && (record[key]?.IN || record[key]?.OUT));

// The employee, if this user may see them.
async function profileFor(req, employeeId) {
  const profile = await EmployeeProfile.findOne({ employeeId }).lean();
  if (!profile) fail(404, `Employee ${employeeId} not found`);
  const scope = await registerScope(req);
  if (scope && !profileInScope(scope, new Set(scope.ids), profile)) fail(403, "This employee is outside your department");
  return profile;
}

// The exit a settlement is for: the one with that last working day
// ("DD-MM-YYYY"), else the latest. null when there is none.
function exitOf(profile, lwd) {
  const exits = profile.exits || [];
  if (lwd) return exits.find((e) => e.lastWorkingDay === lwd) || null;
  return exits.at(-1) || null;
}

// BC365 G/L 1602 closing balance of the financial year (Loans (BC365)).
async function bc365Loan(cosecId, fy) {
  try {
    const rows = await within(fetchPaySheet(3, `${fy}-04-01`, `${fy + 1}-03-31`), 15000);
    const mine = (Array.isArray(rows) ? rows : []).filter((row) => String(row.initials ?? "").trim() === cosecId);
    const balance = Math.round(mine.reduce((s, row) => s + (Number(row.closingBalance) || 0), 0) * 100) / 100;
    return {
      balance,
      note: mine.length
        ? `BC365 G/L 1602 closing balance ₹${balance.toLocaleString("en-IN")} (FY ${fy}-${String((fy + 1) % 100).padStart(2, "0")})`
        : "No loan in BC365 G/L 1602 this year"
    };
  } catch (error) {
    return { balance: 0, note: "BC365 not reached", error: error.message === "timed out" ? "BC365 is slow; open again in a minute" : error.message };
  }
}

// Everything the calculation needs, read from the database, then the
// calculation itself. exit: { exitType, resignationDate, noticeServed } with
// "DD-MM-YYYY" dates; lwd "DD-MM-YYYY".
async function workOut(profile, exit, lwd, saved, rules) {
  if (!DMY.test(profile.joiningDate || "")) fail(400, `${profile.name} has no joining date on the Employees page`);
  const lwdIso = toIso(lwd);
  const span = workSpans(profile).find((s) => s.from && s.from <= lwdIso && (!s.to || s.to >= lwdIso));
  if (!span) fail(400, `${profile.name} was not on the rolls on ${lwd}`);
  const cosecId = cosecIdOf(profile);
  const split = salaryOn(profile, lwdIso);

  const monthStart = `${lwdIso.slice(0, 8)}01`;
  const fy = fyOf(lwdIso);
  const fyStart = `${fy}-04-01`;
  const fyEnd = `${fy + 1}-03-31`;
  const [yyyy, mm] = lwdIso.split("-");

  const [records, holidayRows, types, apps, quotas, adjustments, hrmsLoans, loan, registerMarks] = await Promise.all([
    within(monthRecords(mm, yyyy), 25000).catch(() => null),
    Holiday.find({ date: { $gte: monthStart, $lte: addDays(lwdIso, 45) } }, { _id: 0, date: 1, name: 1 }).lean(),
    allTypes(),
    LeaveApplication.find(
      { employeeId: cosecId, status: "Approved", fromDate: { $lte: fyEnd }, toDate: { $gte: fyStart } },
      { _id: 0, employeeId: 1, type: 1, fromDate: 1, toDate: 1, halfDay: 1 }
    ).lean(),
    LeaveQuota.find({ employeeId: cosecId }, { _id: 0, type: 1, days: 1 }).lean(),
    LeaveAdjustment.find({ employeeId: cosecId, fy }, { _id: 0, type: 1, days: 1 }).lean(),
    LoanRequest.find({ employeeId: cosecId, status: "Approved", closedAt: null }, { _id: 0, approvedAmount: 1, startMonth: 1 }).lean(),
    rules.loanFromBc365 ? bc365Loan(cosecId, fy) : Promise.resolve({ balance: 0, note: "BC365 loan balance switched off (F&F Rules)" }),
    // Leave clicked in the Attendance Register, up to the last working day.
    registerLeaveMarks({ employeeId: cosecId, date: { $gte: fyStart, $lte: lwdIso } })
  ]);

  const present = new Set();
  for (const record of records || []) {
    if (String(record.ID) === cosecId && punched(record)) present.add(toIso(record.Date));
  }
  const holidays = new Map(holidayRows.map((h) => [h.date, h.name]));
  const shareOf = new Map(types.map((t) => [t.code, t.payShare]));
  const used = {};
  const leaveDayMap = new Map();
  for (const app of apps) {
    for (const day of leaveDays(app)) {
      if (day.date < fyStart || day.date > fyEnd || day.date > lwdIso) continue;
      used[app.type] = (used[app.type] || 0) + day.value;
      if (day.date >= monthStart) leaveDayMap.set(day.date, { type: app.type, half: Boolean(app.halfDay), payShare: shareOf.get(app.type) ?? 0 });
    }
  }
  // A day an approved application covers counts once (registerLeaveUse).
  for (const [key, days] of registerLeaveUse(registerMarks, apps)) {
    const code = key.split("|")[1];
    used[code] = (used[code] || 0) + days;
  }

  return computeFnf({
    rules,
    lwd: lwdIso,
    serviceFrom: span.from,
    person: { employmentType: profile.employmentType || "", weeklyOff: profile.weeklyOff || "Sunday" },
    split,
    exit: { exitType: exit.exitType, resignationDate: toIso(exit.resignationDate || ""), noticeServed: exit.noticeServed },
    attendance: { known: Boolean(records), present },
    holidays,
    leaveDays: leaveDayMap,
    leave: {
      fyStart,
      fyEnd,
      types,
      quota: Object.fromEntries(quotas.map((q) => [q.type, q.days])),
      adjust: Object.fromEntries(adjustments.map((a) => [a.type, a.days])),
      used
    },
    loan: { ...loan, hrms: hrmsLoans.map((l) => ({ amount: l.approvedAmount, startMonth: l.startMonth })) },
    ptFor: professionalTax,
    inputs: saved?.inputs,
    overrides: saved?.overrides,
    extras: saved?.extras
  });
}

// What the settlement screen shows for one employee and exit.
async function screen(req, employeeId, lwdAsked, estimateExit) {
  const [profile, { rules }] = await Promise.all([profileFor(req, employeeId), loadFnfRules()]);
  let exit = exitOf(profile, lwdAsked);
  let estimate = false;
  if (!exit) {
    if (!lwdAsked) fail(400, `${profile.name} has no exit. Pick a last working day for an estimate.`);
    if (!DMY.test(lwdAsked)) fail(400, "Last working day must be a date like 31-12-2026");
    if (!isWorkingOn(profile, lwdAsked)) fail(400, `${profile.name} is not on the rolls on ${lwdAsked}`);
    exit = { exitType: "Resigned", resignationDate: "", noticeServed: "Yes", reason: "", ...estimateExit, lastWorkingDay: lwdAsked };
    estimate = true;
  }
  const saved = estimate ? null : await FnfSettlement.findOne({ employeeId, lastWorkingDay: exit.lastWorkingDay }).lean();
  const frozen = Boolean(saved?.snapshot && saved.status !== "Draft");
  const result = frozen ? saved.snapshot : await workOut(profile, exit, exit.lastWorkingDay, saved, rules);
  return {
    employee: {
      employeeId: profile.employeeId,
      cosecId: cosecIdOf(profile),
      name: profile.name,
      salutation: profile.salutation || "",
      department: profile.department || "",
      designation: profile.designation || "",
      employmentType: profile.employmentType || "",
      joiningDate: profile.joiningDate || "",
      pan: profile.pan || "",
      uanNo: profile.uanNo || "",
      bank: { bankName: profile.bank?.bankName || "", accountNo: profile.bank?.accountNo || "", ifscCode: profile.bank?.ifscCode || "" }
    },
    exit: {
      exitType: exit.exitType || "",
      resignationDate: exit.resignationDate || "",
      lastWorkingDay: exit.lastWorkingDay,
      reason: exit.reason || "",
      noticeServed: exit.noticeServed || "",
      rejoinDate: exit.rejoinDate || ""
    },
    estimate,
    settlement: saved ? { ...saved, snapshot: undefined } : null,
    frozen,
    result,
    rules: frozen ? saved.snapshot.rules || rules : rules
  };
}

// ---------- list ----------

// GET /api/fnf -> { rows: [one per exit], working: [{ employeeId, cosecId, name, department, designation }] }
export const listSettlements = handle(async (req, res) => {
  const [profiles, saved, holidayRows, { rules }, scope] = await Promise.all([
    EmployeeProfile.find(
      {},
      { employeeId: 1, initialsNo: 1, name: 1, department: 1, designation: 1, weeklyOff: 1, exits: 1 }
    ).lean(),
    FnfSettlement.find({}, { employeeId: 1, lastWorkingDay: 1, status: 1, net: 1, updatedAt: 1, paidOn: 1 }).lean(),
    Holiday.find({}, { _id: 0, date: 1 }).lean(),
    loadFnfRules(),
    registerScope(req)
  ]);
  const ids = scope ? new Set(scope.ids) : null;
  const mine = scope ? profiles.filter((p) => profileInScope(scope, ids, p)) : profiles;
  const byKey = new Map(saved.map((s) => [`${s.employeeId}|${s.lastWorkingDay}`, s]));
  const holidays = new Set(holidayRows.map((h) => h.date));

  const rows = [];
  const working = [];
  for (const p of mine) {
    const exits = p.exits || [];
    if (!exits.length || exits.at(-1).rejoinDate) {
      working.push({ employeeId: p.employeeId, cosecId: cosecIdOf(p), name: p.name, department: p.department || "", designation: p.designation || "" });
    }
    for (const exit of exits) {
      const s = byKey.get(`${p.employeeId}|${exit.lastWorkingDay}`);
      rows.push({
        employeeId: p.employeeId,
        cosecId: cosecIdOf(p),
        name: p.name,
        department: p.department || "",
        designation: p.designation || "",
        exitType: exit.exitType || "",
        resignationDate: exit.resignationDate || "",
        lastWorkingDay: exit.lastWorkingDay,
        noticeServed: exit.noticeServed || "",
        rejoinDate: exit.rejoinDate || "",
        payBy: DMY.test(exit.lastWorkingDay || "")
          ? toDmy(workingDaysAfter(toIso(exit.lastWorkingDay), rules.payWithinDays, p.weeklyOff || "Sunday", holidays))
          : "",
        status: s?.status || "Not started",
        net: s?.net ?? null,
        paidOn: s?.paidOn || "",
        updatedAt: s?.updatedAt || null
      });
    }
  }
  rows.sort((a, b) => toIso(b.lastWorkingDay).localeCompare(toIso(a.lastWorkingDay)) || a.name.localeCompare(b.name));
  working.sort((a, b) => a.name.localeCompare(b.name));
  res.json({ rows, working, payWithinDays: rules.payWithinDays });
});

// ---------- one settlement ----------

// GET /api/fnf/:employeeId?lwd=DD-MM-YYYY -- the settlement of that exit
// (latest exit when lwd is left out). For someone still working: an estimate
// for that last working day (also exitType, noticeServed, resignationDate).
export const getSettlement = handle(async (req, res) => {
  const q = req.query;
  const estimateExit = {};
  if (EXIT_TYPES.includes(q.exitType)) estimateExit.exitType = q.exitType;
  if (NOTICE.includes(q.noticeServed)) estimateExit.noticeServed = q.noticeServed;
  if (DMY.test(q.resignationDate || "")) estimateExit.resignationDate = q.resignationDate;
  res.json(await screen(req, req.params.employeeId, q.lwd ? String(q.lwd) : "", estimateExit));
});

function cleanNumber(value, label, max) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max) fail(400, `${label} must be a number from 0 to ${max}`);
  return Math.round(n * 100) / 100;
}

function cleanDraft(body) {
  const b = body || {};
  const i = b.inputs || {};
  const encashDays = {};
  for (const [code, days] of Object.entries(i.encashDays || {})) {
    if (!LEAVE_CODE.test(code)) fail(400, "Unknown leave type");
    const n = cleanNumber(days, `${code} days to pay`, 365);
    if (n !== null) encashDays[code] = n;
  }
  const inputs = {
    paidDays: cleanNumber(i.paidDays, "Paid days", 31),
    encashDays,
    noticeShortDays: cleanNumber(i.noticeShortDays, "Notice days not served", 365),
    loanBalance: cleanNumber(i.loanBalance, "Loan balance", 100000000)
  };

  const overrides = {};
  for (const [key, o] of Object.entries(b.overrides || {})) {
    if (!LINE_KEY.test(key)) fail(400, "Unknown F&F line");
    const amount = cleanNumber(o?.amount, "Amount", 100000000);
    if (amount === null) continue;
    const remark = String(o?.remark ?? "").trim().slice(0, 200);
    if (!remark) fail(400, "Write why the amount was changed (remark)");
    overrides[key] = { amount, remark };
  }

  const extrasIn = Array.isArray(b.extras) ? b.extras : [];
  if (extrasIn.length > 30) fail(400, "At most 30 added lines");
  const extras = extrasIn.map((x, n) => {
    const label = String(x?.label ?? "").trim().slice(0, 80);
    if (!label) fail(400, `Added line ${n + 1} needs a name`);
    const amount = cleanNumber(x?.amount, `${label}: amount`, 100000000);
    if (amount === null) fail(400, `${label}: enter the amount`);
    const id = /^[a-z0-9]{1,20}$/i.test(String(x?.id ?? "")) ? String(x.id) : Math.random().toString(36).slice(2, 10);
    return {
      id,
      side: x?.side === "deduction" ? "deduction" : "earning",
      label,
      amount,
      remark: String(x?.remark ?? "").trim().slice(0, 200)
    };
  });
  return { inputs, overrides, extras, notes: String(b.notes ?? "").trim().slice(0, 1000) };
}

// The saved settlement of a real exit (lastWorkingDay in the body).
async function exitAndSaved(req) {
  const lwd = String(req.body?.lastWorkingDay ?? "");
  if (!DMY.test(lwd)) fail(400, "lastWorkingDay is required");
  const profile = await profileFor(req, req.params.employeeId);
  const exit = exitOf(profile, lwd);
  if (!exit) fail(400, `${profile.name} has no exit with last working day ${lwd}`);
  const saved = await FnfSettlement.findOne({ employeeId: profile.employeeId, lastWorkingDay: lwd });
  return { profile, exit, lwd, saved };
}

// PUT /api/fnf/:employeeId { lastWorkingDay, inputs, overrides, extras, notes } -- save the draft.
export const saveDraft = handle(async (req, res) => {
  const { profile, exit, lwd, saved } = await exitAndSaved(req);
  if (saved && saved.status !== "Draft") fail(409, `This F&F is already ${saved.status}`);
  const draft = cleanDraft(req.body);
  const { rules } = await loadFnfRules();
  const result = await workOut(profile, exit, lwd, draft, rules);
  const by = await username(req);
  const doc = saved || new FnfSettlement({ employeeId: profile.employeeId, lastWorkingDay: lwd });
  Object.assign(doc, draft, {
    cosecId: cosecIdOf(profile),
    name: profile.name,
    department: profile.department || "",
    status: "Draft",
    net: result.totals.net,
    history: [...(doc.history || []), { at: new Date(), by, action: saved ? "Saved" : "Started", note: "" }]
  });
  doc.markModified("inputs");
  doc.markModified("overrides");
  await doc.save();
  res.json(await screen(req, profile.employeeId, lwd));
});

// POST /api/fnf/:employeeId/approve { lastWorkingDay } -- freezes the figures.
export const approve = handle(async (req, res) => {
  const { profile, exit, lwd, saved } = await exitAndSaved(req);
  if (!saved) fail(400, "Save the draft first");
  if (saved.status !== "Draft") fail(409, `This F&F is already ${saved.status}`);
  const { rules } = await loadFnfRules();
  const result = await workOut(profile, exit, lwd, saved, rules);
  const by = await username(req);
  saved.snapshot = { ...result, rules, at: new Date() };
  saved.status = "Approved";
  saved.net = result.totals.net;
  saved.approvedBy = by;
  saved.approvedAt = new Date();
  saved.history = [...saved.history, { at: new Date(), by, action: "Approved", note: "" }];
  await saved.save();
  res.json(await screen(req, profile.employeeId, lwd));
});

// POST /api/fnf/:employeeId/send-back { lastWorkingDay, note } -- Approved -> Draft.
export const sendBack = handle(async (req, res) => {
  const { profile, lwd, saved } = await exitAndSaved(req);
  if (!saved || saved.status !== "Approved") fail(409, "Only an approved F&F can be sent back");
  const note = String(req.body?.note ?? "").trim().slice(0, 300);
  if (!note) fail(400, "Write what needs changing");
  const by = await username(req);
  saved.status = "Draft";
  saved.snapshot = null;
  saved.approvedBy = "";
  saved.approvedAt = null;
  saved.history = [...saved.history, { at: new Date(), by, action: "Sent back", note }];
  await saved.save();
  res.json(await screen(req, profile.employeeId, lwd));
});

// POST /api/fnf/:employeeId/paid { lastWorkingDay, paidOn "DD-MM-YYYY", paymentRef }
export const markPaid = handle(async (req, res) => {
  const { profile, lwd, saved } = await exitAndSaved(req);
  if (!saved || saved.status !== "Approved") fail(409, "Approve the F&F before marking it paid");
  const paidOn = String(req.body?.paidOn ?? "").trim();
  if (!DMY.test(paidOn)) fail(400, "Paid on must be a date like 05-01-2027");
  const paymentRef = String(req.body?.paymentRef ?? "").trim().slice(0, 80);
  if (!paymentRef) fail(400, "Enter the BC365 voucher or bank reference");
  const by = await username(req);
  Object.assign(saved, { status: "Paid", paidOn, paymentRef, paidBy: by });
  saved.history = [...saved.history, { at: new Date(), by, action: "Paid", note: `${paidOn}, ${paymentRef}` }];
  await saved.save();
  res.json(await screen(req, profile.employeeId, lwd));
});

// DELETE /api/fnf/:employeeId?lwd=DD-MM-YYYY -- throw a draft away.
export const deleteDraft = handle(async (req, res) => {
  const lwd = String(req.query.lwd ?? "");
  await profileFor(req, req.params.employeeId);
  const saved = await FnfSettlement.findOne({ employeeId: req.params.employeeId, lastWorkingDay: lwd });
  if (!saved) fail(404, "No saved F&F");
  if (saved.status !== "Draft") fail(409, saved.status === "Paid" ? "This F&F is paid and can't be deleted" : "This F&F is approved; send it back first");
  await saved.deleteOne();
  res.json({ ok: true });
});

// ---------- rules ----------

// GET /api/fnf/rules -> { rules, defaults, leaveTypes, exitTypes, updatedAt, updatedBy }
export const getRules = handle(async (req, res) => {
  const [saved, types] = await Promise.all([loadFnfRules(), allTypes()]);
  res.json({
    ...saved,
    defaults: DEFAULT_FNF_RULES,
    leaveTypes: types.map((t) => ({ code: t.code, name: t.name, active: t.active !== false, paid: t.paid })),
    exitTypes: EXIT_TYPES
  });
});

// PUT /api/fnf/rules { ...rules } -- admins only.
export const putRules = handle(async (req, res) => {
  const types = await allTypes();
  const { rules, error } = cleanFnfRules(req.body, types.map((t) => t.code));
  if (error) fail(400, error);
  const saved = await saveFnfRules(rules, await username(req));
  res.json({ ...saved, defaults: DEFAULT_FNF_RULES, leaveTypes: types.map((t) => ({ code: t.code, name: t.name, active: t.active !== false, paid: t.paid })), exitTypes: EXIT_TYPES });
});

// For employee.controller.js: may this exit be undone? A settlement already
// approved or paid blocks it; a draft is thrown away with the exit.
export async function fnfBlocksUndo(employeeId, lastWorkingDay) {
  const saved = await FnfSettlement.findOne({ employeeId, lastWorkingDay }, { status: 1 }).lean();
  if (!saved) return "";
  if (saved.status === "Paid") return "The F&F for this exit is already paid, so the exit can't be undone.";
  if (saved.status !== "Draft") return "The F&F for this exit is approved. Send it back on Payroll > F&F Settlement first.";
  await FnfSettlement.deleteOne({ _id: saved._id });
  return "";
}
