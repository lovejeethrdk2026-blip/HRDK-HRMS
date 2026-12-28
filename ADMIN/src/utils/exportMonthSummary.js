import { XLSX, loadXlsx } from "./xlsx";
import { monthLabel } from "./attendanceMarks";

// Attendance Register > Month summary as an .xlsx file: one row per employee
// with the day counts per mark, paid days and (when shown) the Day Salary
// total. Numbers stay numbers (½ = 0.5) so the sheet can be added up.
//   summary: monthSummary()'s { lines, codes }
//   incentives: Map(id -> { amount }) (Incentive column), or null
//   adjust: adjustmentsOf() (Add-on and Less-on columns), or null
//   cuts: loanCuts() (Loan EMI and Net salary columns), or null
export async function exportMonthSummary(summary, month, { withSalary = false, closed = null, cuts = null, incentives = null, adjust = null } = {}) {
  await loadXlsx();
  const { lines, codes } = summary;
  if (!lines.length) return;

  const header = [
    "Employee ID",
    "Name",
    "Department",
    "Section",
    "Status",
    "Days",
    "P",
    "H/D",
    "OT",
    "A",
    ...codes,
    "Weekly off",
    "Holiday",
    "Off day worked",
    "Extra days",
    "Paid days",
    ...(withSalary ? ["In Hand / Month", "Day Salary total", ...(incentives ? ["Incentive"] : []), ...(adjust ? ["Add-on", "Less-on"] : []), ...(cuts ? ["Loan EMI", "Net salary"] : [])] : [])
  ];
  const num = (n) => Math.round((n || 0) * 100) / 100;
  const loanCells = (id) => {
    const cut = cuts.get(id);
    return [num(cut?.cut), !cut || cut.net === null ? "" : num(cut.net)];
  };
  const body = lines.map((line) => [
    line.id,
    line.name,
    line.department,
    line.section,
    line.status,
    line.days,
    num(line.counts.P),
    num(line.counts["H/D"]),
    num((line.counts.OT || 0) + line.otAdded),
    num(line.counts.A),
    ...codes.map((code) => num(line.counts[code])),
    num(line.counts.WO),
    num(line.counts.HO),
    line.offWorked,
    num(line.extra),
    num(line.paid),
    ...(withSalary ? [num(line.inHand), num(line.amount), ...(incentives ? [num(incentives.get(line.id)?.amount)] : []), ...(adjust ? [num(adjust.get(line.id)?.addTotal), num(cuts?.get(line.id)?.lessonCut ?? adjust.get(line.id)?.lessonTotal)] : []), ...(cuts ? loanCells(line.id) : [])] : [])
  ]);
  const title = `Attendance summary · ${monthLabel(month)}${closed?.closed ? ` · closed by ${closed.closedBy || "HR"}` : " · month open (marks can still change)"}`;
  const sheet = XLSX.utils.aoa_to_sheet([[title], [], header, ...body]);
  sheet["!cols"] = header.map((_, i) => ({ wch: i === 1 ? 26 : i === 2 || i === 3 ? 20 : 11 }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Summary");
  XLSX.writeFile(workbook, `Attendance_Summary_${month}.xlsx`);
}
