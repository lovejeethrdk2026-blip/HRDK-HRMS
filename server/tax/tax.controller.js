import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { registerScope } from "../dailyRegister/registerScope.js";
import { fetchPaySheet, PaySheetError } from "../paySheet/paySheet.controller.js";
import User from "../users/models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { TaxDeclaration } from "./models/TaxDeclaration.js";
import { ageGroup, computeTax, computeTds } from "./taxCalc.js";
import { DEFAULT_RULES, LAW, RuleError, SECTIONS, SECTION_KEYS, fyMonths, fyOf, isFy, rulesFor, saveRules } from "./taxRules.js";

// Income Tax (TDS on salary, s.392 of the Income-tax Act 2025 / old s.192):
//   GET  /api/tax/rules?fy=2026-27          rates, slabs, limits of a year
//   PUT  /api/tax/rules/:fy                 HR (admin) saves them
//   GET  /api/tax/working?fy=&upto=YYYY-MM  every employee's TDS working
//   PUT  /api/tax/declarations/:fy/:id      HR saves one employee's declaration
// Salary and TDS already deducted come from Pay Sheet 1 (BC365, through the
// Pay Sheet app and its cache), PAN and the rest from the employee master,
// investments from tax_declarations. Nothing is written to BC365.

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => {
  throw new HttpError(status, message);
};
export const handle = (fn) =>
  asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
      if (error instanceof RuleError) return res.status(400).json({ message: error.message });
      if (error instanceof PaySheetError) return res.status(502).json({ message: error.message });
      throw error;
    }
  });

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const DATE = /^(\d{2})-(\d{2})-(\d{4})$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthText = (ym) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const rupees = (n) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => Number(v) || 0;

async function username(req) {
  const user = await User.findById(req.session.userId, { username: 1 }).lean();
  return user?.username || "";
}

export function pickFy(value) {
  const fy = String(value || fyOf());
  if (!isFy(fy)) fail(400, "Financial year must look like 2026-27");
  return fy;
}

// The years offered: from 2026-27 (first year of the new Act) to next year.
function yearList() {
  const now = Number(fyOf().slice(0, 4));
  const years = [];
  for (let y = 2026; y <= Math.max(now + 1, 2026); y++) years.push(`${y}-${String((y + 1) % 100).padStart(2, "0")}`);
  return years;
}

// India's current month, "YYYY-MM".
const thisMonth = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);

// ---------- rules ----------

// GET /api/tax/rules?fy=2026-27
export const getRules = handle(async (req, res) => {
  const fy = pickFy(req.query.fy);
  res.json({ ...(await rulesFor(fy)), years: yearList(), sections: SECTIONS, law: LAW, defaults: DEFAULT_RULES });
});

// PUT /api/tax/rules/:fy  { ...values }
export const putRules = handle(async (req, res) => {
  const fy = pickFy(req.params.fy);
  const saved = await saveRules(fy, req.body, await username(req));
  res.json({ ...saved, years: yearList(), sections: SECTIONS, law: LAW, defaults: DEFAULT_RULES });
});

// ---------- salary from BC365 ----------

// One Pay Sheet 1 row's amounts in the groups the working needs.
function amountsOf(row) {
  const v = (k) => num(row[k]);
  const basic = v("basicWages") + v("basicSalary");
  const hra = v("houseRentAllowanceWages") + v("houseRentAllowanceSalary");
  // Paid now and then, so not projected for the months left.
  const irregular = v("overtimeWages") + v("overtimeSalary") + v("bonusWages") + v("bonusSalary") + v("incentiveWages") + v("incentives");
  const gross = v("totalEarnings");
  return {
    gross,
    basic,
    hra,
    irregular,
    other: gross - basic - hra - irregular, // transport, special, statutory bonus, stipend ...
    pf: v("pfEmployee"),
    pt: v("professionalTax"),
    tds: v("tdsOnSalary")
  };
}
const ZERO = { gross: 0, basic: 0, hra: 0, irregular: 0, other: 0, pf: 0, pt: 0, tds: 0 };
const add = (a, b) => Object.fromEntries(Object.keys(ZERO).map((k) => [k, r2(num(a[k]) + num(b[k]))]));

