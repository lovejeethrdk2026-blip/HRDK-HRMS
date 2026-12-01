// Income Tax > TDS Working > Download Excel: the year's salary TDS working
// (s.392 of the Income-tax Act 2025 / old s.192) as a workbook that works by
// itself: blue cells are inputs (from BC365, the employee master and the
// declarations), every other number is a formula, and all rates and limits
// sit on the "Rates & Limits" sheet as named cells -- change one there and
// every employee follows. The formulas repeat server/tax/taxCalc.js step by
// step; a change there needs the same change here.
//
// Every per-employee sheet has the same employee on the same row (from row
// FIRST), so a formula reads another sheet's cell on its own row.

const FIRST = 5; // row 1 title, 2 note, 3 legend, 4 headings
const S = {
  EM: "Employee Master",
  SD: "Salary Details",
  ID: "Investment & Declaration",
  TC: "Tax Calculation",
  MT: "Monthly TDS Summary",
  RL: "Rates & Limits"
};
const q = (sheet) => `'${sheet}'`;

const C = {
  head: "FF163832",
  headText: "FFFFFFFF",
  band: "FFDAF1DE",
  input: "FF1F4FD8", // blue: typed / brought in
  text: "FF051F20",
  faint: "FF6B7672",
  bad: "FFB42318",
  badFill: "FFFDE8E7",
  warnFill: "FFFFF4DB",
  goodFill: "FFE7F5EC",
  line: "FFD2D7D5"
};
const MONEY = "#,##0;[Red]-#,##0";
const PCT = "0%";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthText = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : "");
const colLetter = (n) => {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const thin = { style: "thin", color: { argb: C.line } };
const ddmmyyyyToDate = (s) => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(s || ""));
  return m ? new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]))) : null;
};

// Column letters of a sheet's column list: { key: "C", ... }.
const lettersOf = (cols) => Object.fromEntries(cols.map((c, i) => [c.key, colLetter(i + 1)]));

// Title, note, legend and headings of a per-employee sheet; returns the sheet.
function startSheet(wb, name, title, note, cols, { tab } = {}) {
  const ws = wb.addWorksheet(name, {
    views: [{ state: "frozen", xSplit: 2, ySplit: FIRST - 1, showGridLines: false }],
    properties: { tabColor: tab ? { argb: tab } : undefined }
  });
  ws.columns = cols.map((c) => ({ key: c.key, width: c.w || 14 }));
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = { bold: true, size: 14, color: { argb: C.text } };
  ws.getCell("A2").value = note;
  ws.getCell("A2").font = { italic: true, size: 9, color: { argb: C.faint } };
  ws.getCell("A3").value = "Blue = input (BC365 / employee master / declaration) · Black = formula · Rates and limits: sheet 'Rates & Limits'";
  ws.getCell("A3").font = { size: 9, color: { argb: C.input } };
  const head = ws.getRow(FIRST - 1);
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.h;
    cell.font = { bold: true, color: { argb: C.headText }, size: 9.5 };
    cell.fill = fill(c.band ? C.band : C.head);
    if (c.band) cell.font = { bold: true, color: { argb: C.text }, size: 9.5 };
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
    cell.border = { top: thin, left: thin, bottom: thin, right: thin };
  });
  head.height = 48;
  return ws;
}

// One data cell: c = { v, f, res, fmt, input, date }.
function put(ws, r, i, c, value, formula, result) {
  const cell = ws.getRow(r).getCell(i + 1);
  if (formula) cell.value = result === undefined ? { formula } : { formula, result };
  else if (c.date) cell.value = value || null;
  else cell.value = value === undefined || value === "" ? null : value;
  cell.numFmt = c.date ? "dd-mm-yyyy" : c.fmt || (c.text ? "@" : MONEY);
  if (c.text && !formula) cell.numFmt = "@";
  cell.font = { size: 10, color: { argb: formula ? C.text : C.input }, bold: Boolean(c.bold) };
  cell.border = { bottom: { style: "hair", color: { argb: C.line } } };
}

function writeRows(ws, cols, rows) {
  rows.forEach((row, n) => {
    const r = FIRST + n;
    cols.forEach((c, i) => {
      const formula = c.f ? c.f(r, row) : null;
      const value = !formula && c.v ? c.v(row) : undefined;
      const result = formula && c.res ? c.res(row) : undefined;
      put(ws, r, i, c, value, formula, result);
    });
  });
}

// Totals under the rows for the columns marked `sum`.
function writeTotals(ws, cols, count) {
  if (!count) return;
  const r = FIRST + count;
  const row = ws.getRow(r);
  row.getCell(2).value = "Total";
  row.getCell(2).font = { bold: true };
  cols.forEach((c, i) => {
    if (!c.sum) return;
    const L = colLetter(i + 1);
    const cell = row.getCell(i + 1);
    cell.value = { formula: `SUBTOTAL(9,${L}${FIRST}:${L}${r - 1})` };
    cell.numFmt = MONEY;
    cell.font = { bold: true };
    cell.border = { top: { style: "thin", color: { argb: C.text } } };
  });
}

const redIfText = (ws, ref, texts) =>
  ws.addConditionalFormatting({
    ref,
    rules: texts.map((text) => ({
      type: "containsText",
      operator: "containsText",
      text,
      style: { font: { color: { argb: C.bad }, bold: true }, fill: fill(C.badFill) }
    }))
  });

// ---------------------------------------------------------------------------

