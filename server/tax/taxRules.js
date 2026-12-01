import mongoose from "mongoose";

// Income Tax (TDS on salary): the rates, slabs and limits of one financial
// year, edited by HR on Income Tax > Tax Rules (admin only) and saved per
// year in "tax_rules". A year never saved uses the latest saved year before
// it, or else DEFAULT_RULES. Every amount is in rupees, every rate in %.
//
// FY 2026-27 is the first year of the Income-tax Act, 2025 (in force from
// 1 April 2026). Budget 2026 left the slabs, rebate and deduction limits as
// they were for FY 2025-26. The new Act renumbered the sections; SECTIONS
// below shows the old (1961 Act) number people know and the new one from the
// published concordance tables -- worth checking with the CA.

// Slabs: rising "up to" amounts, the last one open ("upTo": null). Rate in %.
const slabs = (...rows) => rows.map(([upTo, rate]) => ({ upTo, rate }));

export const DEFAULT_RULES = {
  cessPercent: 4,
  // From this month on (1 = January) only proofs HR has verified count; before
  // it, what the employee declared counts.
  proofCutoffMonth: 1,
  // No valid PAN: TDS at least this % of the taxable income (old 206AA).
  noPanRate: 20,
  newRegime: {
    standardDeduction: 75000,
    slabs: slabs([400000, 0], [800000, 5], [1200000, 10], [1600000, 15], [2000000, 20], [2400000, 25], [null, 30]),
    rebateIncomeLimit: 1200000,
    rebateMax: 60000,
    surcharge: [
      { above: 5000000, rate: 10 },
      { above: 10000000, rate: 15 },
      { above: 20000000, rate: 25 }
    ],
    employerNpsPercent: 14
  },
  oldRegime: {
    standardDeduction: 50000,
    slabs: {
      normal: slabs([250000, 0], [500000, 5], [1000000, 20], [null, 30]),
      senior: slabs([300000, 0], [500000, 5], [1000000, 20], [null, 30]),
      superSenior: slabs([500000, 0], [1000000, 20], [null, 30])
    },
    rebateIncomeLimit: 500000,
    rebateMax: 12500,
    surcharge: [
      { above: 5000000, rate: 10 },
      { above: 10000000, rate: 15 },
      { above: 20000000, rate: 25 },
      { above: 50000000, rate: 37 }
    ],
    employerNpsPercent: 10,
    professionalTaxMax: 2500,
    hraMetroPercent: 50,
    hraNonMetroPercent: 40,
    hraRentOverPercent: 10
  },
  metroCities: ["Delhi", "Mumbai", "Kolkata", "Chennai"],
  limits: {
    sec80C: 150000, // 80C + 80CCC + 80CCD(1) together, employee PF included
    sec80CCD1B: 50000,
    sec80DSelf: 25000,
    sec80DSelfSenior: 50000,
    sec80DParents: 25000,
    sec80DParentsSenior: 50000,
    sec80DD: 125000,
    sec80DDB: 40000,
    sec80DDBSenior: 100000,
    sec80EEA: 150000,
    sec80GG: 60000,
    sec80TTA: 10000,
    sec80TTB: 50000,
    sec80U: 125000,
    homeLoanInterest: 200000, // 24(b), self-occupied; also the house-property loss set-off cap
    landlordPanRent: 100000 // rent above this a year needs the landlord's PAN
  }
};