// Pay Sheet 1 of each month of the year up to now: { "2026-04": rows, ... }.
async function payByMonth(fy) {
  const now = thisMonth();
  const months = fyMonths(fy).filter((m) => m <= now);
  const out = {};
  for (let i = 0; i < months.length; i += 4) {
    const batch = months.slice(i, i + 4);
    const sheets = await Promise.all(
      batch.map((m) => {
        const [y, mo] = m.split("-").map(Number);
        const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
        return fetchPaySheet(1, `${m}-01`, `${m}-${String(last).padStart(2, "0")}`);
      })
    );
    batch.forEach((m, k) => (out[m] = Array.isArray(sheets[k]) ? sheets[k] : []));
  }
  return out;
}

// The last month whose payroll looks fully posted: total pay at least half of
// the year's biggest month (a month still being posted shows far less).
function autoUpto(monthTotals) {
  const max = Math.max(0, ...Object.values(monthTotals));
  if (!max) return "";
  return Object.keys(monthTotals)
    .sort()
    .filter((m) => monthTotals[m] >= max / 2)
    .pop();
}

const dateToYm = (d) => {
  const m = DATE.exec(String(d ?? ""));
  return m ? `${m[3]}-${m[2]}` : "";
};

// ---------- the working ----------

// GET /api/tax/working?fy=2026-27&upto=2026-10
export const getWorking = handle(async (req, res) => {
  const fy = pickFy(req.query.fy);
  const scope = await registerScope(req);
  res.json(await computeWorking({ fy, upto: req.query.upto, only: scope ? new Set(scope.ids) : null }));
});

