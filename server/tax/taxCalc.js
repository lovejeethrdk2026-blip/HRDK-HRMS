// Income Tax (TDS on salary): one employee's tax for a year under the old and
// the new regime, and the TDS still to deduct. Pure functions, no database:
// tax.controller.js gathers the numbers, the TDS Working page and its Excel
// download show them (the Excel repeats every step below as formulas, so a
// change here needs the same change in ADMIN/src/utils/tdsExcel.js).

const round = (n) => Math.round(n);
// Taxable income and tax payable are rounded to the nearest ₹10 (old 288A / 288B).
export const round10 = (n) => Math.round(n / 10) * 10;
const pos = (n) => Math.max(0, Number(n) || 0);

// Tax on `income` by slabs [{ upTo, rate }], the last upTo null (open).
export function slabTax(income, slabs) {
  let tax = 0;
  let from = 0;
  for (const { upTo, rate } of slabs) {
    const top = upTo === null ? Infinity : upTo;
    if (income > from) tax += (Math.min(income, top) - from) * (rate / 100);
    from = top;
  }
  return tax;
}

// Surcharge on `base` (tax after rebate) for `taxable` income, with marginal
// relief: tax + surcharge may go above what it is at the threshold by no more
// than the income above the threshold.
export function surchargeOf(taxable, base, tiers, slabs) {
  let i = -1;
  tiers.forEach((tier, k) => {
    if (taxable > tier.above) i = k;
  });
  if (i < 0) return 0;
  const { above, rate } = tiers[i];
  const prevRate = i > 0 ? tiers[i - 1].rate : 0;
  const full = base * (rate / 100);
  const atThreshold = slabTax(above, slabs) * (1 + prevRate / 100);
  const cap = atThreshold + (taxable - above) - base;
  return Math.max(0, Math.min(full, cap));
}

// "normal" (below 60), "senior" (60 to 79) or "superSenior" (80+), by age on
// 31 March at the end of the year; null when the date of birth is missing.
export function ageGroup(dob, fy) {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(dob ?? ""));
  if (!m) return null;
  const endYear = Number(String(fy).slice(0, 4)) + 1;
  const [mo, y] = [Number(m[2]), Number(m[3])];
  let age = endYear - y;
  if (mo > 3) age -= 1; // birthday falls after 31 March
  if (age >= 80) return "superSenior";
  if (age >= 60) return "senior";
  return "normal";
}

/*
 * input = {
 *   salary: { gross, basic, hra },  // this employer, whole year (paid + still to pay)
 *   prev: { gross, pt, tds },       // previous employer this year (Form 12B)
 *   pf, pt,                         // employee PF and professional tax, whole year
 *   otherIncome,                    // other income the employee declared
 *   age: "normal" | "senior" | "superSenior",
 *   metro: true | false,
 *   parentsSenior: true | false,
 *   items: { hraRent, s80C, ... }   // amounts that count (taxDeclaration.js)
 * }
 * -> { old: {...}, new: {...} } -- every line of the working.
 */