// What an employee can declare. regime "old": counts only in the old regime;
// "both": in both. limit: the key in rules.limits (or a rule described in
// `note`). The amount HR enters for 80G / 80GG is the eligible deduction.
export const SECTIONS = [
  { key: "hraRent", old: "10(13A)", new: "11 (Sch. II)", label: "Rent paid for the year (HRA exemption)", regime: "old", note: "Least of: HRA received; rent minus 10% of basic; 50% (metro) / 40% of basic. Landlord PAN needed above ₹1 lakh rent a year." },
  { key: "s80C", old: "80C", new: "123", label: "80C: PPF, LIC, ELSS, tuition fees, home loan principal, NSC, SSY, 5-year FD", regime: "old", limit: "sec80C", note: "80C + 80CCC + 80CCD(1) together at most ₹1.5 lakh. Employee PF from BC365 is added automatically." },
  { key: "s80CCC", old: "80CCC", new: "123", label: "80CCC: pension fund of an insurer", regime: "old", limit: "sec80C", note: "Inside the ₹1.5 lakh 80C limit." },
  { key: "s80CCD1", old: "80CCD(1)", new: "124", label: "80CCD(1): own NPS contribution", regime: "old", limit: "sec80C", note: "Inside the ₹1.5 lakh 80C limit." },
  { key: "s80CCD1B", old: "80CCD(1B)", new: "124", label: "80CCD(1B): own NPS, extra", regime: "old", limit: "sec80CCD1B", note: "Up to ₹50,000 over the 80C limit." },
  { key: "s80CCD2", old: "80CCD(2)", new: "124", label: "80CCD(2): employer's NPS contribution", regime: "both", note: "Up to 14% of basic (new regime) / 10% (old regime)." },
  { key: "s80DSelf", old: "80D", new: "126", label: "80D: health insurance, self / spouse / children", regime: "old", limit: "sec80DSelf", note: "₹25,000; ₹50,000 if the employee is 60 or older. Includes up to ₹5,000 health check-up." },
  { key: "s80DParents", old: "80D", new: "126", label: "80D: health insurance, parents", regime: "old", limit: "sec80DParents", note: "₹25,000; ₹50,000 if a parent is 60 or older (tick on the declaration)." },
  { key: "s80DD", old: "80DD", new: "127", label: "80DD: disabled dependant", regime: "old", limit: "sec80DD", note: "₹75,000; ₹1,25,000 for severe disability. Enter the eligible amount." },
  { key: "s80DDB", old: "80DDB", new: "128", label: "80DDB: treatment of specified disease", regime: "old", limit: "sec80DDB", note: "₹40,000; ₹1 lakh if 60 or older." },
  { key: "s80E", old: "80E", new: "129", label: "80E: education loan interest", regime: "old", note: "Interest paid, no limit." },
  { key: "s80EEA", old: "80EEA", new: "131", label: "80EEA: affordable housing loan interest", regime: "old", limit: "sec80EEA", note: "Loans sanctioned up to 31-03-2022 only." },
  { key: "s80G", old: "80G", new: "133", label: "80G: donations (eligible amount)", regime: "old", note: "Enter the deduction allowed (50% / 100% of the donation as per the receipt)." },
  { key: "s80GG", old: "80GG", new: "134", label: "80GG: rent paid with no HRA (eligible amount)", regime: "old", limit: "sec80GG", note: "Only for employees who get no HRA. At most ₹60,000 a year." },
  { key: "s80TTA", old: "80TTA / 80TTB", new: "153", label: "80TTA / 80TTB: bank interest", regime: "old", limit: "sec80TTA", note: "Savings interest up to ₹10,000; at 60 or older, deposit interest up to ₹50,000 (80TTB)." },
  { key: "s80U", old: "80U", new: "154", label: "80U: self with disability", regime: "old", limit: "sec80U", note: "₹75,000; ₹1,25,000 for severe disability." },
  { key: "s24b", old: "24(b)", new: "22", label: "Home loan interest, self-occupied house", regime: "old", limit: "homeLoanInterest", note: "Up to ₹2 lakh, set off against salary." }
];
export const SECTION_KEYS = SECTIONS.map((s) => s.key);

// Section labels used on the working (old Act / new Act).
export const LAW = {
  tds: { old: "192", new: "392" },
  standardDeduction: { old: "16(ia)", new: "19" },
  professionalTax: { old: "16(iii)", new: "19" },
  rebate: { old: "87A", new: "156" },
  newRegime: { old: "115BAC", new: "202" },
  noPan: { old: "206AA", new: "—" }
};

// ---------- financial years ----------

const FY = /^(\d{4})-(\d{2})$/;
// "2026-27" for a date (India time).
export function fyOf(date = new Date()) {
  const india = new Date(date.getTime() + 5.5 * 3600000);
  const y = india.getUTCMonth() >= 3 ? india.getUTCFullYear() : india.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}
export function isFy(fy) {
  const m = FY.exec(String(fy ?? ""));
  return Boolean(m) && (Number(m[1]) + 1) % 100 === Number(m[2]);
}
export const fyStartYear = (fy) => Number(String(fy).slice(0, 4));
// The 12 months of a year: ["2026-04", ..., "2027-03"].
export function fyMonths(fy) {
  const y = fyStartYear(fy);
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((i + 3) % 12) + 1;
    return `${i < 9 ? y : y + 1}-${String(m).padStart(2, "0")}`;
  });
}

// ---------- checking what HR saves ----------

const num = (v) => (v === "" || v === null || v === undefined ? NaN : Number(v));

function checkAmount(value, name, { percent = false } = {}) {
  const n = num(value);
  if (!Number.isFinite(n) || n < 0) throw new RuleError(`${name} must be a number, 0 or more`);
  if (percent && n > 100) throw new RuleError(`${name} is a percentage, at most 100`);
  return n;
}

export class RuleError extends Error {}

function checkSlabs(rows, name) {
  if (!Array.isArray(rows) || rows.length < 2) throw new RuleError(`${name}: add at least two slabs`);
  return rows.map((row, i) => {
    const rate = checkAmount(row?.rate, `${name} slab ${i + 1} rate`, { percent: true });
    if (i === rows.length - 1) return { upTo: null, rate };
    const upTo = checkAmount(row?.upTo, `${name} slab ${i + 1} "up to"`);
    if (upTo <= 0) throw new RuleError(`${name} slab ${i + 1}: "up to" must be above 0`);
    if (i > 0 && upTo <= Number(rows[i - 1].upTo)) throw new RuleError(`${name}: slab amounts must go up`);
    return { upTo, rate };
  });
}