// The year's working for every employee (only: a Set of Matrix IDs to keep,
// or null for all). upto: "YYYY-MM", "" (nothing posted) or undefined (auto).
// Also used by the employee app for one employee (myTax.js) and by Add
// Employee's TDS check (getEstimate). overrides: { [Matrix ID]: { basis } }
// -- the monthly pay to project with instead of BC365's last month (a salary
// being changed on the form).
export async function computeWorking({ fy, upto: uptoAsked, only = null, overrides = null }) {
  const months = fyMonths(fy);
  const onlyIds = only ? [...only] : null;
  const [{ values: rules }, pay, profiles, declarations] = await Promise.all([
    rulesFor(fy),
    payByMonth(fy),
    EmployeeProfile.find(
      onlyIds ? { $or: [{ initialsNo: { $in: onlyIds } }, { employeeId: { $in: onlyIds } }] } : {},
      { employeeId: 1, initialsNo: 1, name: 1, department: 1, designation: 1, pan: 1, joiningDate: 1, exits: 1, salary: 1 }
    ).lean(),
    TaxDeclaration.find(onlyIds ? { fy, employeeId: { $in: onlyIds } } : { fy }, { __v: 0 }).lean()
  ]);

  // Which months count as paid ("actual"); the rest of the year is projected.
  const monthTotals = {};
  for (const [m, rows] of Object.entries(pay)) monthTotals[m] = rows.reduce((s, row) => s + num(row.totalEarnings), 0);
  const auto = autoUpto(monthTotals);
  const upto = uptoAsked === undefined ? auto : String(uptoAsked);
  if (upto && (!MONTH.test(upto) || !months.includes(upto) || upto > thisMonth())) fail(400, "Pick a month of this year, up to now");
  const actualMonths = upto ? months.filter((m) => m <= upto) : [];
  const monthsLeft = 12 - actualMonths.length;
  const tdsMonth = months[actualMonths.length] || "";
  // Apr = 1 ... Mar = 12, so the cut-off compares across the year end.
  const fyIndex = (calendarMonth) => ((calendarMonth + 8) % 12) + 1;
  const afterCutoff = !tdsMonth || fyIndex(Number(tdsMonth.slice(5, 7))) >= fyIndex(rules.proofCutoffMonth);
  const cutoffText = MONTH_NAMES[rules.proofCutoffMonth - 1];

  // Pay per employee (Matrix ID = BC365 Initials No.) and month.
  const byEmp = new Map();
  for (const m of actualMonths) {
    for (const row of pay[m] || []) {
      const id = String(row.initials ?? "").trim();
      if (!id) continue; // postings with no employee
      if (!byEmp.has(id)) byEmp.set(id, { name: String(row.employeeName ?? "").trim(), code: String(row.empCode ?? "").trim(), months: {} });
      const e = byEmp.get(id);
      e.months[m] = add(e.months[m] || ZERO, amountsOf(row));
    }
  }

  const profileOf = new Map();
  for (const p of profiles) profileOf.set(String(p.initialsNo || p.employeeId).trim(), p);
  const declOf = new Map(declarations.map((d) => [d.employeeId, d]));
  const fyStart = `${fy.slice(0, 4)}-04`;
  const ids = new Set([...byEmp.keys()]);
  for (const [id, p] of profileOf) {
    const left = (p.exits || []).filter((x) => !x.rejoinDate).map((x) => dateToYm(x.lastWorkingDay)).pop();
    const joined = dateToYm(p.joiningDate);
    if ((!left || left >= fyStart) && (!joined || joined <= months[11])) ids.add(id);
  }
  for (const id of declOf.keys()) ids.add(id);
  const allowed = only;

  const rows = [];
  let noTaxCount = 0;
  for (const id of ids) {
    if (allowed && !allowed.has(id)) continue;
    const p = profileOf.get(id);
    const e = byEmp.get(id);
    const decl = declOf.get(id);
    const flags = [];
    // hr: only for HR (the employee app leaves it out). taxOnly: only matters
    // when tax is due -- dropped for an employee with no tax and no TDS.
    const flag = (level, text, hr = false, taxOnly = false) => flags.push({ level, text, ...(hr && { hr }), ...(taxOnly && { taxOnly }) });

    const pan = String(p?.pan || "").trim().toUpperCase();
    const panOk = PAN.test(pan);
    if (!p) flag("warn", "Not on the HRMS employee master: add the employee to get PAN and details", true);
    if (!panOk) flag("error", `${pan ? "PAN looks wrong" : "PAN missing"}: TDS at least ${rules.noPanRate}% of taxable income (old s.206AA)`, false, true);
    const exit = (p?.exits || []).filter((x) => !x.rejoinDate).pop();
    const exitYm = dateToYm(exit?.lastWorkingDay);
    const leftAlready = Boolean(exitYm) && (!tdsMonth || exitYm < tdsMonth);

    // ----- salary: paid months, then the months left projected -----
    const monthly = actualMonths.map((m) => ({ month: m, actual: true, ...(e?.months[m] || ZERO) }));
    const ytd = monthly.reduce((s, m) => add(s, m), ZERO);
    const paidMonths = monthly.filter((m) => m.gross > 0);
    const last = paidMonths.at(-1);
    let basis = null;
    const forced = overrides?.[id]?.basis;
    // Paid this year but not in the last posted month: most likely left, so
    // nothing is projected (flagged, in case they are only on unpaid leave).
    const stopped = !forced && Boolean(last && upto && last.month < upto);
    if (forced) {
      basis = { from: "form", month: "", basic: num(forced.basic), hra: num(forced.hra), other: num(forced.other), pf: num(forced.pf), pt: num(forced.pt) };
    } else if (stopped) {
      flag("warn", `No pay in ${monthText(upto)} (last paid ${monthText(last.month)}): taken as left, nothing projected. Still working? Check BC365.`, true);
    } else if (last) {
      basis = { from: "bc365", month: last.month, basic: last.basic, hra: last.hra, other: last.other, pf: last.pf, pt: last.pt };
      const before = paidMonths.at(-2);
      if (before && last.gross < before.gross * 0.8) flag("warn", `${monthText(last.month)} pay is much lower than ${monthText(before.month)}; check the projection`, true);
      if (!before && dateToYm(p?.joiningDate) === last.month) flag("warn", `Joined in ${monthText(last.month)}: a part month may be projected low; check the projection`, true);
    } else if (p?.salary?.basic) {
      const s = p.salary;
      basis = { from: "profile", month: "", basic: num(s.basic), hra: num(s.hra), other: num(s.specialAllowance) + num(s.statutoryBonus), pf: num(s.pfEmployee), pt: num(s.professionalTax) };
      if (monthsLeft && !leftAlready) flag("info", "No pay in BC365 yet: months left projected from the HRMS salary split", true);
    } else if (!leftAlready) {
      flag("error", "No salary found in BC365 or the employee master", true);
    }
    // Months still to pay: from the TDS month to March, but not before the
    // joining month (someone added now who joins in January gets Jan-Mar).
    const joinedYm = dateToYm(p?.joiningDate);
    const monthsToPay = months.slice(actualMonths.length).filter((m) => !joinedYm || m >= joinedYm).length;
    const left = leftAlready || stopped ? 0 : monthsToPay;
    if (leftAlready) flag("info", `Left on ${exit.lastWorkingDay}: nothing projected`);
    if (!leftAlready && !stopped && joinedYm && tdsMonth && joinedYm > tdsMonth) {
      flag("info", `Joins ${p.joiningDate}: ${left} month${left === 1 ? "" : "s"} projected; TDS starts ${monthText(joinedYm)}`);
    }
    const extraPay = num(decl?.extraPay);
    const proj = basis
      ? {
          basic: r2(basis.basic * left),
          hra: r2(basis.hra * left),
          other: r2(basis.other * left),
          pf: r2(basis.pf * left),
          pt: r2(basis.pt * left)
        }
      : { basic: 0, hra: 0, other: 0, pf: 0, pt: 0 };
    proj.gross = r2(proj.basic + proj.hra + proj.other + extraPay);
    const monthlyProjected = basis ? r2(basis.basic + basis.hra + basis.other) : 0;
    const annual = {
      gross: r2(ytd.gross + proj.gross),
      basic: r2(ytd.basic + proj.basic),
      hra: r2(ytd.hra + proj.hra),
      pf: r2(ytd.pf + proj.pf),
      pt: r2(ytd.pt + proj.pt)
    };

    // ----- declaration: what counts now -----
    const items = (decl?.items || []).map((it) => {
      let counted = 0;
      if (it.status === "Verified") counted = num(it.proof);
      else if (it.status !== "Rejected" && !afterCutoff) counted = num(it.declared);
      return {
        _id: String(it._id),
        section: it.section,
        item: it.item,
        declared: num(it.declared),
        proof: num(it.proof),
        status: it.status,
        note: it.note,
        proofFile: it.proofFile || "",
        proofName: it.proofName || "",
        submittedAt: it.submittedAt || null,
        by: it.by || "",
        counted
      };
    });
    const counted = {};
    for (const it of items) counted[it.section] = (counted[it.section] || 0) + it.counted;
    const pending = items.filter((it) => it.status === "Declared" || it.status === "Submitted");
    if (pending.length) {
      if (afterCutoff) flag("warn", `${pending.length} proof${pending.length > 1 ? "s" : ""} not verified: not counted (from ${cutoffText} only verified proofs count)`, false, true);
      else flag("info", `${pending.length} proof${pending.length > 1 ? "s" : ""} pending: declared amount counted until ${cutoffText}`, false, true);
    }

    const regime = decl?.regime || "";
    const applied = regime || "new";
    if (!regime) flag("info", "Regime not chosen: new regime (the default) used", false, true);
    const age = ageGroup(decl?.dob, fy);
    if (!age) flag(applied === "old" ? "warn" : "info", "Date of birth missing: taken as below 60", false, true);
    const metro = decl?.metro === "Yes";
    if (num(counted.hraRent) > 0 && !decl?.metro) flag("warn", "Metro / non-metro not set: HRA worked at 40% (non-metro)", false, true);
    const landlordPan = String(decl?.landlordPan || "").trim().toUpperCase();
    if (num(counted.hraRent) > rules.limits.landlordPanRent && !PAN.test(landlordPan)) {
      flag("warn", `Rent above ${rupees(rules.limits.landlordPanRent)} a year: landlord PAN needed`, false, true);
    }
    if (num(counted.s80GG) > 0 && annual.hra > 0) flag("warn", "80GG declared but HRA is paid: 80GG not allowed", false, true);
    const prev = { ...(decl?.prevEmployer || {}), ...(overrides?.[id]?.prev || {}) };
    if (joinedYm > fyStart && !num(prev.gross)) flag("info", `Joined ${p.joiningDate}: previous employer's salary this year not entered (Form 12B)`);

    // ----- tax both ways, then TDS -----
    const tax = computeTax(rules, {
      salary: { gross: annual.gross, basic: annual.basic, hra: annual.hra },
      prev: { gross: num(prev.gross), pt: num(prev.pt), tds: num(prev.tds) },
      pf: annual.pf,
      pt: annual.pt,
      otherIncome: num(decl?.otherIncome),
      age: age || "normal",
      metro,
      parentsSenior: Boolean(decl?.parentsSenior),
      items: counted
    });
    const better = tax.old.total < tax.new.total ? "old" : "new";
    const saving = Math.abs(tax.old.total - tax.new.total);
    if (saving > 0 && better !== applied) {
      flag("info", `${better === "old" ? "Old" : "New"} regime would save ${rupees(saving)} a year${regime ? "" : " (ask the employee)"}`);
    }
    const tds = computeTds(rules, {
      tax: tax[applied].total,
      taxable: tax[applied].taxable,
      panOk,
      paid: ytd.tds,
      prevTds: num(prev.tds),
      monthsLeft: left
    });
    if (tds.excess > 0) flag("warn", `TDS deducted is ${rupees(tds.excess)} more than the tax: stop TDS (the employee gets it back as a refund)`);
    if (tds.remaining > 0 && !left) flag("error", `${rupees(tds.remaining)} tax not yet deducted and no months left`, true);

    // No tax this year and no TDS cut (here or at a previous employer): the
    // employee is below the tax-free limit, so tax-only notes (PAN, DOB,
    // regime, proofs) are noise. Leaving, joining and Form 12B notes stay.
    const noTax = tds.required === 0 && ytd.tds === 0 && !num(prev.tds);
    const shownFlags = (noTax ? flags.filter((f) => !f.taxOnly) : flags).map(({ taxOnly, ...f }) => f);
    if (noTax) noTaxCount++;

    rows.push({
      employeeId: id,
      noTax,
      code: p?.employeeId || e?.code || decl?.code || "",
      name: p?.name || e?.name || decl?.name || "",
      pan,
      panOk,
      designation: p?.designation || "",
      department: p?.department || "",
      joiningDate: p?.joiningDate || "",
      exitDate: exit?.lastWorkingDay || "",
      hasProfile: Boolean(p),
      declaration: {
        saved: Boolean(decl),
        regime,
        dob: decl?.dob || "",
        age,
        metro: decl?.metro || "",
        parentsSenior: Boolean(decl?.parentsSenior),
        landlordName: decl?.landlordName || "",
        landlordPan,
        prevEmployer: { name: prev.name || "", gross: num(prev.gross), pt: num(prev.pt), tds: num(prev.tds) },
        otherIncome: num(decl?.otherIncome),
        extraPay,
        remarks: decl?.remarks || "",
        updatedBy: decl?.updatedBy || "",
        updatedAt: decl?.updatedAt || null,
        locked: Boolean(decl?.locked),
        appUpdatedAt: decl?.appUpdatedAt || null,
        items
      },
      salary: { monthly, ytd, basis, monthsLeft: left, projected: proj, monthlyProjected, annual },
      counted,
      tax,
      applied,
      better,
      saving,
      tds,
      flags: shownFlags
    });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name) || a.employeeId.localeCompare(b.employeeId, undefined, { numeric: true }));
  return {
    fy,
    upto,
    autoUpto: auto,
    tdsMonth,
    monthsLeft,
    afterCutoff,
    // Gross salary a year up to which there is no tax (new regime rebate + standard deduction).
    noTaxUpTo: rules.newRegime.rebateIncomeLimit + rules.newRegime.standardDeduction,
    noTaxCount,
    months: months.map((m) => ({ month: m, posted: Boolean(pay[m]), earnings: r2(monthTotals[m] || 0), employees: (pay[m] || []).filter((r) => String(r.initials ?? "").trim()).length })),
    rules,
    sections: SECTIONS,
    law: LAW,
    rows
  };
}