// Download the working of `rows` (the /api/tax/working rows shown on the page).
export async function downloadTdsExcel(data, rows) {
  const wb = await buildTdsWorkbook(data, rows);
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Salary-TDS-FY-${data.fy}${data.tdsMonth ? `-for-${monthText(data.tdsMonth).replace(" ", "-")}` : ""}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function buildTdsWorkbook(data, rows) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "HRMS";
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const { fy, rules, sections } = data;
  const endYear = Number(fy.slice(0, 4)) + 1;
  const fyMonths = Array.from({ length: 12 }, (_, i) => {
    const m = ((i + 3) % 12) + 1;
    return `${i < 9 ? endYear - 1 : endYear}-${String(m).padStart(2, "0")}`;
  });
  const tdsMonth = data.tdsMonth;
  const sectionOf = Object.fromEntries(sections.map((s) => [s.key, s]));

  // Items of every employee, for the Investment sheet.
  const items = rows.flatMap((row) => row.declaration.items.map((it) => ({ row, it })));

  // ----- column lists (letters first, so formulas can point across sheets) -----
  const EM = [
    { key: "id", h: "Matrix ID", w: 9, text: true, v: (x) => x.employeeId },
    { key: "code", h: "Emp code", w: 11, text: true, v: (x) => x.code },
    { key: "name", h: "Employee name", w: 26, text: true, v: (x) => x.name },
    { key: "pan", h: "PAN", w: 12, text: true, v: (x) => x.pan },
    { key: "panCheck", h: "PAN check", w: 9, text: true },
    { key: "designation", h: "Designation", w: 16, text: true, v: (x) => x.designation },
    { key: "department", h: "Department", w: 18, text: true, v: (x) => x.department },
    { key: "joining", h: "Joining date", w: 11, text: true, v: (x) => x.joiningDate },
    { key: "exit", h: "Last working day", w: 11, text: true, v: (x) => x.exitDate },
    { key: "dob", h: "Date of birth", w: 11, date: true, v: (x) => ddmmyyyyToDate(x.declaration.dob) },
    { key: "age", h: `Age on 31-03-${endYear}`, w: 8, fmt: "0" },
    { key: "ageGroup", h: "Age group (old-regime slabs)", w: 12, text: true },
    { key: "regimeChosen", h: "Regime chosen by employee", w: 10, text: true, v: (x) => (x.declaration.regime ? (x.declaration.regime === "old" ? "Old" : "New") : "") },
    { key: "regime", h: "Regime applied (blank = New, the default)", w: 10, text: true },
    { key: "metro", h: "Rented house in metro city (HRA 50%)", w: 10, text: true, v: (x) => x.declaration.metro },
    { key: "parentsSenior", h: "Parents 60+ (80D)", w: 9, text: true, v: (x) => (x.declaration.parentsSenior ? "Yes" : "No") },
    { key: "landlordPan", h: "Landlord PAN", w: 12, text: true, v: (x) => x.declaration.landlordPan },
    { key: "prevGross", h: "Previous employer salary this year (Form 12B)", w: 13, v: (x) => x.declaration.prevEmployer.gross },
    { key: "prevPt", h: "Previous employer PT", w: 10, v: (x) => x.declaration.prevEmployer.pt },
    { key: "prevTds", h: "Previous employer TDS", w: 11, v: (x) => x.declaration.prevEmployer.tds },
    { key: "otherIncome", h: "Other income declared to employer", w: 12, v: (x) => x.declaration.otherIncome },
    { key: "extraPay", h: "Bonus / incentive still expected", w: 12, v: (x) => x.declaration.extraPay },
    { key: "missing", h: "Missing information", w: 44, text: true }
  ];
  const SD = [
    { key: "id", h: "Matrix ID", w: 9, text: true, v: (x) => x.employeeId },
    { key: "name", h: "Employee name", w: 26, text: true, v: (x) => x.name },
    { key: "basisFrom", h: "Projection based on", w: 16, text: true, v: (x) => (x.salary.basis ? (x.salary.basis.from === "bc365" ? `BC365 ${monthText(x.salary.basis.month)}` : "HRMS salary split") : "—") },
    { key: "monthsLeft", h: "Months left to pay", w: 8, fmt: "0" },
    { key: "yBasic", h: "Paid: Basic", w: 11, v: (x) => x.salary.ytd.basic, sum: true },
    { key: "yHra", h: "Paid: HRA", w: 11, v: (x) => x.salary.ytd.hra, sum: true },
    { key: "yOther", h: "Paid: other regular (special, transport, stat. bonus, stipend)", w: 13, v: (x) => x.salary.ytd.other, sum: true },
    { key: "yIrr", h: "Paid: overtime, bonus, incentive", w: 12, v: (x) => x.salary.ytd.irregular, sum: true },
    { key: "yGross", h: "Paid: gross salary", w: 12, sum: true, bold: true },
    { key: "yPf", h: "Paid: employee PF", w: 11, v: (x) => x.salary.ytd.pf, sum: true },
    { key: "yPt", h: "Paid: professional tax", w: 10, v: (x) => x.salary.ytd.pt, sum: true },
    { key: "mBasic", h: "Per month: Basic", w: 11, band: true, v: (x) => x.salary.basis?.basic || 0 },
    { key: "mHra", h: "Per month: HRA", w: 10, band: true, v: (x) => x.salary.basis?.hra || 0 },
    { key: "mOther", h: "Per month: other regular", w: 11, band: true, v: (x) => x.salary.basis?.other || 0 },
    { key: "mPf", h: "Per month: PF", w: 9, band: true, v: (x) => x.salary.basis?.pf || 0 },
    { key: "mPt", h: "Per month: PT", w: 9, band: true, v: (x) => x.salary.basis?.pt || 0 },
    { key: "pBasic", h: "To pay: Basic", w: 11, sum: true },
    { key: "pHra", h: "To pay: HRA", w: 10, sum: true },
    { key: "pOther", h: "To pay: other regular", w: 11, sum: true },
    { key: "pExtra", h: "To pay: bonus / incentive expected", w: 11, sum: true },
    { key: "pGross", h: "To pay: gross", w: 12, sum: true, bold: true },
    { key: "pPf", h: "To pay: PF", w: 10, sum: true },
    { key: "pPt", h: "To pay: PT", w: 9, sum: true },
    { key: "aBasic", h: "Year: Basic", w: 12, sum: true },
    { key: "aHra", h: "Year: HRA received", w: 11, sum: true },
    { key: "aGross", h: "Year: gross salary", w: 13, sum: true, bold: true },
    { key: "aPf", h: "Year: employee PF", w: 11, sum: true },
    { key: "aPt", h: "Year: professional tax", w: 10, sum: true },
    ...fyMonths.map((m) => ({ key: `g${m}`, h: `Gross ${monthText(m)}${m > (data.upto || "") ? " (projected)" : ""}`, w: 11, band: m > (data.upto || ""), sum: true }))
  ];
  const ID = [
    { key: "id", h: "Matrix ID", w: 9, text: true },
    { key: "name", h: "Employee name", w: 24, text: true },
    { key: "section", h: "Section code", w: 10, text: true },
    { key: "oldSec", h: "Section (1961 Act)", w: 11, text: true },
    { key: "newSec", h: "Section (2025 Act)", w: 10, text: true },
    { key: "desc", h: "Deduction / exemption", w: 40, text: true },
    { key: "regime", h: "Allowed in", w: 10, text: true },
    { key: "item", h: "Investment / details", w: 26, text: true },
    { key: "declared", h: "Declared amount", w: 12 },
    { key: "proof", h: "Proof amount", w: 12 },
    { key: "status", h: "Proof status", w: 11, text: true },
    { key: "counted", h: "Amount counted", w: 12, bold: true },
    { key: "note", h: "Note", w: 30, text: true }
  ];
  const TC = [
    { key: "id", h: "Matrix ID", w: 9, text: true },
    { key: "name", h: "Employee name", w: 26, text: true },
    { key: "age", h: "Age group", w: 11, text: true },
    { key: "regime", h: "Regime applied", w: 8, text: true },
    { key: "metro", h: "Metro", w: 6, text: true },
    // common inputs
    { key: "nps", h: "Employer NPS [80CCD(2) / s.124]", w: 11, band: true },
    { key: "gross", h: "Gross salary (this + previous employer + employer NPS)", w: 13, band: true, bold: true, sum: true },
    { key: "basic", h: "Basic for the year", w: 12, band: true },
    { key: "hra", h: "HRA received", w: 11, band: true },
    { key: "pf", h: "Employee PF (goes in 80C)", w: 11, band: true },
    { key: "pt", h: "Professional tax paid", w: 10, band: true },
    { key: "other", h: "Other income declared", w: 10, band: true },
    { key: "rent", h: "Rent paid (counted)", w: 11, band: true },
    { key: "i80C", h: "80C + 80CCC + 80CCD(1) items (counted)", w: 12, band: true },
    { key: "i80CCD1B", h: "80CCD(1B) NPS (counted)", w: 10, band: true },
    { key: "iDSelf", h: "80D self (counted)", w: 10, band: true },
    { key: "iDPar", h: "80D parents (counted)", w: 10, band: true },
    { key: "i80DD", h: "80DD", w: 9, band: true },
    { key: "i80DDB", h: "80DDB", w: 9, band: true },
    { key: "i80E", h: "80E", w: 9, band: true },
    { key: "i80EEA", h: "80EEA", w: 9, band: true },
    { key: "i80G", h: "80G", w: 9, band: true },
    { key: "i80GG", h: "80GG", w: 9, band: true },
    { key: "i80TTA", h: "80TTA / 80TTB", w: 9, band: true },
    { key: "i80U", h: "80U", w: 9, band: true },
    { key: "i24b", h: "Home loan interest 24(b)", w: 10, band: true },
    // old regime
    { key: "oHra", h: "OLD: HRA exempt [10(13A) / s.11]", w: 11 },
    { key: "oStd", h: "OLD: Standard deduction [16(ia) / s.19]", w: 11 },
    { key: "oPt", h: "OLD: Professional tax [16(iii)]", w: 10 },
    { key: "oSal", h: "OLD: Income from salary", w: 12 },
    { key: "oHouse", h: "OLD: House property loss [24(b) / s.22]", w: 11 },
    { key: "oGti", h: "OLD: Gross total income", w: 12 },
    { key: "o80C", h: "OLD: 80C incl. PF [s.123]", w: 11 },
    { key: "o80CCD1B", h: "OLD: 80CCD(1B) [s.124]", w: 10 },
    { key: "o80CCD2", h: "OLD: 80CCD(2) [s.124]", w: 10 },
    { key: "o80D", h: "OLD: 80D [s.126]", w: 10 },
    { key: "oOtherDed", h: "OLD: 80DD, 80DDB, 80E, 80EEA, 80G, 80GG, 80TTA/B, 80U", w: 12 },
    { key: "oDed", h: "OLD: Total deductions", w: 11 },
    { key: "oTaxable", h: "OLD: Taxable income (rounded to ₹10)", w: 12, bold: true },
    { key: "oSlab", h: "OLD: Tax on slabs", w: 11 },
    { key: "oRebate", h: "OLD: Rebate [87A / s.156]", w: 10 },
    { key: "oAfter", h: "OLD: Tax after rebate", w: 11 },
    { key: "oSur", h: "OLD: Surcharge (with marginal relief)", w: 10 },
    { key: "oCess", h: "OLD: Health & education cess", w: 10 },
    { key: "oTotal", h: "OLD: TAX FOR THE YEAR", w: 12, bold: true, sum: true },
    // new regime
    { key: "nStd", h: "NEW: Standard deduction [s.19]", w: 11, band: true },
    { key: "nSal", h: "NEW: Income from salary", w: 12, band: true },
    { key: "nGti", h: "NEW: Gross total income", w: 12, band: true },
    { key: "n80CCD2", h: "NEW: 80CCD(2) employer NPS [s.124]", w: 11, band: true },
    { key: "nTaxable", h: "NEW: Taxable income (rounded to ₹10)", w: 12, band: true, bold: true },
    { key: "nSlab", h: "NEW: Tax on slabs [115BAC / s.202]", w: 11, band: true },
    { key: "nRebate", h: "NEW: Rebate with marginal relief [87A / s.156]", w: 11, band: true },
    { key: "nAfter", h: "NEW: Tax after rebate", w: 11, band: true },
    { key: "nSur", h: "NEW: Surcharge (with marginal relief)", w: 10, band: true },
    { key: "nCess", h: "NEW: Health & education cess", w: 10, band: true },
    { key: "nTotal", h: "NEW: TAX FOR THE YEAR", w: 12, band: true, bold: true, sum: true },
    // result
    { key: "better", h: "Cheaper regime", w: 9, text: true },
    { key: "saving", h: "Saving a year in cheaper regime", w: 11 },
    { key: "taxable", h: "Taxable income (regime applied)", w: 13 },
    { key: "annual", h: "ANNUAL TAX LIABILITY (regime applied)", w: 13, bold: true, sum: true },
    // surcharge helpers
    { key: "oIdx", h: "helper: old surcharge band", w: 7, fmt: "0" },
    { key: "oAt", h: "helper: old band starts at", w: 11 },
    { key: "oRate", h: "helper: old surcharge rate", w: 7, fmt: PCT },
    { key: "oPrev", h: "helper: old rate below", w: 7, fmt: PCT },
    { key: "oTaxAt", h: "helper: old tax at band start", w: 11 },
    { key: "nIdx", h: "helper: new surcharge band", w: 7, fmt: "0" },
    { key: "nAt", h: "helper: new band starts at", w: 11 },
    { key: "nRate", h: "helper: new surcharge rate", w: 7, fmt: PCT },
    { key: "nPrev", h: "helper: new rate below", w: 7, fmt: PCT },
    { key: "nTaxAt", h: "helper: new tax at band start", w: 11 }
  ];
  const MT = [
    { key: "id", h: "Matrix ID", w: 9, text: true },
    { key: "name", h: "Employee name", w: 26, text: true },
    { key: "pan", h: "PAN check", w: 9, text: true },
    { key: "regime", h: "Regime", w: 7, text: true },
    { key: "annual", h: "Annual tax liability", w: 12, sum: true },
    { key: "taxable", h: "Taxable income", w: 12 },
    { key: "noPan", h: "No-PAN minimum [206AA]", w: 11, sum: true },
    { key: "due", h: "Tax to deduct this year", w: 12, bold: true, sum: true },
    ...fyMonths.map((m) => ({ key: `t${m}`, h: `TDS ${monthText(m)}`, w: 9, sum: true, band: m > (data.upto || "") })),
    { key: "paid", h: "TDS deducted here so far", w: 12, sum: true },
    { key: "prevTds", h: "TDS by previous employer", w: 11, sum: true },
    { key: "deducted", h: "Total TDS deducted", w: 12, sum: true },
    { key: "remaining", h: "Remaining TDS payable", w: 12, bold: true, sum: true },
    { key: "excess", h: "TDS deducted in excess", w: 11, sum: true },
    { key: "monthsLeft", h: "Months left", w: 7, fmt: "0" },
    { key: "monthly", h: tdsMonth ? `MONTHLY TDS from ${monthText(tdsMonth)}` : "Monthly TDS (year closed)", w: 13, bold: true, sum: true },
    { key: "flags", h: "Flags (HRMS check)", w: 70, text: true }
  ];
  const L = { EM: lettersOf(EM), SD: lettersOf(SD), ID: lettersOf(ID), TC: lettersOf(TC), MT: lettersOf(MT) };
  const at = (sheet, key, r) => `${q(S[sheet])}!$${L[sheet][key]}${r}`; // another sheet, same row
  const me = (sheet, key, r) => `${L[sheet][key]}${r}`;
  const whole = (key) => `${q(S.ID)}!$${L.ID[key]}:$${L.ID[key]}`;
  const counted = (r, ...keys) =>
    keys.map((k) => `SUMIFS(${whole("counted")},${whole("id")},$A${r},${whole("section")},"${k}")`).join("+");
  const slab = (prefix, x) => `SUMPRODUCT((${x}>${prefix}_Lower)*(${x}-${prefix}_Lower)*${prefix}_Step)`;

  // ----- Employee Master -----
  const em = (k, r) => me("EM", k, r);
  Object.assign(EM.find((c) => c.key === "panCheck"), {
    f: (r) => `IF(${em("pan", r)}="","MISSING",IF(AND(LEN(${em("pan", r)})=10,SUMPRODUCT(--ISNUMBER(--MID(${em("pan", r)},{1,2,3,4,5,10},1)))=0,ISNUMBER(--MID(${em("pan", r)},6,4))),"OK","CHECK"))`,
    res: (x) => (x.panOk ? "OK" : x.pan ? "CHECK" : "MISSING")
  });
  Object.assign(EM.find((c) => c.key === "age"), { f: (r) => `IF(${em("dob", r)}="","",DATEDIF(${em("dob", r)},DATE(${endYear},3,31),"y"))` });
  Object.assign(EM.find((c) => c.key === "ageGroup"), {
    f: (r) => `IF(${em("age", r)}="","Below 60",IF(${em("age", r)}>=80,"Super senior",IF(${em("age", r)}>=60,"Senior","Below 60")))`,
    res: (x) => ({ superSenior: "Super senior", senior: "Senior" })[x.declaration.age] || "Below 60"
  });
  Object.assign(EM.find((c) => c.key === "regime"), {
    f: (r) => `IF(${em("regimeChosen", r)}="","New",${em("regimeChosen", r)})`,
    res: (x) => (x.applied === "old" ? "Old" : "New")
  });
  Object.assign(EM.find((c) => c.key === "missing"), {
    f: (r) => {
      const rent = counted(r, "hraRent");
      return (
        `TRIM(IF(${em("panCheck", r)}<>"OK","PAN "&${em("panCheck", r)}&"; ","")` +
        `&IF(${em("dob", r)}="","Date of birth missing; ","")` +
        `&IF(${em("regimeChosen", r)}="","Regime not chosen (New used); ","")` +
        `&IF(AND(${rent}>0,${em("metro", r)}=""),"Metro / non-metro not set; ","")` +
        `&IF(AND(${rent}>L_LandlordPan,${em("landlordPan", r)}=""),"Landlord PAN needed; ",""))`
      );
    }
  });

  // ----- Salary Details -----
  const sd = (k, r) => me("SD", k, r);
  const sdF = {
    monthsLeft: { f: (r, x) => (x.salary.monthsLeft === data.monthsLeft ? "MonthsLeft" : null), res: (x) => x.salary.monthsLeft },
    yGross: { f: (r) => `SUM(${sd("yBasic", r)}:${sd("yIrr", r)})`, res: (x) => x.salary.ytd.gross },
    pBasic: { f: (r) => `${sd("mBasic", r)}*${sd("monthsLeft", r)}` },
    pHra: { f: (r) => `${sd("mHra", r)}*${sd("monthsLeft", r)}` },
    pOther: { f: (r) => `${sd("mOther", r)}*${sd("monthsLeft", r)}` },
    pExtra: { f: (r) => at("EM", "extraPay", r) },
    pGross: { f: (r) => `SUM(${sd("pBasic", r)}:${sd("pExtra", r)})`, res: (x) => x.salary.projected.gross },
    pPf: { f: (r) => `${sd("mPf", r)}*${sd("monthsLeft", r)}` },
    pPt: { f: (r) => `${sd("mPt", r)}*${sd("monthsLeft", r)}` },
    aBasic: { f: (r) => `${sd("yBasic", r)}+${sd("pBasic", r)}`, res: (x) => x.salary.annual.basic },
    aHra: { f: (r) => `${sd("yHra", r)}+${sd("pHra", r)}`, res: (x) => x.salary.annual.hra },
    aGross: { f: (r) => `${sd("yGross", r)}+${sd("pGross", r)}`, res: (x) => x.salary.annual.gross },
    aPf: { f: (r) => `${sd("yPf", r)}+${sd("pPf", r)}`, res: (x) => x.salary.annual.pf },
    aPt: { f: (r) => `${sd("yPt", r)}+${sd("pPt", r)}`, res: (x) => x.salary.annual.pt }
  };
  for (const c of SD) Object.assign(c, sdF[c.key] || {});
  // The months: paid ones from BC365, the rest projected (Basic + HRA + other a
  // month) for the last "months left" months of the year -- so someone joining
  // in January shows pay from January only.
  fyMonths.forEach((m, i) => {
    const c = SD.find((x) => x.key === `g${m}`);
    const toMarch = 12 - i; // this month and the ones after it, to March
    if (m <= (data.upto || "")) c.v = (x) => x.salary.monthly.find((p) => p.month === m)?.gross || 0;
    else c.f = (r) => `IF(${toMarch}<=${sd("monthsLeft", r)},${sd("mBasic", r)}+${sd("mHra", r)}+${sd("mOther", r)},0)`;
  });
  // monthsLeft: =MonthsLeft, or a typed 0 for someone who has left.
  SD.find((c) => c.key === "monthsLeft").v = (x) => x.salary.monthsLeft;

  // ----- Tax Calculation -----
  const tc = (k, r) => me("TC", k, r);
  const senior = (r) => `OR(${tc("age", r)}="Senior",${tc("age", r)}="Super senior")`;
  const oldSlab = (r, x) => `IF(${tc("age", r)}="Super senior",${slab("Old_SS", x)},IF(${tc("age", r)}="Senior",${slab("Old_S", x)},${slab("Old_N", x)}))`;
  const tcF = {
    id: { v: (x) => x.employeeId },
    name: { v: (x) => x.name },
    age: { f: (r) => at("EM", "ageGroup", r) },
    regime: { f: (r) => at("EM", "regime", r) },
    metro: { f: (r) => `IF(${at("EM", "metro", r)}="Yes","Yes","No")` },
    nps: { f: (r) => counted(r, "s80CCD2") },
    gross: { f: (r) => `${at("SD", "aGross", r)}+${at("EM", "prevGross", r)}+${tc("nps", r)}`, res: (x) => x.tax.old.gross },
    basic: { f: (r) => at("SD", "aBasic", r) },
    hra: { f: (r) => at("SD", "aHra", r) },
    pf: { f: (r) => at("SD", "aPf", r) },
    pt: { f: (r) => `${at("SD", "aPt", r)}+${at("EM", "prevPt", r)}` },
    other: { f: (r) => at("EM", "otherIncome", r) },
    rent: { f: (r) => counted(r, "hraRent") },
    i80C: { f: (r) => counted(r, "s80C", "s80CCC", "s80CCD1") },
    i80CCD1B: { f: (r) => counted(r, "s80CCD1B") },
    iDSelf: { f: (r) => counted(r, "s80DSelf") },
    iDPar: { f: (r) => counted(r, "s80DParents") },
    i80DD: { f: (r) => counted(r, "s80DD") },
    i80DDB: { f: (r) => counted(r, "s80DDB") },
    i80E: { f: (r) => counted(r, "s80E") },
    i80EEA: { f: (r) => counted(r, "s80EEA") },
    i80G: { f: (r) => counted(r, "s80G") },
    i80GG: { f: (r) => counted(r, "s80GG") },
    i80TTA: { f: (r) => counted(r, "s80TTA") },
    i80U: { f: (r) => counted(r, "s80U") },
    i24b: { f: (r) => counted(r, "s24b") },
    oHra: {
      f: (r) =>
        `IF(AND(${tc("rent", r)}>0,${tc("hra", r)}>0),MAX(0,MIN(${tc("hra", r)},${tc("rent", r)}-HRA_RentOver*${tc("basic", r)},IF(${tc("metro", r)}="Yes",HRA_Metro,HRA_NonMetro)*${tc("basic", r)})),0)`,
      res: (x) => x.tax.old.hraExempt
    },
    oStd: { f: (r) => `MIN(Old_Std,MAX(0,${tc("gross", r)}-${tc("oHra", r)}))`, res: (x) => x.tax.old.standardDeduction },
    oPt: { f: (r) => `MIN(PT_Max,${tc("pt", r)})`, res: (x) => x.tax.old.professionalTax },
    oSal: { f: (r) => `MAX(0,${tc("gross", r)}-${tc("oHra", r)}-${tc("oStd", r)}-${tc("oPt", r)})`, res: (x) => x.tax.old.salaryIncome },
    oHouse: { f: (r) => `MIN(${tc("i24b", r)},L_HomeLoan)`, res: (x) => x.tax.old.houseLoss },
    oGti: { f: (r) => `MAX(0,${tc("oSal", r)}+${tc("other", r)}-${tc("oHouse", r)})`, res: (x) => x.tax.old.grossTotal },
    o80C: { f: (r) => `MIN(L_80C,${tc("pf", r)}+${tc("i80C", r)})`, res: (x) => x.tax.old.deductions.s80C },
    o80CCD1B: { f: (r) => `MIN(L_80CCD1B,${tc("i80CCD1B", r)})`, res: (x) => x.tax.old.deductions.s80CCD1B },
    o80CCD2: { f: (r) => `MIN(${tc("nps", r)},Old_NpsPct*${tc("basic", r)})`, res: (x) => x.tax.old.deductions.s80CCD2 },
    o80D: {
      f: (r) =>
        `MIN(${tc("iDSelf", r)},IF(${senior(r)},L_80D_SelfSr,L_80D_Self))+MIN(${tc("iDPar", r)},IF(${at("EM", "parentsSenior", r)}="Yes",L_80D_ParSr,L_80D_Par))`,
      res: (x) => x.tax.old.deductions.s80D
    },
    oOtherDed: {
      f: (r) =>
        `MIN(${tc("i80DD", r)},L_80DD)+MIN(${tc("i80DDB", r)},IF(${senior(r)},L_80DDB_Sr,L_80DDB))+${tc("i80E", r)}+MIN(${tc("i80EEA", r)},L_80EEA)+${tc("i80G", r)}` +
        `+IF(${tc("hra", r)}>0,0,MIN(${tc("i80GG", r)},L_80GG))+MIN(${tc("i80TTA", r)},IF(${senior(r)},L_80TTB,L_80TTA))+MIN(${tc("i80U", r)},L_80U)`
    },
    oDed: { f: (r) => `MIN(SUM(${tc("o80C", r)}:${tc("oOtherDed", r)}),${tc("oGti", r)})`, res: (x) => x.tax.old.totalDeductions },
    oTaxable: { f: (r) => `ROUND(MAX(0,${tc("oGti", r)}-${tc("oDed", r)}),-1)`, res: (x) => x.tax.old.taxable },
    oSlab: { f: (r) => oldSlab(r, tc("oTaxable", r)), res: (x) => x.tax.old.slabTax },
    oRebate: { f: (r) => `IF(${tc("oTaxable", r)}<=Old_RebLimit,MIN(${tc("oSlab", r)},Old_RebMax),0)`, res: (x) => x.tax.old.rebate },
    oAfter: { f: (r) => `${tc("oSlab", r)}-${tc("oRebate", r)}`, res: (x) => x.tax.old.afterRebate },
    oSur: {
      f: (r) =>
        `IF(${tc("oIdx", r)}=0,0,MAX(0,MIN(${tc("oAfter", r)}*${tc("oRate", r)},${tc("oTaxAt", r)}*(1+${tc("oPrev", r)})+(${tc("oTaxable", r)}-${tc("oAt", r)})-${tc("oAfter", r)})))`,
      res: (x) => x.tax.old.surcharge
    },
    oCess: { f: (r) => `(${tc("oAfter", r)}+${tc("oSur", r)})*Cess`, res: (x) => x.tax.old.cess },
    oTotal: { f: (r) => `ROUND(${tc("oAfter", r)}+${tc("oSur", r)}+${tc("oCess", r)},-1)`, res: (x) => x.tax.old.total },
    nStd: { f: (r) => `MIN(New_Std,${tc("gross", r)})`, res: (x) => x.tax.new.standardDeduction },
    nSal: { f: (r) => `MAX(0,${tc("gross", r)}-${tc("nStd", r)})`, res: (x) => x.tax.new.salaryIncome },
    nGti: { f: (r) => `${tc("nSal", r)}+${tc("other", r)}`, res: (x) => x.tax.new.grossTotal },
    n80CCD2: { f: (r) => `MIN(${tc("nps", r)},New_NpsPct*${tc("basic", r)},${tc("nGti", r)})`, res: (x) => x.tax.new.deductions.s80CCD2 },
    nTaxable: { f: (r) => `ROUND(MAX(0,${tc("nGti", r)}-${tc("n80CCD2", r)}),-1)`, res: (x) => x.tax.new.taxable },
    nSlab: { f: (r) => slab("New", tc("nTaxable", r)), res: (x) => x.tax.new.slabTax },
    nRebate: {
      f: (r) =>
        `IF(${tc("nTaxable", r)}<=New_RebLimit,MIN(${tc("nSlab", r)},New_RebMax),IF(${tc("nSlab", r)}>${tc("nTaxable", r)}-New_RebLimit,${tc("nSlab", r)}-(${tc("nTaxable", r)}-New_RebLimit),0))`,
      res: (x) => x.tax.new.rebate
    },
    nAfter: { f: (r) => `${tc("nSlab", r)}-${tc("nRebate", r)}`, res: (x) => x.tax.new.afterRebate },
    nSur: {
      f: (r) =>
        `IF(${tc("nIdx", r)}=0,0,MAX(0,MIN(${tc("nAfter", r)}*${tc("nRate", r)},${tc("nTaxAt", r)}*(1+${tc("nPrev", r)})+(${tc("nTaxable", r)}-${tc("nAt", r)})-${tc("nAfter", r)})))`,
      res: (x) => x.tax.new.surcharge
    },
    nCess: { f: (r) => `(${tc("nAfter", r)}+${tc("nSur", r)})*Cess`, res: (x) => x.tax.new.cess },
    nTotal: { f: (r) => `ROUND(${tc("nAfter", r)}+${tc("nSur", r)}+${tc("nCess", r)},-1)`, res: (x) => x.tax.new.total },
    better: { f: (r) => `IF(${tc("oTotal", r)}<${tc("nTotal", r)},"Old","New")`, res: (x) => (x.better === "old" ? "Old" : "New") },
    saving: { f: (r) => `ABS(${tc("oTotal", r)}-${tc("nTotal", r)})`, res: (x) => x.saving },
    taxable: { f: (r) => `IF(${tc("regime", r)}="Old",${tc("oTaxable", r)},${tc("nTaxable", r)})`, res: (x) => x.tax[x.applied].taxable },
    annual: { f: (r) => `IF(${tc("regime", r)}="Old",${tc("oTotal", r)},${tc("nTotal", r)})`, res: (x) => x.tax[x.applied].total },
    oIdx: { f: (r) => `COUNTIF(Old_SurAbove,"<"&${tc("oTaxable", r)})` },
    oAt: { f: (r) => `IF(${tc("oIdx", r)}=0,0,INDEX(Old_SurAbove,${tc("oIdx", r)}))` },
    oRate: { f: (r) => `IF(${tc("oIdx", r)}=0,0,INDEX(Old_SurRate,${tc("oIdx", r)}))` },
    oPrev: { f: (r) => `IF(${tc("oIdx", r)}>1,INDEX(Old_SurRate,${tc("oIdx", r)}-1),0)` },
    oTaxAt: { f: (r) => `IF(${tc("oIdx", r)}=0,0,${oldSlab(r, tc("oAt", r))})` },
    nIdx: { f: (r) => `COUNTIF(New_SurAbove,"<"&${tc("nTaxable", r)})` },
    nAt: { f: (r) => `IF(${tc("nIdx", r)}=0,0,INDEX(New_SurAbove,${tc("nIdx", r)}))` },
    nRate: { f: (r) => `IF(${tc("nIdx", r)}=0,0,INDEX(New_SurRate,${tc("nIdx", r)}))` },
    nPrev: { f: (r) => `IF(${tc("nIdx", r)}>1,INDEX(New_SurRate,${tc("nIdx", r)}-1),0)` },
    nTaxAt: { f: (r) => `IF(${tc("nIdx", r)}=0,0,${slab("New", tc("nAt", r))})` }
  };
  for (const c of TC) Object.assign(c, tcF[c.key] || {});

  // ----- Monthly TDS Summary -----
  const mt = (k, r) => me("MT", k, r);
  const firstT = L.MT[`t${fyMonths[0]}`];
  const lastT = L.MT[`t${fyMonths[11]}`];
  const mtF = {
    id: { v: (x) => x.employeeId },
    name: { v: (x) => x.name },
    pan: { f: (r) => at("EM", "panCheck", r), res: (x) => (x.panOk ? "OK" : x.pan ? "CHECK" : "MISSING") },
    regime: { f: (r) => at("EM", "regime", r), res: (x) => (x.applied === "old" ? "Old" : "New") },
    annual: { f: (r) => at("TC", "annual", r), res: (x) => x.tax[x.applied].total },
    taxable: { f: (r) => at("TC", "taxable", r), res: (x) => x.tax[x.applied].taxable },
    noPan: { f: (r) => `IF(AND(${mt("pan", r)}<>"OK",${mt("annual", r)}>0),ROUND(${mt("taxable", r)}*NoPanRate,0),0)`, res: (x) => x.tds.noPanFloor },
    due: { f: (r) => `MAX(${mt("annual", r)},${mt("noPan", r)})`, res: (x) => x.tds.required },
    paid: { f: (r) => `SUM(${firstT}${r}:${lastT}${r})`, res: (x) => x.tds.paid },
    prevTds: { f: (r) => at("EM", "prevTds", r), res: (x) => x.tds.prevTds },
    deducted: { f: (r) => `${mt("paid", r)}+${mt("prevTds", r)}` },
    remaining: { f: (r) => `MAX(0,${mt("due", r)}-${mt("deducted", r)})`, res: (x) => x.tds.remaining },
    excess: { f: (r) => `MAX(0,${mt("deducted", r)}-${mt("due", r)})`, res: (x) => x.tds.excess },
    monthsLeft: { f: (r) => at("SD", "monthsLeft", r), res: (x) => x.tds.monthsLeft },
    monthly: { f: (r) => `IF(${mt("monthsLeft", r)}>0,ROUNDUP(${mt("remaining", r)}/${mt("monthsLeft", r)},0),0)`, res: (x) => x.tds.perMonth },
    flags: { v: (x) => x.flags.map((f) => f.text).join(" | ") }
  };
  for (const c of MT) Object.assign(c, mtF[c.key] || {});
  for (const m of fyMonths) {
    const c = MT.find((x) => x.key === `t${m}`);
    c.v = m <= (data.upto || "") ? (x) => x.salary.monthly.find((p) => p.month === m)?.tds || 0 : () => null;
  }

  // ----- write the sheets, in the order asked for -----
  const postedText = data.upto ? `Salary from BC365 up to ${monthText(data.upto)}; ${data.monthsLeft} month(s) left projected.` : "No salary posted yet; the whole year projected.";
  const common = `FY ${fy} (tax year ${fy}) · Income-tax Act 2025 · TDS on salary s.392 (old s.192) · ${postedText} · Made ${new Date().toLocaleString("en-IN")}`;

  const wsEM = startSheet(wb, S.EM, `Employee Master — Salary TDS FY ${fy}`, common, EM, { tab: "FF235347" });
  writeRows(wsEM, EM, rows);
  const emEnd = FIRST + Math.max(rows.length, 1) - 1;
  redIfText(wsEM, `${L.EM.panCheck}${FIRST}:${L.EM.panCheck}${emEnd}`, ["MISSING", "CHECK"]);
  redIfText(wsEM, `${L.EM.missing}${FIRST}:${L.EM.missing}${emEnd}`, ["PAN", "missing", "needed", "not set"]);
  const yesNo = { type: "list", allowBlank: true, formulae: ['"Yes,No"'] };
  for (let r = FIRST; r <= emEnd; r++) {
    wsEM.getCell(`${L.EM.regimeChosen}${r}`).dataValidation = { type: "list", allowBlank: true, formulae: ['"New,Old"'] };
    wsEM.getCell(`${L.EM.metro}${r}`).dataValidation = yesNo;
    wsEM.getCell(`${L.EM.parentsSenior}${r}`).dataValidation = yesNo;
  }

  const wsSD = startSheet(wb, S.SD, `Salary Details — FY ${fy}`, `${common} · Projection = last month's Basic, HRA and other regular pay × months left; overtime, bonus and incentive are not projected (enter what is still expected on Employee Master).`, SD, { tab: "FF235347" });
  writeRows(wsSD, SD, rows);
  writeTotals(wsSD, SD, rows.length);

  const wsID = startSheet(wb, S.ID, `Investment & Declaration (Form 12BB) — FY ${fy}`, `${common} · Amount counted: Verified = proof amount; Rejected = 0; Declared / Submitted = declared amount until the proof cut-off on 'Rates & Limits', then 0. Add rows at the bottom: use the Section code from 'Rates & Limits'.`, ID, { tab: "FF8EB69B" });
  const statusList = { type: "list", allowBlank: true, formulae: ['"Declared,Submitted,Verified,Rejected"'] };
  const codeList = { type: "list", allowBlank: true, formulae: [`"${sections.map((s) => s.key).join(",")}"`] };
  const idRowsTotal = items.length + 40; // room to add items by hand
  for (let n = 0; n < idRowsTotal; n++) {
    const r = FIRST + n;
    const entry = items[n];
    const sec = entry ? sectionOf[entry.it.section] : null;
    const values = entry
      ? {
          id: entry.row.employeeId,
          name: entry.row.name,
          section: entry.it.section,
          item: entry.it.item,
          declared: entry.it.declared,
          proof: entry.it.proof,
          status: entry.it.status,
          note: entry.it.note
        }
      : {};
    ID.forEach((c, i) => {
      let formula = null;
      let result;
      if (c.key === "oldSec" || c.key === "newSec" || c.key === "desc" || c.key === "regime") {
        const col = { oldSec: 2, newSec: 3, desc: 4, regime: 5 }[c.key];
        formula = `IF(${me("ID", "section", r)}="","",IFERROR(VLOOKUP(${me("ID", "section", r)},SectionTable,${col},FALSE),"Unknown code"))`;
        if (sec) result = { oldSec: sec.old, newSec: sec.new, desc: sec.label, regime: sec.regime === "both" ? "Both regimes" : "Old regime" }[c.key];
      } else if (c.key === "counted") {
        formula = `IF(${me("ID", "status", r)}="Verified",${me("ID", "proof", r)},IF(OR(${me("ID", "status", r)}="Rejected",ProofCutoffPassed),0,${me("ID", "declared", r)}))`;
        if (entry) result = entry.it.counted;
      }
      put(wsID, r, i, c, values[c.key], formula, result);
    });
    wsID.getCell(`${L.ID.status}${r}`).dataValidation = statusList;
    wsID.getCell(`${L.ID.section}${r}`).dataValidation = codeList;
  }

  const wsTC = startSheet(wb, S.TC, `Tax Calculation — Old vs New regime, FY ${fy}`, `${common} · Shaded columns: inputs gathered from the other sheets, and the new regime. Section numbers: [1961 Act / 2025 Act].`, TC, { tab: "FF163832" });
  writeRows(wsTC, TC, rows);
  writeTotals(wsTC, TC, rows.length);
  const tcEnd = FIRST + Math.max(rows.length, 1) - 1;
  wsTC.addConditionalFormatting({
    ref: `${L.TC.better}${FIRST}:${L.TC.better}${tcEnd}`,
    rules: [{ type: "expression", formulae: [`${L.TC.better}${FIRST}<>${L.TC.regime}${FIRST}`], style: { fill: fill(C.warnFill) } }]
  });

  const wsMT = startSheet(wb, S.MT, `Monthly TDS Summary — FY ${fy}${tdsMonth ? `, TDS for ${monthText(tdsMonth)} onwards` : ""}`, common, MT, { tab: "FFB58A3C" });
  writeRows(wsMT, MT, rows);
  writeTotals(wsMT, MT, rows.length);
  const mtEnd = FIRST + Math.max(rows.length, 1) - 1;
  redIfText(wsMT, `${L.MT.pan}${FIRST}:${L.MT.pan}${mtEnd}`, ["MISSING", "CHECK"]);
  rows.forEach((x, n) => {
    const cell = wsMT.getCell(`${L.MT.flags}${FIRST + n}`);
    const worst = x.flags.some((f) => f.level === "error") ? C.badFill : x.flags.some((f) => f.level === "warn") ? C.warnFill : null;
    if (worst) cell.fill = fill(worst);
    cell.alignment = { wrapText: false };
  });
  wsMT.getColumn(L.MT.monthly).eachCell((cell, r) => {
    if (r >= FIRST) cell.fill = fill(C.goodFill);
  });

  writeRates(wb, data, endYear);
  wb.views = [{ activeTab: 4 }]; // open on Monthly TDS Summary
  return wb;
}

