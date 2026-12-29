import { XLSX, loadXlsx } from "./xlsx";
import { monthLabel } from "./attendanceMarks";

// Monthly Salary page: one row per employee with what the month's net salary
// is made of. Same figures as Attendance Register > Month summary:
//   earnings    basic, HRA, special, bonus (for the normal paid days), OT /
//               extra days, incentive, Add-ons
//   deductions  PF, ESIC, PT (for the normal paid days only: none on extra
//               days, incentive or Add-ons), Less-ons, loan EMI
//   lines: monthSummary()'s; cuts: loanCuts(), or null when loans are not shown
//   (loan and net are then null); incentives: Map(id -> { amount });
//   adjust: utils/payAdjust.js adjustmentsOf() (Add-on / Less-on page)
//   profiles: Map(COSEC ID -> employee master record)
// known is false when the employee master has no salary for the employee.
export function salaryRows(lines, { cuts, incentives, profiles, adjust = new Map() }) {
  return lines.map((line) => {
    const p = { basic: 0, hra: 0, special: 0, bonus: 0, pf: 0, esic: 0, pt: 0, ...line.parts };
    const known = Boolean(line.inHand || line.amount);
    const incentive = incentives.get(line.id)?.amount || 0;
    const cut = cuts?.get(line.id);
    // Only when HR's own Pay Formulas put something else in the in hand.
    const rest = line.amount - line.extraAmount - (p.basic + p.hra + p.special + p.bonus - p.pf - p.esic - p.pt);
    const other = Math.abs(rest) < 0.5 ? 0 : rest;
    const gross = p.basic + p.hra + p.special + p.bonus + other + line.extraAmount + incentive + (adjust.get(line.id)?.addTotal || 0);
    const addons = adjust.get(line.id)?.addons || [];
    // Without loans the page shows no net, so what could be taken is not known: shown in full.
    const lessons = cut?.lessons || (adjust.get(line.id)?.lessons || []).map((l) => ({ ...l, cut: l.amount }));
    const lessonTotal = lessons.reduce((sum, l) => sum + l.cut, 0);
    const loan = cuts ? cut?.cut || 0 : null;
    return {
      id: line.id,
      code: profiles.get(line.id)?.employeeId || "",
      name: line.name,
      department: line.department,
      bank: profiles.get(line.id)?.bank || null,
      section: line.section,
      status: line.status,
      line,
      known,
      paid: line.paid,
      ...p,
      other,
      ot: line.extraAmount,
      incentive,
      addons,
      lessons,
      lessonShort: cut?.lessonShort || 0,
      ...Object.fromEntries([...addons.map((a) => [`pc_${a.code}`, a.amount]), ...lessons.map((l) => [`pc_${l.code}`, l.cut])]),
      gross,
      loan,
      loans: cut?.loans || [],
      deductions: p.pf + p.esic + p.pt + lessonTotal + (loan || 0),
      net: cuts && known ? cut.net : null
    };
  });
}

// Money columns of the table and the Excel; a column marked rare shows only
// when someone has an amount in it.
export const COLUMNS = [
  { key: "basic", label: "Basic" },
  { key: "hra", label: "HRA" },
  { key: "special", label: "Special", title: "Special allowance", rare: true },
  { key: "bonus", label: "Statutory bonus", title: "Paid with the monthly salary; a Bonus Add-on has its own column" },
  { key: "other", label: "Other", title: "Anything else HR's Pay Formulas put in the in hand", rare: true },
  { key: "ot", label: "OT", title: "Extra days: OT, and weekly off / holiday worked. No PF or ESIC cut." },
  { key: "incentive", label: "Incentive", title: "Typed in Attendance Register > Month summary. No PF or ESIC cut." },
  { key: "gross", label: "Gross", title: "Everything earned, before deductions", strong: true },
  { key: "pf", label: "PF" },
  { key: "esic", label: "ESIC" },
  { key: "pt", label: "PT", title: "Professional Tax", rare: true },
  { key: "loan", label: "Loan EMI", loans: true },
  { key: "net", label: "Net salary", title: "Gross less PF, ESIC, PT, Less-ons and Loan EMI", strong: true, loans: true }
];
// components: the Add-on / Less-on list; each one someone has gets its column,
// Add-ons before Gross and Less-ons before Loan EMI.
export const columnsFor = (rows, withLoans, components = []) => {
  const own = (type, title) => components.filter((c) => c.type === type).map((c) => ({ key: `pc_${c.code}`, label: c.name, title, rare: true }));
  const all = COLUMNS.flatMap((c) => {
    if (c.key === "gross") return [...own("addon", "Add-on. No PF or ESIC cut."), c];
    if (c.key === "loan") return [...own("lesson", "Less-on"), c];
    return [c];
  });
  return all.filter((c) => (!c.loans || withLoans) && (!c.rare || rows.some((r) => r[c.key])));
};