// ---------- Add Employee: TDS check ----------

// GET /api/tax/estimate?basic=&hra=&other=&pf=&pt=&joiningDate=&pan=
// The monthly split being typed on Add Employee (from the CTC), joining date
// and PAN -> will TDS apply, and how much a month. New regime (the default),
// no investments known yet; nothing is saved (a GET, so no live refresh).
export const getEstimate = handle(async (req, res) => {
  const q = req.query;
  const amount = (k) => {
    const n = Number(q[k] ?? 0);
    if (!Number.isFinite(n) || n < 0 || n > 1e8) fail(400, `${k} must be a monthly amount`);
    return n;
  };
  const m = { basic: amount("basic"), hra: amount("hra"), other: amount("other"), pf: amount("pf"), pt: amount("pt") };
  const monthlyGross = m.basic + m.hra + m.other;
  const pan = String(q.pan || "").trim().toUpperCase();
  const panOk = PAN.test(pan);

  // Joining date: "YYYY-MM-DD" (the form) or "DD-MM-YYYY".
  const raw = String(q.joiningDate || "").trim();
  let join = null;
  let mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (mm) join = { y: +mm[1], m: +mm[2], d: +mm[3] };
  else if ((mm = DATE.exec(raw))) join = { y: +mm[3], m: +mm[2], d: +mm[1] };
  const joinYm = join ? `${join.y}-${String(join.m).padStart(2, "0")}` : "";

  // The year: this one, or the year they join in if that is later.
  const nowFy = fyOf();
  const joinFy = join ? fyOf(new Date(Date.UTC(join.y, join.m - 1, join.d, 12))) : nowFy;
  const fy = joinFy > nowFy ? joinFy : nowFy;
  const { values: rules } = await rulesFor(fy);
  const months = fyMonths(fy);

  // Pay this year: from the joining month (that month pro rata by days) to March.
  let factor = 12;
  if (joinYm && joinYm >= months[0]) {
    const daysIn = new Date(Date.UTC(join.y, join.m, 0)).getUTCDate();
    const later = months.filter((x) => x > joinYm).length;
    factor = joinYm <= months[11] ? later + (daysIn - join.d + 1) / daysIn : 0;
  }
  // TDS months: from now (or the joining month, if later) to March.
  const now = thisMonth();
  const firstTds = [joinYm, now, months[0]].filter(Boolean).sort().pop();
  const tdsMonths = months.filter((x) => x >= firstTds).length;

  // Previous job this year (Form 12B) typed in the TDS check; "" = not given.
  const given = (k) => q[k] !== undefined && String(q[k]).trim() !== "";
  const prevIn = {};
  if (given("prevGross")) prevIn.gross = amount("prevGross");
  if (given("prevTds")) prevIn.tds = amount("prevTds");

  const yearOf = (f, prev = {}) => ({
    salary: { gross: monthlyGross * f, basic: m.basic * f, hra: m.hra * f },
    prev,
    pf: m.pf * f,
    pt: m.pt * f,
    otherIncome: 0,
    age: "normal",
    metro: false,
    items: {}
  });
  const full = computeTax(rules, yearOf(12));
  const fullTds = computeTds(rules, { tax: full.new.total, taxable: full.new.taxable, panOk, paid: 0, prevTds: 0, monthsLeft: 12 });
  const noTaxUpTo = rules.newRegime.rebateIncomeLimit + rules.newRegime.standardDeduction;
  const flags = [];
  const flag = (level, text) => flags.push({ level, text });

  // An employee already on the master (editing): the TDS Working's figures --
  // salary and TDS already paid from BC365, their declaration, the previous
  // job -- with the form's salary for the months left.
  let row = null;
  let tdsMonth = "";
  const code = String(q.employeeId || "").trim();
  if (code && fy === nowFy) {
    const profile = await EmployeeProfile.findOne({ employeeId: code }, { employeeId: 1, initialsNo: 1 }).lean();
    const id = profile ? String(profile.initialsNo || profile.employeeId).trim() : "";
    if (id) {
      const data = await computeWorking({ fy, only: new Set([id]), overrides: { [id]: { basis: m, prev: prevIn } } });
      row = data.rows[0] || null;
      tdsMonth = data.tdsMonth;
    }
  }

  let tax;
  let tds;
  let prev;
  let payMonths;
  let yearGross;
  let first;
  let tdsLeft;
  if (row) {
    tax = row.tax;
    prev = row.declaration.prevEmployer;
    const applied = row.applied;
    tds = computeTds(rules, { tax: tax[applied].total, taxable: tax[applied].taxable, panOk, paid: row.tds.paid, prevTds: prev.tds, monthsLeft: row.salary.monthsLeft });
    payMonths = row.salary.monthly.filter((x) => x.gross > 0).length + row.salary.monthsLeft;
    yearGross = Math.round(row.salary.annual.gross);
    tdsLeft = row.salary.monthsLeft;
    first = tdsLeft ? [joinYm, tdsMonth].filter(Boolean).sort().pop() : "";
    if (tds.paid || tds.prevTds) {
      flag("info", `Counts TDS already deducted: ${rupees(tds.paid)} here this year${tds.prevTds ? ` and ${rupees(tds.prevTds)} at the previous job` : ""}.`);
    }
    if (applied === "old") flag("info", "Old regime, as chosen on the tax declaration.");
  } else {
    prev = { gross: prevIn.gross || 0, tds: prevIn.tds || 0 };
    tax = computeTax(rules, yearOf(factor, prev));
    tds = computeTds(rules, { tax: tax.new.total, taxable: tax.new.taxable, panOk, paid: 0, prevTds: prev.tds, monthsLeft: tdsMonths });
    payMonths = Math.round(factor * 100) / 100;
    yearGross = Math.round(monthlyGross * factor);
    tdsLeft = tdsMonths;
    first = tdsMonths ? firstTds : "";
    if (!joinYm) flag("info", "No joining date: worked for a full year");
  }
  const applied = row?.applied || "new";

  if (!panOk && (tax[applied].total > 0 || full.new.total > 0)) {
    flag("error", `${pan ? "PAN looks wrong" : "No PAN"}: TDS at least ${rules.noPanRate}% of taxable income (old s.206AA). Enter the PAN on Personal information.`);
  }
  const midYear = joinYm > months[0] && factor > 0;
  if (midYear && !num(prev.gross) && !num(prev.tds)) {
    flag("warn", "Joining mid-year: enter below the salary and TDS of their previous job this year (Form 12B); tax may be due even if this shows none.");
  }
  if (tax.old.total < tax.new.total && applied === "new") {
    flag("info", `Old regime would be ${rupees(tax.new.total - tax.old.total)} cheaper with PF and PT only; HRA rent and investments may save more.`);
  }

  res.json({
    fy,
    source: row ? "working" : "form",
    monthlyGross: r2(monthlyGross),
    payMonths,
    yearGross,
    firstTdsMonth: first,
    tdsMonths: tdsLeft,
    noTaxUpTo,
    midYear,
    applied,
    new: { taxable: tax.new.taxable, total: tax.new.total },
    old: { taxable: tax.old.taxable, total: tax.old.total },
    prevEmployer: { gross: num(prev.gross), tds: num(prev.tds) },
    tds: { required: tds.required, perMonth: tds.perMonth, noPanFloor: tds.noPanFloor, paid: tds.paid, prevTds: tds.prevTds, remaining: tds.remaining },
    fullYear: { gross: Math.round(monthlyGross * 12), tax: full.new.total, perMonth: fullTds.perMonth, noPan: fullTds.noPanFloor > full.new.total },
    flags
  });
});

