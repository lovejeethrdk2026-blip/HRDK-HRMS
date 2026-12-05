// F&F (Full and Final settlement) math: no database here, everything comes in
// as arguments (fnf.controller.js gathers it), so it can be checked on its own.
// Dates are "YYYY-MM-DD". Amounts are rupees, each line rounded to the rupee.
//
// Lines (side "earning" or "deduction"), each { key, side, label, detail,
// auto, amount, edited, remark, extra }:
//   salary        exit-month salary: gross / divisor x paid days
//   encash:<code> leave encashment of one leave type (PL ...)
//   gratuity      15/26 x wage x years, after the qualifying years
//   pf / esic / pt  the employee's share on the exit-month salary
//   excess:<code> leave taken over what was earned, taken back
//   notice        notice period not served
//   loan          loan / advance balance (BC365 G/L 1602)
//   tds           income tax, entered by hand
//   x:<id>        lines HR added
// HR may change any line's amount (overrides, with a remark) and the inputs
// behind them (inputs: paidDays, encashDays { PL: n }, noticeShortDays,
// loanBalance); null / missing = worked out.

const DAY_MS = 86400000;
const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const utc = (iso) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso, n) => isoOf(utc(iso) + n * DAY_MS);
const dayName = (iso) => WEEK_DAYS[new Date(utc(iso)).getUTCDay()];
export const toIso = (dmy) => (/^\d{2}-\d{2}-\d{4}$/.test(String(dmy ?? "")) ? dmy.split("-").reverse().join("-") : String(dmy ?? ""));
export const toDmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? "")) ? iso.split("-").reverse().join("-") : String(iso ?? ""));
const rupee = (n) => Math.round(Number(n) || 0);
const num = (n) => Number(n) || 0;
const fmt = (n) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const half = (n) => Math.round(n * 2) / 2; // to the half day
const daysInMonthOf = (iso) => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

// Days from a to b, both counted ("2026-04-01".."2026-04-30" = 30).
export const daysInclusive = (a, b) => Math.round((utc(b) - utc(a)) / DAY_MS) + 1;