// ---------------------------------------------------------------------------
// Rates & Limits: every rate as a named cell, the slab and surcharge tables as
// named ranges, the section table the Investment sheet looks codes up in.

function writeRates(wb, data, endYear) {
  const { fy, rules, sections } = data;
  const ws = wb.addWorksheet(S.RL, { views: [{ showGridLines: false }], properties: { tabColor: { argb: "FF6B7672" } } });
  ws.columns = [{ width: 44 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 12 }, { width: 70 }];
  const RL = q(S.RL);
  let r = 1;
  const title = (text, sub) => {
    ws.getCell(`A${r}`).value = text;
    ws.getCell(`A${r}`).font = { bold: true, size: sub ? 11 : 14, color: { argb: C.text } };
    if (sub) for (let i = 1; i <= 6; i++) ws.getRow(r).getCell(i).fill = fill(C.band);
    r++;
  };
  const note = (text) => {
    ws.getCell(`A${r}`).value = text;
    ws.getCell(`A${r}`).font = { italic: true, size: 9, color: { argb: C.faint } };
    r++;
  };
  // label | value (named) | name | section | eligibility
  const named = (label, value, name, fmt = MONEY, law = "", eligibility = "") => {
    ws.getCell(`A${r}`).value = label;
    const cell = ws.getCell(`B${r}`);
    cell.value = value;
    cell.numFmt = fmt;
    cell.font = { color: { argb: C.input }, bold: true };
    cell.border = { bottom: thin };
    if (name) {
      ws.getCell(`C${r}`).value = name;
      ws.getCell(`C${r}`).font = { size: 8, color: { argb: C.faint } };
      wb.definedNames.add(`${RL}!$B$${r}`, name);
    }
    ws.getCell(`D${r}`).value = law;
    ws.getCell(`D${r}`).font = { size: 9 };
    ws.getCell(`F${r}`).value = eligibility;
    ws.getCell(`F${r}`).font = { size: 9, color: { argb: C.faint } };
    r++;
  };
  const headRow = (labels) => {
    labels.forEach((label, i) => {
      const cell = ws.getRow(r).getCell(i + 1);
      cell.value = label;
      cell.font = { bold: true, color: { argb: C.headText }, size: 9.5 };
      cell.fill = fill(C.head);
    });
    r++;
  };
  // Slabs: From (formula: the row above's Up to) | Up to | Rate | Step (rate - rate above).
  const slabTable = (label, slabs, prefix) => {
    ws.getCell(`A${r}`).value = label;
    ws.getCell(`A${r}`).font = { bold: true };
    r++;
    headRow(["", "Income from", "Up to", "Rate", "Step (rate − rate above)"]);
    const top = r;
    slabs.forEach((s, i) => {
      ws.getCell(`B${r}`).value = i === 0 ? 0 : { formula: `C${r - 1}`, result: slabs[i - 1].upTo };
      ws.getCell(`C${r}`).value = s.upTo === null ? "and above" : s.upTo;
      ws.getCell(`D${r}`).value = s.rate / 100;
      ws.getCell(`E${r}`).value = i === 0 ? { formula: `D${r}`, result: s.rate / 100 } : { formula: `D${r}-D${r - 1}`, result: (s.rate - slabs[i - 1].rate) / 100 };
      ws.getCell(`B${r}`).numFmt = MONEY;
      ws.getCell(`C${r}`).numFmt = MONEY;
      ws.getCell(`D${r}`).numFmt = PCT;
      ws.getCell(`E${r}`).numFmt = PCT;
      for (const col of ["C", "D"]) ws.getCell(`${col}${r}`).font = { color: { argb: C.input } };
      r++;
    });
    wb.definedNames.add(`${RL}!$B$${top}:$B$${r - 1}`, `${prefix}_Lower`);
    wb.definedNames.add(`${RL}!$E$${top}:$E$${r - 1}`, `${prefix}_Step`);
    r++;
  };
  const surchargeTable = (tiers, prefix) => {
    ws.getCell(`A${r}`).value = "Surcharge (marginal relief applied on the Tax Calculation sheet)";
    ws.getCell(`A${r}`).font = { bold: true };
    r++;
    headRow(["", "Taxable income above", "Rate"]);
    const top = r;
    tiers.forEach((t) => {
      ws.getCell(`B${r}`).value = t.above;
      ws.getCell(`B${r}`).numFmt = MONEY;
      ws.getCell(`C${r}`).value = t.rate / 100;
      ws.getCell(`C${r}`).numFmt = PCT;
      ws.getCell(`B${r}`).font = { color: { argb: C.input } };
      ws.getCell(`C${r}`).font = { color: { argb: C.input } };
      r++;
    });
    wb.definedNames.add(`${RL}!$B$${top}:$B$${r - 1}`, `${prefix}_SurAbove`);
    wb.definedNames.add(`${RL}!$C$${top}:$C$${r - 1}`, `${prefix}_SurRate`);
    r++;
  };

  const N = rules.newRegime;
  const O = rules.oldRegime;
  const Lm = rules.limits;

  title(`Rates & Limits — FY ${fy} (tax year ${fy})`);
  note("Income-tax Act 2025 in force from 1 April 2026; Budget 2026 kept the FY 2025-26 slabs, rebate and limits. Section numbers shown as 1961 Act / 2025 Act (published concordance) — confirm with your CA.");
  note("Blue cells can be changed; every sheet follows. Same values as HRMS > Income Tax > Tax Rules when this file was made.");
  r++;
  title("General", true);
  named("Salary posted in BC365 up to", data.upto ? `${MONTHS[Number(data.upto.slice(5, 7)) - 1]} ${data.upto.slice(0, 4)}` : "None", "", "@");
  named("Months left in the year (TDS spread over)", data.monthsLeft, "MonthsLeft", "0", "s.392(1) / 192(1)", "TDS each month = tax still due ÷ months left (average rate on estimated income).");
  named("Proof cut-off month", MONTHS[rules.proofCutoffMonth - 1], "", "@", "", "From this month only verified proofs count.");
  named("Proof cut-off passed for this run?", data.afterCutoff, "ProofCutoffPassed", "General", "", `TRUE: declared-only amounts are not counted. TDS month: ${data.tdsMonth ? monthText(data.tdsMonth) : "none"}.`);
  named("Health & education cess", rules.cessPercent / 100, "Cess", PCT, "", "On tax after rebate plus surcharge.");
  named("No-PAN minimum TDS rate", rules.noPanRate / 100, "NoPanRate", PCT, "206AA", "No valid PAN: TDS at least this % of taxable income (higher of this and the average rate).");
  named("Metro cities (HRA 50%)", rules.metroCities.join(", "), "", "@", "10(13A)", "Other cities: 40%.");
  r++;
  title("New regime (default) — 115BAC / s.202", true);
  named("Standard deduction", N.standardDeduction, "New_Std", MONEY, "16(ia) / s.19");
  named("Rebate: taxable income up to", N.rebateIncomeLimit, "New_RebLimit", MONEY, "87A / s.156", "Marginal relief just above the limit: tax payable not more than the income above it.");
  named("Rebate: at most", N.rebateMax, "New_RebMax", MONEY, "87A / s.156");
  named("Employer NPS, % of basic", N.employerNpsPercent / 100, "New_NpsPct", PCT, "80CCD(2) / s.124", "The only Chapter VI-A deduction in the new regime. HRA, 80C, 80D, home loan interest, PT: not allowed.");
  slabTable("New regime slabs (all ages)", N.slabs, "New");
  surchargeTable(N.surcharge, "New");
  title("Old regime — opted for by the employee", true);
  named("Standard deduction", O.standardDeduction, "Old_Std", MONEY, "16(ia) / s.19");
  named("Rebate: taxable income up to", O.rebateIncomeLimit, "Old_RebLimit", MONEY, "87A / s.156");
  named("Rebate: at most", O.rebateMax, "Old_RebMax", MONEY, "87A / s.156");
  named("Professional tax, at most", O.professionalTaxMax, "PT_Max", MONEY, "16(iii)");
  named("Employer NPS, % of basic", O.employerNpsPercent / 100, "Old_NpsPct", PCT, "80CCD(2) / s.124");
  named("HRA: metro, % of basic", O.hraMetroPercent / 100, "HRA_Metro", PCT, "10(13A) / s.11", "HRA exempt = least of HRA received; rent − 10% of basic; 50% (metro) / 40% of basic.");
  named("HRA: other cities, % of basic", O.hraNonMetroPercent / 100, "HRA_NonMetro", PCT, "10(13A) / s.11");
  named("HRA: rent counted above this % of basic", O.hraRentOverPercent / 100, "HRA_RentOver", PCT, "10(13A) / s.11");
  slabTable("Old regime slabs — below 60", O.slabs.normal, "Old_N");
  slabTable("Old regime slabs — senior citizen (60 to 79)", O.slabs.senior, "Old_S");
  slabTable("Old regime slabs — super senior (80 and above)", O.slabs.superSenior, "Old_SS");
  surchargeTable(O.surcharge, "Old");
  title("Deduction limits (old regime unless marked)", true);
  named("80C + 80CCC + 80CCD(1) together (employee PF included)", Lm.sec80C, "L_80C", MONEY, "80C / s.123", "PPF, LIC, ELSS, tuition fees, home loan principal, NSC, SSY, 5-year FD, employee PF.");
  named("80CCD(1B) own NPS, extra", Lm.sec80CCD1B, "L_80CCD1B", MONEY, "80CCD(1B) / s.124");
  named("80D self / family", Lm.sec80DSelf, "L_80D_Self", MONEY, "80D / s.126", "Includes preventive health check-up up to ₹5,000.");
  named("80D self / family, employee 60+", Lm.sec80DSelfSenior, "L_80D_SelfSr", MONEY, "80D / s.126");
  named("80D parents", Lm.sec80DParents, "L_80D_Par", MONEY, "80D / s.126");
  named("80D parents 60+", Lm.sec80DParentsSenior, "L_80D_ParSr", MONEY, "80D / s.126");
  named("80DD disabled dependant", Lm.sec80DD, "L_80DD", MONEY, "80DD / s.127", "₹75,000; ₹1,25,000 severe disability (certificate needed).");
  named("80DDB specified disease", Lm.sec80DDB, "L_80DDB", MONEY, "80DDB / s.128");
  named("80DDB, patient 60+", Lm.sec80DDBSenior, "L_80DDB_Sr", MONEY, "80DDB / s.128");
  named("80EEA affordable housing interest", Lm.sec80EEA, "L_80EEA", MONEY, "80EEA / s.131", "Loans sanctioned up to 31-03-2022.");
  named("80GG rent with no HRA, a year", Lm.sec80GG, "L_80GG", MONEY, "80GG / s.134", "Only when no HRA is received.");
  named("80TTA savings interest", Lm.sec80TTA, "L_80TTA", MONEY, "80TTA / s.153");
  named("80TTB deposit interest, 60+", Lm.sec80TTB, "L_80TTB", MONEY, "80TTB / s.153");
  named("80U self with disability", Lm.sec80U, "L_80U", MONEY, "80U / s.154");
  named("Home loan interest, self-occupied (and loss set-off cap)", Lm.homeLoanInterest, "L_HomeLoan", MONEY, "24(b) / s.22");
  named("Rent a year above which landlord PAN is needed", Lm.landlordPanRent, "L_LandlordPan", MONEY, "10(13A)");
  r++;
  title("Section codes for the Investment & Declaration sheet", true);
  headRow(["Section code", "1961 Act", "2025 Act", "Description", "Allowed in", "Limit / eligibility"]);
  const top = r;
  for (const s of sections) {
    [s.key, s.old, s.new, s.label, s.regime === "both" ? "Both regimes" : "Old regime", s.note].forEach((v, i) => {
      const cell = ws.getRow(r).getCell(i + 1);
      cell.value = v;
      cell.font = { size: 9 };
      cell.alignment = { wrapText: i >= 3, vertical: "top" };
    });
    r++;
  }
  wb.definedNames.add(`${RL}!$A$${top}:$E$${r - 1}`, "SectionTable");
  r++;
  note(`Ages are worked on 31-03-${endYear}. Taxable income and tax are rounded to the nearest ₹10. Employer NPS is added to gross salary and then deducted up to the % of basic.`);
}