// PUT /api/tax/prev-employer { employeeId (code on the master), gross, tds }
// From Add Employee's TDS check: the previous job's salary and TDS this year
// (Form 12B), kept on the employee's tax declaration for the TDS Working.
export const putPrevEmployer = handle(async (req, res) => {
  const b = req.body || {};
  const code = String(b.employeeId || "").trim();
  const profile = code ? await EmployeeProfile.findOne({ employeeId: code }, { employeeId: 1, initialsNo: 1, name: 1, joiningDate: 1 }).lean() : null;
  if (!profile) fail(404, "Save the employee first");
  const id = String(profile.initialsNo || profile.employeeId).trim();
  const scope = await registerScope(req);
  if (scope && !scope.ids.includes(id)) fail(403, "This employee is outside your department");
  const join = DATE.exec(String(profile.joiningDate || ""));
  const joinFy = join ? fyOf(new Date(Date.UTC(+join[3], +join[2] - 1, +join[1], 12))) : fyOf();
  const fy = joinFy > fyOf() ? joinFy : fyOf();
  const gross = amountIn(b.gross, "Previous job salary");
  const tds = amountIn(b.tds, "Previous job TDS");
  const decl = await TaxDeclaration.findOne({ fy, employeeId: id });
  if (decl?.locked) fail(409, "The tax declaration is locked; change it on Income Tax > Tax Declarations");
  await TaxDeclaration.updateOne(
    { fy, employeeId: id },
    {
      $set: { "prevEmployer.gross": gross, "prevEmployer.tds": tds, updatedBy: await username(req) },
      $setOnInsert: { fy, employeeId: id, code: profile.employeeId, name: profile.name }
    },
    { upsert: true }
  );
  res.json({ fy, employeeId: id, prevEmployer: { gross, tds } });
});

