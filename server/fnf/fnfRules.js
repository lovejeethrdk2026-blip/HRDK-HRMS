import mongoose from "mongoose";

// F&F (Full and Final settlement) rules: how leave encashment, gratuity,
// notice recovery and the exit-month salary are worked out. One set for the
// company, saved in "fnf_rules" (key "main"); never saved = DEFAULT_FNF_RULES.
// Admins change them on Payroll > F&F Settlement > F&F Rules.
//
// Law points (Labour Codes in force since 21-11-2025; the company's CA should
// confirm): F&F wages due within 2 working days of the exit (Code on Wages);
// gratuity after 5 years (1 year for fixed-term staff, none on death),
// 15/26 x last wage x years, a part year over 6 months counts as a year, at
// most Rs 20 lakh; "wages" for gratuity = basic (+ DA); when the allowances
// left out are more than half of pay, the excess counts as wages too.

export const DEFAULT_FNF_RULES = {
  // Exit-month salary: gross / divisor x paid days. "month" = days in that
  // month (as the Attendance Register), "30" = every month 30 days (as the
  // salary sheet download).
  salaryDivisor: "month",
  includeExitMonthSalary: true,

  // Leave encashment: leave days left x (basic or gross) / divisor.
  encashTypes: ["PL"],
  encashBase: "basic",
  encashDivisor: 26,
  encashMaxDays: 0, // 0 = no limit
  encashProRata: true, // the year's days earned only up to the last working day
  recoverExcessLeave: true, // leave taken over what was earned is taken back

  // Gratuity.
  gratuityMinYears: 5,
  gratuityFixedTermYears: 1, // employment type "Contract"
  gratuityBase: "basic",
  gratuityWage50: true, // Labour Code 50% rule (see above)
  gratuityDays: 15,
  gratuityDivisor: 26,
  gratuityCap: 2000000,

  // Notice period shortfall.
  noticeDays: 30,
  noticeBase: "gross",
  noticeDivisor: 30,
  noticeExitTypes: ["Resigned", "Absconding"],

  // Loan / advance balance from BC365 G/L 1602 (Loans (BC365)).
  loanFromBc365: true,

  // Working days after the last working day to pay by.
  payWithinDays: 2
};

const BASES = ["basic", "gross"];
const EXIT_TYPES = ["Resigned", "Terminated", "Retired", "Absconding", "Death", "Contract end"];

const FnfRules = mongoose.model(
  "FnfRules",
  new mongoose.Schema(
    { key: { type: String, unique: true }, values: { type: Object, default: {} }, updatedBy: { type: String, default: "" } },
    { timestamps: true, collection: "fnf_rules" }
  )
);

// Saved rules over the defaults (a rule added later gets its default).
export async function loadFnfRules() {
  const doc = await FnfRules.findOne({ key: "main" }).lean();
  return { rules: { ...DEFAULT_FNF_RULES, ...(doc?.values || {}) }, updatedAt: doc?.updatedAt || null, updatedBy: doc?.updatedBy || "" };
}

// Checks rules sent from the F&F Rules page -> { rules } or { error }.
export function cleanFnfRules(body, leaveCodes) {
  const b = body || {};
  const out = {};
  const num = (key, label, min, max) => {
    const n = Number(b[key] ?? DEFAULT_FNF_RULES[key]);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${label} must be from ${min} to ${max}`);
    out[key] = n;
  };
  const pick = (key, label, options) => {
    const v = String(b[key] ?? DEFAULT_FNF_RULES[key]);
    if (!options.includes(v)) throw new Error(`${label}: pick one of ${options.join(", ")}`);
    out[key] = v;
  };
  const flag = (key) => {
    out[key] = b[key] === undefined ? DEFAULT_FNF_RULES[key] : Boolean(b[key]);
  };
  try {
    pick("salaryDivisor", "Exit-month salary days", ["month", "30"]);
    flag("includeExitMonthSalary");
    const types = Array.isArray(b.encashTypes) ? b.encashTypes.map(String) : DEFAULT_FNF_RULES.encashTypes;
    const unknown = types.filter((t) => !leaveCodes.includes(t));
    if (unknown.length) throw new Error(`Unknown leave type: ${unknown.join(", ")}`);
    out.encashTypes = [...new Set(types)];
    pick("encashBase", "Leave encashment on", BASES);
    num("encashDivisor", "Leave encashment divisor", 1, 31);
    num("encashMaxDays", "Most leave days paid", 0, 365);
    flag("encashProRata");
    flag("recoverExcessLeave");
    num("gratuityMinYears", "Gratuity after years", 0, 10);
    num("gratuityFixedTermYears", "Gratuity after years, fixed-term", 0, 10);
    pick("gratuityBase", "Gratuity on", BASES);
    flag("gratuityWage50");
    num("gratuityDays", "Gratuity days a year", 1, 31);
    num("gratuityDivisor", "Gratuity divisor", 1, 31);
    num("gratuityCap", "Gratuity limit", 0, 100000000);
    num("noticeDays", "Notice period days", 0, 365);
    pick("noticeBase", "Notice recovery on", BASES);
    num("noticeDivisor", "Notice recovery divisor", 1, 31);
    const exits = Array.isArray(b.noticeExitTypes) ? b.noticeExitTypes.map(String) : DEFAULT_FNF_RULES.noticeExitTypes;
    if (exits.some((t) => !EXIT_TYPES.includes(t))) throw new Error("Unknown exit type in notice recovery");
    out.noticeExitTypes = [...new Set(exits)];
    flag("loanFromBc365");
    num("payWithinDays", "Pay within working days", 0, 60);
  } catch (error) {
    return { error: error.message };
  }
  return { rules: out };
}

export async function saveFnfRules(rules, username) {
  await FnfRules.updateOne({ key: "main" }, { $set: { values: rules, updatedBy: username } }, { upsert: true });
  return loadFnfRules();
}