function checkSurcharge(rows, name) {
  if (!Array.isArray(rows)) throw new RuleError(`${name}: surcharge list missing`);
  const out = rows.map((row, i) => ({
    above: checkAmount(row?.above, `${name} surcharge ${i + 1} "income above"`),
    rate: checkAmount(row?.rate, `${name} surcharge ${i + 1} rate`, { percent: true })
  }));
  for (let i = 1; i < out.length; i++) {
    if (out[i].above <= out[i - 1].above) throw new RuleError(`${name}: surcharge amounts must go up`);
    if (out[i].rate < out[i - 1].rate) throw new RuleError(`${name}: surcharge rates must not go down`);
  }
  return out;
}

// The body HR sent, cleaned up; throws RuleError saying what is wrong.
export function cleanRules(body) {
  const b = body || {};
  const n = b.newRegime || {};
  const o = b.oldRegime || {};
  const cutoff = num(b.proofCutoffMonth);
  if (!Number.isInteger(cutoff) || cutoff < 1 || cutoff > 12) throw new RuleError("Proof cut-off month must be 1 to 12");
  const limits = {};
  for (const key of Object.keys(DEFAULT_RULES.limits)) limits[key] = checkAmount(b.limits?.[key], `Limit ${key}`);
  const metroCities = [...new Set((Array.isArray(b.metroCities) ? b.metroCities : []).map((c) => String(c).trim()).filter(Boolean))];
  if (!metroCities.length) throw new RuleError("Add at least one metro city");
  return {
    cessPercent: checkAmount(b.cessPercent, "Cess", { percent: true }),
    proofCutoffMonth: cutoff,
    noPanRate: checkAmount(b.noPanRate, "No-PAN rate", { percent: true }),
    newRegime: {
      standardDeduction: checkAmount(n.standardDeduction, "New regime standard deduction"),
      slabs: checkSlabs(n.slabs, "New regime"),
      rebateIncomeLimit: checkAmount(n.rebateIncomeLimit, "New regime rebate income limit"),
      rebateMax: checkAmount(n.rebateMax, "New regime rebate"),
      surcharge: checkSurcharge(n.surcharge, "New regime"),
      employerNpsPercent: checkAmount(n.employerNpsPercent, "New regime employer NPS %", { percent: true })
    },
    oldRegime: {
      standardDeduction: checkAmount(o.standardDeduction, "Old regime standard deduction"),
      slabs: {
        normal: checkSlabs(o.slabs?.normal, "Old regime (below 60)"),
        senior: checkSlabs(o.slabs?.senior, "Old regime (60 to 79)"),
        superSenior: checkSlabs(o.slabs?.superSenior, "Old regime (80 and above)")
      },
      rebateIncomeLimit: checkAmount(o.rebateIncomeLimit, "Old regime rebate income limit"),
      rebateMax: checkAmount(o.rebateMax, "Old regime rebate"),
      surcharge: checkSurcharge(o.surcharge, "Old regime"),
      employerNpsPercent: checkAmount(o.employerNpsPercent, "Old regime employer NPS %", { percent: true }),
      professionalTaxMax: checkAmount(o.professionalTaxMax, "Professional tax limit"),
      hraMetroPercent: checkAmount(o.hraMetroPercent, "HRA metro %", { percent: true }),
      hraNonMetroPercent: checkAmount(o.hraNonMetroPercent, "HRA non-metro %", { percent: true }),
      hraRentOverPercent: checkAmount(o.hraRentOverPercent, "HRA rent over % of basic", { percent: true })
    },
    metroCities,
    limits
  };
}

// ---------- stored per year ----------

const TaxRules = mongoose.model(
  "TaxRules",
  new mongoose.Schema(
    {
      fy: { type: String, required: true, unique: true }, // "2026-27"
      values: { type: Object, required: true },
      updatedBy: { type: String, default: "" }
    },
    { timestamps: true, collection: "tax_rules" }
  )
);

const copy = (value) => JSON.parse(JSON.stringify(value));

// -> { fy, values, saved: true|false, from: "2026-27" | "default", updatedBy, updatedAt }
export async function rulesFor(fy) {
  const own = await TaxRules.findOne({ fy }).lean();
  if (own) return { fy, values: own.values, saved: true, from: fy, updatedBy: own.updatedBy, updatedAt: own.updatedAt };
  const earlier = await TaxRules.findOne({ fy: { $lt: fy } }).sort({ fy: -1 }).lean();
  if (earlier) return { fy, values: earlier.values, saved: false, from: earlier.fy };
  return { fy, values: copy(DEFAULT_RULES), saved: false, from: "default" };
}

export async function saveRules(fy, body, username) {
  const values = cleanRules(body);
  await TaxRules.updateOne({ fy }, { $set: { values, updatedBy: username } }, { upsert: true });
  return rulesFor(fy);
}