// ---------- declarations ----------

export function amountIn(value, name) {
  const n = value === "" || value === null || value === undefined ? 0 : Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) fail(400, `${name} must be an amount, 0 or more`);
  return r2(n);
}
export function textIn(value, name, max) {
  const s = String(value ?? "").trim();
  if (s.length > max) fail(400, `${name}: keep it under ${max} letters`);
  return s;
}
function validDate(s) {
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  return d.getUTCDate() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && Number(m[3]) > 1900;
}

// The employee's own details on a declaration, checked: what both HR and the
// employee app may send (declarations below, myTax.js).
export function cleanDeclarationFields(b) {
  if (!["", "new", "old"].includes(b.regime ?? "")) fail(400, "Regime must be new or old");
  const dob = textIn(b.dob, "Date of birth", 10);
  if (dob && !validDate(dob)) fail(400, "Date of birth must be a real date, DD-MM-YYYY");
  if (!["", "Yes", "No"].includes(b.metro ?? "")) fail(400, "Metro must be Yes or No");
  const landlordPan = textIn(b.landlordPan, "Landlord PAN", 10).toUpperCase();
  if (landlordPan && !PAN.test(landlordPan)) fail(400, "Landlord PAN must look like ABCDE1234F");
  return {
    regime: b.regime || "",
    dob,
    metro: b.metro || "",
    parentsSenior: Boolean(b.parentsSenior),
    landlordName: textIn(b.landlordName, "Landlord name", 120),
    landlordPan,
    prevEmployer: {
      name: textIn(b.prevEmployer?.name, "Previous employer", 120),
      gross: amountIn(b.prevEmployer?.gross, "Previous employer salary"),
      pt: amountIn(b.prevEmployer?.pt, "Previous employer PT"),
      tds: amountIn(b.prevEmployer?.tds, "Previous employer TDS")
    },
    otherIncome: amountIn(b.otherIncome, "Other income")
  };
}