// Service from the first day to the last working day, both counted:
// { years, months, days }.
export function serviceOf(fromIso, toIso2) {
  const end = new Date(utc(toIso2) + DAY_MS); // the day after the last day
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = [end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate()];
  let years = y2 - y1;
  let months = m2 - m1;
  let days = d2 - d1;
  if (days < 0) {
    months -= 1;
    days += new Date(Date.UTC(y2, m2 - 1, 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years: Math.max(years, 0), months: Math.max(months, 0), days: Math.max(days, 0) };
}
const serviceText = ({ years, months, days }) =>
  `${years} yr ${months} mo ${days} day${days === 1 ? "" : "s"}`;

// The n-th working day after `iso` (Sundays, the weekly off and holidays skipped).
export function workingDaysAfter(iso, n, weeklyOff, holidays) {
  let day = iso;
  let left = n;
  while (left > 0) {
    day = addDays(day, 1);
    const name = dayName(day);
    if (name === "Sunday" || name === weeklyOff || holidays.has(day)) continue;
    left -= 1;
  }
  return day;
}

// Monthly gross of the split: basic + HRA + special + bonus.
export const grossOf = (split) =>
  num(split.basic) + num(split.hra) + num(split.specialAllowance) + num(split.statutoryBonus);

// Wage for gratuity: basic (or gross); with the Labour Code 50% rule, when
// what is left out of basic is more than half of gross, half of gross.
export function gratuityWage(split, rules) {
  const gross = grossOf(split);
  const basic = num(split.basic);
  if (rules.gratuityBase === "gross") return { wage: gross, why: "gross pay" };
  if (rules.gratuityWage50 && gross > 0 && gross - basic > gross / 2) {
    return { wage: gross / 2, why: `half of gross ₹${fmt(gross)}: allowances are over 50%, Labour Code rule` };
  }
  return { wage: basic, why: "basic" };
}

// Exit-month days on the rolls, day by day: present (a punch), weekly off,
// holiday, approved leave (paid by its type's pay share), absent.
export function exitMonthDays({ from, to, weeklyOff, attendance, holidays, leaveDays }) {
  const out = { onRolls: 0, present: 0, weeklyOff: 0, holiday: 0, leave: 0, absent: 0, paid: 0 };
  for (let day = from; day <= to; day = addDays(day, 1)) {
    out.onRolls += 1;
    if (!attendance.known) continue;
    const leave = leaveDays.get(day);
    if (attendance.present.has(day)) out.present += 1;
    else if (dayName(day) === weeklyOff) out.weeklyOff += 1;
    else if (holidays.has(day)) out.holiday += 1;
    else if (leave) out.leave += (leave.half ? 0.5 : 1) * num(leave.payShare);
    else out.absent += 1;
  }
  out.paid = attendance.known ? out.present + out.weeklyOff + out.holiday + out.leave : out.onRolls;
  return out;
}

export function computeFnf(a) {
  const { rules, person, split, exit, leave, loan } = a;
  const inputs = a.inputs || {};
  const overrides = a.overrides || {};
  const lwd = a.lwd;
  const weeklyOff = person.weeklyOff || "Sunday";
  const gross = grossOf(split);
  const basic = num(split.basic);
  const service = serviceOf(a.serviceFrom, lwd);
  const warnings = [];
  const lines = [];
  const has = (v) => v !== null && v !== undefined && v !== "";

  const add = (side, key, label, auto, detail) => {
    const o = overrides[key];
    const edited = Boolean(o && has(o.amount));
    lines.push({
      key,
      side,
      label,
      detail,
      auto: rupee(auto),
      amount: edited ? rupee(o.amount) : rupee(auto),
      edited,
      remark: o?.remark || "",
      extra: false
    });
  };

  if (!gross) warnings.push("No salary split on the last working day (monthly CTC missing): salary-based lines are 0.");

  // ---- exit-month salary ----
  const monthStart = `${lwd.slice(0, 8)}01`;
  const from = a.serviceFrom > monthStart ? a.serviceFrom : monthStart;
  const days = exitMonthDays({ from, to: lwd, weeklyOff, attendance: a.attendance, holidays: a.holidays, leaveDays: a.leaveDays });
  const monthDays = daysInMonthOf(lwd);
  const divisor = rules.salaryDivisor === "30" ? 30 : monthDays;
  let paidAuto = days.paid;
  // "30 days" rule: a month with every day on the rolls and paid is 30.
  if (divisor === 30) paidAuto = days.onRolls === monthDays && days.paid >= monthDays ? 30 : Math.min(days.paid, 30);
  const paidDays = has(inputs.paidDays) ? num(inputs.paidDays) : paidAuto;
  const salaryOn = rules.includeExitMonthSalary;
  const earned = salaryOn ? (gross / divisor) * paidDays : 0;
  const ratio = gross > 0 ? earned / gross : 0;
  if (!a.attendance.known) warnings.push("Daily Register for the exit month could not be read: every day on the rolls is taken as paid.");
  const dayParts = a.attendance.known
    ? `present ${days.present}, weekly off ${days.weeklyOff}, holiday ${days.holiday}, paid leave ${days.leave}, absent ${days.absent}`
    : `${days.onRolls} days on the rolls`;
  add(
    "earning",
    "salary",
    `Salary ${toDmy(from)} to ${toDmy(lwd)}`,
    earned,
    salaryOn
      ? `Gross ₹${fmt(gross)} ÷ ${divisor} × ${paidDays} paid days${has(inputs.paidDays) ? ` (entered; worked out ${paidAuto})` : ""} — ${dayParts}`
      : "Exit-month salary is paid in the monthly Pay Sheet (F&F Rules)"
  );

  // ---- leave encashment, and leave taken over what was earned ----
  const fyDays = daysInclusive(leave.fyStart, leave.fyEnd);
  const fyFrom = a.serviceFrom > leave.fyStart ? a.serviceFrom : leave.fyStart;
  const fyServed = lwd >= fyFrom ? daysInclusive(fyFrom, lwd) : 0;
  const encashRate = (rules.encashBase === "gross" ? gross : basic) / rules.encashDivisor;
  const excessRate = gross / 30;
  const encashInput = inputs.encashDays || {};
  const leaveFacts = {};
  for (const code of rules.encashTypes) {
    const type = leave.types.find((t) => t.code === code);
    if (!type) continue;
    const quota = leave.quota[code] ?? num(type.yearlyDays);
    const earnedDays = rules.encashProRata ? half((quota * fyServed) / fyDays) : quota;
    const adjust = num(leave.adjust[code]);
    const used = num(leave.used[code]);
    const left = Math.round((earnedDays + adjust - used) * 100) / 100;
    let encashDays = Math.max(left, 0);
    if (rules.encashMaxDays > 0) encashDays = Math.min(encashDays, rules.encashMaxDays);
    leaveFacts[code] = { quota, earned: earnedDays, adjust, used, left, autoDays: encashDays };
    const entered = has(encashInput[code]);
    if (entered) encashDays = num(encashInput[code]);
    const howEarned = rules.encashProRata
      ? `${quota} a year × ${fyServed}/${fyDays} days worked this year = ${earnedDays}`
      : `${quota} a year`;
    const balance = `${howEarned}${adjust ? `, adjustment ${adjust > 0 ? "+" : ""}${adjust}` : ""}, taken ${used}, left ${left}`;
    add(
      "earning",
      `encash:${code}`,
      `Leave encashment (${code})`,
      encashDays * encashRate,
      `${encashDays} days${entered ? " (entered)" : ""} × ${rules.encashBase} ₹${fmt(rules.encashBase === "gross" ? gross : basic)} ÷ ${rules.encashDivisor} — ${balance}`
    );
    if (rules.recoverExcessLeave && left < 0 && !entered) {
      add(
        "deduction",
        `excess:${code}`,
        `${code} taken over balance`,
        -left * excessRate,
        `${-left} days × gross ₹${fmt(gross)} ÷ 30 — ${balance}`
      );
    }
  }

  // ---- gratuity ----
  const fixedTerm = person.employmentType === "Contract";
  const death = exit.exitType === "Death";
  const minYears = death ? 0 : fixedTerm ? rules.gratuityFixedTermYears : rules.gratuityMinYears;
  const completed = service.years + service.months / 12 + service.days / 365;
  const eligible = completed >= minYears;
  const years = service.years + (service.months > 6 || (service.months === 6 && service.days > 0) ? 1 : 0);
  const { wage, why } = gratuityWage(split, rules);
  let gratuity = eligible ? (wage * rules.gratuityDays * years) / rules.gratuityDivisor : 0;
  const capped = rules.gratuityCap > 0 && gratuity > rules.gratuityCap;
  if (capped) gratuity = rules.gratuityCap;
  add(
    "earning",
    "gratuity",
    "Gratuity",
    gratuity,
    eligible
      ? `${rules.gratuityDays}/${rules.gratuityDivisor} × ₹${fmt(Math.round(wage * 100) / 100)} (${why}) × ${years} years — service ${serviceText(service)}${capped ? `; limited to ₹${fmt(rules.gratuityCap)}` : ""}`
      : `Not due: service ${serviceText(service)}, needs ${minYears} year${minYears === 1 ? "" : "s"}${fixedTerm ? " (fixed-term)" : ""}`
  );

  // ---- the employee's PF, ESIC and PT on the exit-month salary ----
  const pf = Math.ceil(num(split.pfEmployee) * ratio);
  const esic = Math.ceil(num(split.esicEmployee) * ratio);
  const month = Number(lwd.slice(5, 7));
  const pt = earned > 0 ? num(a.ptFor(earned, split.state, month)) : 0;
  add("deduction", "pf", "PF (employee)", pf, pf ? `Monthly ₹${fmt(num(split.pfEmployee))} × ${paidDays}/${divisor}` : "PF not applicable, or no exit-month salary");
  add("deduction", "esic", "ESIC (employee)", esic, esic ? `Monthly ₹${fmt(num(split.esicEmployee))} × ${paidDays}/${divisor}` : "ESIC not applicable, or no exit-month salary");
  add("deduction", "pt", "Professional Tax", pt, pt ? `On ₹${fmt(Math.round(earned))} in ${split.state || "their state"}` : "None on this salary / state");

  // ---- notice period ----
  const noticeApplies = rules.noticeExitTypes.includes(exit.exitType);
  const required = rules.noticeDays;
  const served = exit.resignationDate && exit.resignationDate <= lwd ? daysInclusive(exit.resignationDate, lwd) : 0;
  let shortAuto = 0;
  let noticeWhy = "";
  if (!noticeApplies) noticeWhy = `No recovery for exit type ${exit.exitType || "–"}`;
  else if (exit.noticeServed === "Yes") noticeWhy = "Notice served";
  else if (exit.noticeServed === "Waived") noticeWhy = "Notice waived";
  else {
    shortAuto = Math.max(required - served, 0);
    noticeWhy = `${required} days needed, ${served} served${exit.resignationDate ? ` (resigned ${toDmy(exit.resignationDate)})` : " (no resignation date)"}`;
  }
  const shortDays = has(inputs.noticeShortDays) ? num(inputs.noticeShortDays) : shortAuto;
  const noticeRate = (rules.noticeBase === "gross" ? gross : basic) / rules.noticeDivisor;
  add(
    "deduction",
    "notice",
    "Notice period not served",
    shortDays * noticeRate,
    shortDays
      ? `${shortDays} days${has(inputs.noticeShortDays) ? " (entered)" : ""} × ${rules.noticeBase} ₹${fmt(rules.noticeBase === "gross" ? gross : basic)} ÷ ${rules.noticeDivisor} — ${noticeWhy}`
      : noticeWhy
  );

  // ---- loan / advance ----
  const loanEntered = has(inputs.loanBalance);
  const loanAuto = Math.max(num(loan.balance), 0);
  const loanAmount = loanEntered ? num(inputs.loanBalance) : loanAuto;
  const hrmsLoans = (loan.hrms || []).map((l) => `₹${fmt(l.amount)} from ${l.startMonth || "–"}`).join(", ");
  add(
    "deduction",
    "loan",
    "Loan / advance balance",
    loanAmount,
    `${loanEntered ? "Entered" : loan.note || "–"}${hrmsLoans ? `; approved in HRMS: ${hrmsLoans}` : ""}`
  );
  if (loan.error && !loanEntered) warnings.push(`Loan balance not read from BC365 (${loan.error}). Enter it by hand if any.`);

  // ---- income tax ----
  add("deduction", "tds", "Income tax (TDS)", 0, "Enter if tax is due (Income Tax > TDS Working)");

  // ---- lines HR added ----
  for (const x of a.extras || []) {
    lines.push({
      key: `x:${x.id}`,
      side: x.side === "deduction" ? "deduction" : "earning",
      label: x.label,
      detail: "Added by HR",
      auto: 0,
      amount: rupee(x.amount),
      edited: true,
      remark: x.remark || "",
      extra: true
    });
  }

  const sum = (side) => lines.filter((l) => l.side === side).reduce((s, l) => s + l.amount, 0);
  const earnings = sum("earning");
  const deductions = sum("deduction");
  const payBy = workingDaysAfter(lwd, rules.payWithinDays, weeklyOff, a.holidays);

  return {
    facts: {
      serviceFrom: a.serviceFrom,
      lastWorkingDay: lwd,
      service,
      serviceText: serviceText(service),
      gratuityYears: years,
      gratuityEligible: eligible,
      monthlyGross: Math.round(gross * 100) / 100,
      monthlyBasic: basic,
      state: split.state || "",
      exitMonth: { ...days, divisor, paidAuto, paidDays },
      notice: { applies: noticeApplies, required, served, shortAuto },
      leave: leaveFacts,
      loan: { auto: loanAuto, note: loan.note || "" },
      payBy
    },
    lines,
    totals: { earnings, deductions, net: earnings - deductions },
    warnings
  };
}