// saved: the rows are the saved salary, so each one's payment goes in too.
export async function exportMonthlySalary(rows, columns, month, closed, saved = false) {
  await loadXlsx();
  const num = (n) => Math.round((n || 0) * 100) / 100;
  const header = ["Emp ID", "COSEC ID", "Name", "Department", "Section", "Status", "Paid days", ...columns.map((c) => c.label), ...(saved ? ["Payment", "Paid on", "Bank reference", "Failed reason"] : [])];
  const body = rows.map((r) => [r.code, r.id, r.name, r.department, r.section, r.status, num(r.paid), ...columns.map((c) => (r.known || r[c.key] ? num(r[c.key]) : "")), ...(saved ? [payStateOf(r), r.payment.date.split("-").reverse().join("-"), r.payment.ref, r.payment.reason] : [])]);
  const total = ["Total", "", "", "", "", "", "", ...columns.map((c) => num(rows.reduce((sum, r) => sum + (r[c.key] || 0), 0)))];
  const title = `Monthly salary · ${monthLabel(month)}${saved ? " · saved" : closed ? " · not saved yet" : " · month open (can still change)"}`;
  const sheet = XLSX.utils.aoa_to_sheet([[title], [], header, ...body, total]);
  sheet["!cols"] = header.map((_, i) => ({ wch: i === 2 ? 26 : i === 3 || i === 4 ? 20 : 12 }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Salary");
  XLSX.writeFile(workbook, `Monthly_Salary_${month}.xlsx`);
}

// ---------- saved salary (server/salary) ----------

const paisa = (n) => Math.round((n || 0) * 100) / 100;

// The page's rows as POST /api/salary/:month takes them.
export const rowsToSave = (rows) =>
  rows.map((r) => ({
    employeeId: r.id,
    name: r.name,
    department: r.department,
    section: r.section,
    status: r.status,
    known: r.known,
    counts: Object.entries(r.line.counts).map(([code, n]) => ({ code, days: n })),
    paidDays: r.line.paid,
    extraDays: r.line.extra,
    otAdded: r.line.otAdded,
    offWorked: r.line.offWorked,
    ...Object.fromEntries(["inHand", "inHandBefore"].map((key) => [key, paisa(r.line[key])])),
    ...Object.fromEntries(
      ["basic", "hra", "special", "bonus", "other", "ot", "incentive", "gross", "pf", "esic", "pt", "lessonShort", "loan", "deductions"].map((key) => [key, paisa(r[key])])
    ),
    addons: r.addons,
    lessons: r.lessons,
    net: r.net === null ? null : paisa(r.net)
  }));

// Saved rows in the same shape as salaryRows(), with their payment.
export const savedRows = (rows) =>
  rows.map((r) => ({
    ...r,
    id: r.employeeId,
    paid: r.paidDays,
    line: {
      counts: Object.fromEntries(r.counts.map((c) => [c.code, c.days])),
      paid: r.paidDays,
      extra: r.extraDays,
      otAdded: r.otAdded,
      offWorked: r.offWorked,
      inHand: r.inHand,
      inHandBefore: r.inHandBefore
    },
    ...Object.fromEntries([...r.addons.map((a) => [`pc_${a.code}`, a.amount]), ...r.lessons.map((l) => [`pc_${l.code}`, l.cut])]),
    loans: []
  }));

// The Add-ons and Less-ons in saved rows, as columnsFor() takes them: names as
// they were when saved.
export function savedComponents(rows) {
  const list = new Map();
  for (const r of rows) {
    for (const a of r.addons) list.set(a.code, { code: a.code, name: a.name, type: "addon" });
    for (const l of r.lessons) list.set(l.code, { code: l.code, name: l.name, type: "lesson" });
  }
  return [...list.values()];
}

// "To pay", "Paid", "Failed", or "Nothing to pay".
export const payStateOf = (r) => (!(r.net >= 1) ? "Nothing to pay" : r.payment?.status || "To pay");