// PUT /api/tax/declarations/:fy/:employeeId  -- the whole declaration (HR).
// Items keep their _id, so a proof the employee uploaded from the app stays
// with its item; HR sets each proof's status (a rejection needs a reason, which
// the employee sees) and may lock the declaration against app changes.
export const putDeclaration = handle(async (req, res) => {
  const fy = pickFy(req.params.fy);
  const employeeId = String(req.params.employeeId || "").trim();
  if (!/^[\w-]{1,30}$/.test(employeeId)) fail(400, "Bad employee ID");
  const scope = await registerScope(req);
  if (scope && !scope.ids.includes(employeeId)) fail(403, "This employee is outside your department");

  const b = req.body || {};
  const fields = cleanDeclarationFields(b);
  const items = Array.isArray(b.items) ? b.items : [];
  if (items.length > 100) fail(400, "At most 100 items");
  const existing = await TaxDeclaration.findOne({ fy, employeeId }).lean();
  const before = new Map((existing?.items || []).map((it) => [String(it._id), it]));
  const cleanItems = items.map((it, i) => {
    if (!SECTION_KEYS.includes(it?.section)) fail(400, `Item ${i + 1}: pick a section`);
    const status = it?.status || "Declared";
    if (!["Declared", "Submitted", "Verified", "Rejected"].includes(status)) fail(400, `Item ${i + 1}: bad status`);
    const declared = amountIn(it.declared, `Item ${i + 1} declared`);
    const proof = amountIn(it.proof, `Item ${i + 1} proof`);
    if ((status === "Verified" || status === "Submitted") && !proof) fail(400, `Item ${i + 1}: enter the proof amount`);
    const note = textIn(it.note, `Item ${i + 1} note`, 300);
    if (status === "Rejected" && !note) fail(400, `Item ${i + 1}: write why the proof is rejected; the employee sees it in the app`);
    const old = it._id ? before.get(String(it._id)) : null;
    return {
      ...(old && { _id: old._id }),
      section: it.section,
      item: textIn(it.item, `Item ${i + 1}`, 200),
      declared,
      proof,
      status,
      note,
      proofFile: old?.proofFile || "",
      proofName: old?.proofName || "",
      submittedAt: old?.submittedAt || null,
      by: old?.by || "hr"
    };
  });

  const profile = await EmployeeProfile.findOne({ $or: [{ initialsNo: employeeId }, { employeeId }] }, { employeeId: 1, name: 1 }).lean();
  const values = {
    fy,
    employeeId,
    code: profile?.employeeId || textIn(b.code, "Code", 30),
    name: profile?.name || textIn(b.name, "Name", 120),
    ...fields,
    extraPay: amountIn(b.extraPay, "Expected extra pay"),
    items: cleanItems,
    remarks: textIn(b.remarks, "Remarks", 500),
    locked: Boolean(b.locked),
    updatedBy: await username(req)
  };
  const saved = await TaxDeclaration.findOneAndUpdate({ fy, employeeId }, { $set: values }, { upsert: true, new: true, runValidators: true }).lean();
  res.json(saved);
});
