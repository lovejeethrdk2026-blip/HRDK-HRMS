import { XLSX, loadXlsx } from "./xlsx";
import { dayOfHeading } from "./importMonthMatrix";
import { isoFromDisplay, monthLabel } from "./attendanceMarks";

// Attendance Register > Month, "Upload incentives": reads only the employee
// code and the Incentive column of an Excel (the sheet from Download month
// sheet, or any sheet with those two columns). Attendance codes in it are not
// read. An empty cell changes nothing; 0 removes the incentive.

export const MAX_INCENTIVE = 1000000; // the server's limit too

const label = (cell) => String(cell ?? "").trim().toLowerCase();
const ID_HEADINGS = ["employee code", "employee id", "emp code", "emp id", "cosec id", "id"];
// "Incentive", "INCENTIVES", "Incentive amount" and common misspellings (insative, insentive).
const isIncentive = (cell) => /^in[a-z]{1,5}tive?s?\b/.test(label(cell));

// 2000, "2,000", "₹ 2000" -> 2000; anything else that is not an amount -> NaN.
function amountOf(cell) {
  if (typeof cell === "number") return cell;
  const text = String(cell).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "").replace(/\/-$/, "");
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
}

// -> { rows: [{ id, name, value }], months: ["YYYY-MM"] of the day columns, if any }
// Throws an Error with a plain message when the columns are not there.
export async function readIncentiveSheet(file) {
  await loadXlsx();
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const grid = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }) : [];
  const headAt = grid.findIndex((row) => row.some(isIncentive) && row.some((cell) => ID_HEADINGS.includes(label(cell))));
  if (headAt < 0) throw new Error("no Employee Code and Incentive columns found in the first sheet. Use the file from Download month sheet and fill its INCENTIVE column.");
  const head = grid[headAt];
  if (head.filter(isIncentive).length > 1) throw new Error("the sheet has more than one Incentive column. Keep only one.");
  const amountAt = head.findIndex(isIncentive);
  const idAt = head.findIndex((cell) => ID_HEADINGS.includes(label(cell)));
  const nameAt = head.findIndex((cell) => ["employee name", "name"].includes(label(cell)));
  const months = [...new Set(head.map((cell) => dayOfHeading(cell)).filter(Boolean).map((day) => isoFromDisplay(day).slice(0, 7)))];
  const rows = grid
    .slice(headAt + 1)
    .map((row) => ({ id: String(row[idAt] ?? "").trim(), name: nameAt >= 0 ? String(row[nameAt] ?? "").trim() : "", value: row[amountAt] }))
    .filter((row) => row.id && String(row.value ?? "").trim() !== "");
  return { rows, months };
}

// What the upload would change.
//   sheet: readIncentiveSheet()'s; ids: Set of the employees in the month's register
//   saved: Map(id -> amount) already saved; month: "YYYY-MM" shown on the page
// -> { changes: [{ employeeId, name, amount, from }], same, problems: [text] }
export function planIncentives({ rows, months }, { ids, saved, month }) {
  if (months.length && (months.length > 1 || months[0] !== month)) {
    throw new Error(`this sheet is for ${months.map(monthLabel).join(", ")}, not ${monthLabel(month)}. Pick the sheet's month first.`);
  }
  const times = new Map();
  for (const { id } of rows) times.set(id, (times.get(id) || 0) + 1);
  const changes = [];
  const problems = [];
  let same = 0;
  for (const { id, name, value } of rows) {
    const who = `${id}${name ? ` ${name}` : ""}`;
    const amount = amountOf(value);
    if (times.get(id) > 1) problems.push(`${who}: in the sheet ${times.get(id)} times, so not saved`);
    else if (!ids.has(id)) problems.push(`${who}: not in this month's register`);
    else if (!Number.isInteger(amount) || amount < 0 || amount > MAX_INCENTIVE) problems.push(`${who}: "${value}" is not a whole rupee amount from 0 to ${MAX_INCENTIVE.toLocaleString("en-IN")}`);
    else if (amount === (saved.get(id) || 0)) same += 1;
    else changes.push({ employeeId: id, name, amount, from: saved.get(id) || 0 });
  }
  return { changes, same, problems };
}
