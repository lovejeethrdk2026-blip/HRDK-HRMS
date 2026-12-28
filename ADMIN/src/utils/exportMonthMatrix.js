import { XLSX, loadXlsx } from "./xlsx";
import { daysInMonthOf, displayFromIso, monthLabel, monthSummary } from "./attendanceMarks";

// Attendance Register > Month, "Download month sheet": the day-by-day grid in
// the layout HR fills by hand (NOVEMBER ATTENDANCE SAMPLE). One row per
// employee, then one column per day with a code, then the month totals.
//   Codes: PR present, P/2 half day, WO weekly off, PH holiday, AB absent, and
//   the leave code for a leave day (PL, CL, ML, ...). A day worked on a weekly
//   off or holiday shows PR (the extra shows under OT). A day marked OT
//   (overtime, double pay) shows OT: counted in PR, its extra day under OT.
//   OT days typed in the OT column and uploaded are in OT and TTL too.
//   Totals: HD half days, PR present+holiday, WO weekly off, one column per
//   leave code in use, AB absent, OT extra days from off-day work and OT days, TTL paid
//   days (matches the Month summary's Paid days).
//   INCENTIVE (only for users who see salary): the saved amounts, to fill and
//   send back with Upload incentives (utils/importIncentives.js).

const MONTH_ABBR = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const pad = (n) => String(n).padStart(2, "0");
const num = (n) => Math.round((n || 0) * 100) / 100;
// "DD-MM-YYYY" -> "DD/MM/YYYY" (how the sample shows Date of joining).
const slashDate = (d) => (/^\d{2}-\d{2}-\d{4}$/.test(d || "") ? d.replace(/-/g, "/") : d || "");
// Leave columns in the order HR expects, then any other code alphabetically.
const LEAVE_ORDER = ["PL", "CL", "ML", "LWP"];
const orderLeaves = (codes) =>
  [...codes].sort((a, b) => {
    const ia = LEAVE_ORDER.indexOf(a);
    const ib = LEAVE_ORDER.indexOf(b);
    if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    return a.localeCompare(b);
  });

// The code shown in a day cell. mark = the saved/automatic mark ("" when none).
function cellCode(mark, kind, doc) {
  if (mark === "OT") return "OT";
  const worked = mark ? mark === "P" || mark === "H/D" : kind === "Present";
  if (worked) return mark === "H/D" ? "P/2" : "PR";
  if (mark === "A") return "AB";
  if (mark) return mark; // a leave code picked by hand (PL, CL, ML, LWP, ...)
  if (kind === "Leave") return doc.leave?.type || "PL";
  if (kind === "Holiday") return "PH";
  if (kind === "Weekly off") return "WO";
  return "AB";
}

//   rows: the register's filtered day rows [{ doc, kind, employeeStatus }]
//   markOf(key, kind): the day's mark (saved, else automatic)
//   incentives: Map(COSEC ID -> amount), or null for no INCENTIVE column
//   profiles: Map(COSEC ID or employee code -> profile) for manager and DOJ
export async function exportMonthMatrix(rows, { markOf, markPay, payOfLeave, profiles = new Map(), incentives = null, otAdded, month, closed = null }) {
  await loadXlsx();
  const { lines, codes } = monthSummary(rows, { markOf, markPay, payOfLeave, leaveCodes: [], otAdded });
  if (!lines.length) return;
  const leaveCodes = orderLeaves(codes);

  // Day columns 01..last of the month, as "01-NOV-2026".
  const [y, m] = month.split("-").map(Number);
  const dayCount = daysInMonthOf(`01-${pad(m)}-${y}`);
  const days = [];
  for (let d = 1; d <= dayCount; d++) days.push({ display: `${pad(d)}-${pad(m)}-${y}`, head: `${pad(d)}-${MONTH_ABBR[m - 1]}-${y}` });

  // Each employee's code per day (COSEC ID -> { "DD-MM-YYYY": code }).
  const grid = new Map();
  for (const { doc, kind } of rows) {
    const id = String(doc.ID);
    let dayMap = grid.get(id);
    if (!dayMap) grid.set(id, (dayMap = {}));
    dayMap[doc.Date] = cellCode(markOf(`${doc.ID}|${doc.Date}`, kind), kind, doc);
  }

  const header = [
    "Employee Code",
    "Employee Name",
    "DEPARTMENT",
    "SUB DEPARTMENT",
    "REPORTING MANAGER",
    "DATE OF JOINING",
    ...days.map((d) => d.head),
    ...(incentives ? ["INCENTIVE"] : []),
    "HD",
    "PR",
    "WO",
    ...leaveCodes,
    "AB",
    "OT",
    "TTL"
  ];

  // Group like the sample: department, then sub department, then ID.
  const ordered = [...lines].sort(
    (a, b) =>
      (a.department || "").localeCompare(b.department || "") ||
      (a.section || "").localeCompare(b.section || "") ||
      String(a.id).localeCompare(String(b.id), undefined, { numeric: true })
  );

  const body = ordered.map((line) => {
    const profile = profiles.get(String(line.id)) || {};
    const dayMap = grid.get(String(line.id)) || {};
    const present = (line.counts.P || 0) + (line.counts.OT || 0) + (line.counts.HO || 0) + line.offWorked;
    return [
      line.id,
      line.name,
      line.department,
      line.section,
      profile.reportingManager || "",
      slashDate(profile.joiningDate),
      ...days.map((d) => dayMap[d.display] || ""),
      ...(incentives ? [incentives.get(String(line.id)) || ""] : []),
      num(line.counts["H/D"]),
      num(present),
      num(line.counts.WO),
      ...leaveCodes.map((code) => num(line.counts[code])),
      num(line.counts.A),
      num(line.extra),
      num(line.paid)
    ];
  });

  const sheet = XLSX.utils.aoa_to_sheet([header, ...body]);
  sheet["!cols"] = header.map((_, i) => ({ wch: i === 1 ? 24 : i >= 2 && i <= 5 ? 18 : i < 6 ? 13 : 9 }));

  const workbook = XLSX.utils.book_new();
  const note = `${monthLabel(month)}${closed?.closed ? ` (closed by ${closed.closedBy || "HR"})` : " (month open)"}`;
  XLSX.utils.book_append_sheet(workbook, sheet, note.slice(0, 31));
  XLSX.writeFile(workbook, `Attendance_${month}.xlsx`);
}