export function computeTax(rules, input) {
  const items = input.items || {};
  const it = (key) => pos(items[key]);
  const L = rules.limits;
  const senior = input.age === "senior" || input.age === "superSenior";
  const basic = pos(input.salary?.basic);
  const hra = pos(input.salary?.hra);
  // The employer's NPS contribution is salary too (then deducted, up to a %
  // of basic): BC365 pays none of it, so it is added here.
  const employerNps = it("s80CCD2");
  const gross = pos(input.salary?.gross) + pos(input.prev?.gross) + employerNps;
  const otherIncome = pos(input.otherIncome);

  // grossTotal and deductions unrounded, as the Excel works them.
  function finish(regime, R, slabs, grossTotal, deductions, lines) {
    const taxable = round10(Math.max(0, grossTotal - deductions));
    const tax = slabTax(taxable, slabs);
    let rebate = 0;
    if (taxable <= R.rebateIncomeLimit) rebate = Math.min(tax, R.rebateMax);
    else if (regime === "new" && tax > taxable - R.rebateIncomeLimit) rebate = tax - (taxable - R.rebateIncomeLimit); // marginal relief
    const afterRebate = tax - rebate;
    const surcharge = surchargeOf(taxable, afterRebate, R.surcharge, slabs);
    const cess = (afterRebate + surcharge) * (rules.cessPercent / 100);
    const total = round10(afterRebate + surcharge + cess);
    return { ...lines, taxable, slabTax: round(tax), rebate: round(rebate), afterRebate: round(afterRebate), surcharge: round(surcharge), cess: round(cess), total };
  }

  // ----- old regime -----
  const O = rules.oldRegime;
  const rent = it("hraRent");
  const hraPct = input.metro ? O.hraMetroPercent : O.hraNonMetroPercent;
  const hraExempt =
    rent > 0 && hra > 0 ? Math.max(0, Math.min(hra, rent - (O.hraRentOverPercent / 100) * basic, (hraPct / 100) * basic)) : 0;
  const oldStd = Math.min(O.standardDeduction, Math.max(0, gross - hraExempt));
  const oldPt = Math.min(O.professionalTaxMax, pos(input.pt) + pos(input.prev?.pt));
  const oldSalary = Math.max(0, gross - hraExempt - oldStd - oldPt);
  const houseLoss = Math.min(it("s24b"), L.homeLoanInterest);
  const oldGrossTotal = Math.max(0, oldSalary + otherIncome - houseLoss);
  const d = {
    s80C: Math.min(L.sec80C, pos(input.pf) + it("s80C") + it("s80CCC") + it("s80CCD1")),
    s80CCD1B: Math.min(L.sec80CCD1B, it("s80CCD1B")),
    s80CCD2: Math.min(employerNps, (O.employerNpsPercent / 100) * basic),
    s80D:
      Math.min(it("s80DSelf"), senior ? L.sec80DSelfSenior : L.sec80DSelf) +
      Math.min(it("s80DParents"), input.parentsSenior ? L.sec80DParentsSenior : L.sec80DParents),
    s80DD: Math.min(it("s80DD"), L.sec80DD),
    s80DDB: Math.min(it("s80DDB"), senior ? L.sec80DDBSenior : L.sec80DDB),
    s80E: it("s80E"),
    s80EEA: Math.min(it("s80EEA"), L.sec80EEA),
    s80G: it("s80G"),
    s80GG: hra > 0 ? 0 : Math.min(it("s80GG"), L.sec80GG),
    s80TTA: Math.min(it("s80TTA"), senior ? L.sec80TTB : L.sec80TTA),
    s80U: Math.min(it("s80U"), L.sec80U)
  };
  const oldDeductions = Math.min(
    Object.values(d).reduce((a, b) => a + b, 0),
    oldGrossTotal
  );
  const old = finish("old", O, O.slabs[input.age || "normal"], oldGrossTotal, oldDeductions, {
    gross: round(gross),
    hraExempt: round(hraExempt),
    standardDeduction: round(oldStd),
    professionalTax: round(oldPt),
    salaryIncome: round(oldSalary),
    houseLoss: round(houseLoss),
    otherIncome: round(otherIncome),
    grossTotal: round(oldGrossTotal),
    deductions: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, round(v)])),
    totalDeductions: round(oldDeductions)
  });

  // ----- new regime: standard deduction and employer NPS only -----
  const N = rules.newRegime;
  const newStd = Math.min(N.standardDeduction, gross);
  const newSalary = Math.max(0, gross - newStd);
  const newGrossTotal = newSalary + otherIncome;
  const newNps = Math.min(employerNps, (N.employerNpsPercent / 100) * basic, newGrossTotal);
  const neu = finish("new", N, N.slabs, newGrossTotal, newNps, {
    gross: round(gross),
    hraExempt: 0,
    standardDeduction: round(newStd),
    professionalTax: 0,
    salaryIncome: round(newSalary),
    houseLoss: 0,
    otherIncome: round(otherIncome),
    grossTotal: round(newGrossTotal),
    deductions: { s80CCD2: round(newNps) },
    totalDeductions: round(newNps)
  });

  return { old, new: neu };
}

// TDS still to deduct this year: the regime's tax (at least noPanRate% of the
// taxable income when there is no valid PAN), less TDS already deducted here
// and by a previous employer, spread over the months left.
export function computeTds(rules, { tax, taxable, panOk, paid, prevTds, monthsLeft }) {
  const noPanFloor = !panOk && tax > 0 ? round(taxable * (rules.noPanRate / 100)) : 0;
  const required = Math.max(tax, noPanFloor);
  const deducted = pos(paid) + pos(prevTds);
  const remaining = Math.max(0, required - deducted);
  const perMonth = monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : 0;
  return {
    required,
    noPanFloor,
    paid: round(pos(paid)),
    prevTds: round(pos(prevTds)),
    remaining: round(remaining),
    excess: round(Math.max(0, deducted - required)),
    monthsLeft,
    perMonth
  };
}
