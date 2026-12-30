import { XLSX, loadXlsx } from "./xlsx";
import { monthLabel } from "./attendanceMarks";

// Add-on / Less-on > Upload amounts: the Excel template HR fills, and reading
// it back. One row = one component for one employee, for one month or many.
// A row with no amount is skipped, so the template can carry every employee.
// The server (server/payComponents) checks everything again when saving.

export const MAX_AMOUNT = 1000000; // the server's limit too
const FOREVER = "9999-12"; // sorts after every month, as on the server

const label = (cell) => String(cell ?? "").trim().toLowerCase();
const text = (cell) => String(cell ?? "").trim().replace(/\s+/g, " ");

const ID_HEADINGS = ["employee code", "employee id", "emp code", "emp id", "cosec id", "id"];
const NAME_HEADINGS = ["employee name", "name"];
const CODE_HEADINGS = ["component code", "component", "add-on / less-on", "code"];
const AMOUNT_HEADINGS = ["amount a month", "amount a month (₹)", "amount (₹)", "amount", "rupees"];
const FROM_HEADINGS = ["from month", "from", "start month", "first month", "month"];
const TO_HEADINGS = ["to month", "to", "last month", "end month", "up to", "upto"];
const NOTE_HEADINGS = ["note", "remark", "remarks", "reason"];

// "Every month" in the To column: it counts until HR stops it.
const FOREVER_WORDS = /^(always|forever|every ?month|till ?stopped|until ?stopped|open|continue|continues|ongoing)$/i;

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const pad = (n) => String(n).padStart(2, "0");

// A heading cell -> its column, the ones already taken left alone.
function columnOf(head, names, taken) {
  const at = head.findIndex((cell, index) => !taken.has(index) && names.includes(label(cell)));
  if (at >= 0) taken.add(at);
  return at;
}

// 2000, "2,000", "₹ 2000" -> 2000; anything else that is not an amount -> NaN.
function amountOf(cell) {
  if (typeof cell === "number") return cell;
  const value = String(cell).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "").replace(/\/-$/, "");
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
}

// A month cell -> "YYYY-MM"; "" when empty; null when it is not a month.
// Takes "2026-12", "12/2026", "Dec 2026", "December 2026" and a real date cell.
export function monthOf(cell) {
  if (cell instanceof Date && !Number.isNaN(cell.getTime())) return `${cell.getFullYear()}-${pad(cell.getMonth() + 1)}`;
  const value = text(cell);
  if (!value) return "";
  let match = value.match(/^(\d{4})[-/. ](\d{1,2})$/);
  if (match) return MONTH.test(`${match[1]}-${pad(match[2])}`) ? `${match[1]}-${pad(match[2])}` : null;
  match = value.match(/^(\d{1,2})[-/. ](\d{4})$/);
  if (match) return MONTH.test(`${match[2]}-${pad(match[1])}`) ? `${match[2]}-${pad(match[1])}` : null;
  match = value.match(/^([a-z]{3,})[-/. ](\d{4})$/i);
  if (match) {
    const at = MONTH_NAMES.indexOf(match[1].slice(0, 3).toLowerCase());
    return at < 0 ? null : `${match[2]}-${pad(at + 1)}`;
  }
  return null;
}

// Downloads the template: every employee given, the columns to fill, and the
// component list on a second sheet.
export async function downloadPayComponentTemplate({ components, employees, month }) {
  await loadXlsx();
  const header = ["Employee Code", "Employee Name", "Component Code", "Amount a month", "From Month", "To Month", "Note"];
  const rows = employees.map((e) => [e.id, e.name, "", "", month, month, ""]);
  const sheet = XLSX.utils.aoa_to_sheet([
    [`Fill Component Code and Amount a month for the employees who get one. Rows with no amount are not read.`],
    [`To Month: the same month for one month only, a later month to stop then, or the word "Always" for every month until HR stops it.`],
    [],
    header,
    ...rows
  ]);
  sheet["!cols"] = [14, 24, 20, 16, 12, 12, 30].map((wch) => ({ wch }));

  const list = XLSX.utils.aoa_to_sheet([
    ["Component Code", "Name", "Type"],
    ...components.map((c) => [c.code, c.name, c.type === "lesson" ? "Less-on (deducted)" : "Add-on (added)"])
  ]);
  list["!cols"] = [20, 28, 20].map((wch) => ({ wch }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Amounts");
  XLSX.utils.book_append_sheet(workbook, list, "Components");
  XLSX.writeFile(workbook, `add-on-less-on-${month}.xlsx`);
  return rows.length;
}

// Reads the filled template (or any sheet with those columns).
// -> [{ at, id, name, code, amount, from, to, note }] with the cells as typed,
// `at` the row number in Excel. Throws an Error with a plain message when the
// columns are not there.
export async function readPayComponentSheet(file) {
  await loadXlsx();
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const grid = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }) : [];
  const has = (row, names) => row.some((cell) => names.includes(label(cell)));
  const headAt = grid.findIndex((row) => has(row, ID_HEADINGS) && has(row, CODE_HEADINGS) && has(row, AMOUNT_HEADINGS));
  if (headAt < 0) {
    throw new Error("no Employee Code, Component Code and Amount columns found in the first sheet. Use the file from Download template.");
  }
  const head = grid[headAt];
  const taken = new Set();
  const idAt = columnOf(head, ID_HEADINGS, taken);
  const nameAt = columnOf(head, NAME_HEADINGS, taken);
  const codeAt = columnOf(head, CODE_HEADINGS, taken);
  const amountAt = columnOf(head, AMOUNT_HEADINGS, taken);
  const fromAt = columnOf(head, FROM_HEADINGS, taken);
  const toAt = columnOf(head, TO_HEADINGS, taken);
  const noteAt = columnOf(head, NOTE_HEADINGS, taken);
  const cell = (row, at) => (at >= 0 ? row[at] : "");

  return grid
    .slice(headAt + 1)
    .map((row, index) => ({
      at: headAt + index + 2, // the row number Excel shows
      id: text(cell(row, idAt)),
      name: text(cell(row, nameAt)),
      code: text(cell(row, codeAt)),
      amount: cell(row, amountAt),
      from: cell(row, fromAt),
      to: cell(row, toAt),
      note: text(cell(row, noteAt)).slice(0, 200)
    }))
    .filter((row) => row.id && (text(row.amount) !== "" || row.code));
}

// What the upload would save.
//   rows: readPayComponentSheet()'s
//   components: the component list; people: Map(COSEC ID -> employee)
//   amounts: the amounts already saved; month: the month to use when From is empty
// -> { items: [{ at, employeeId, name, code, componentName, type, amount, from, to, note }],
//      problems: [text] }
export function planPayComponents(rows, { components, people, amounts, month }) {
  const byCode = new Map();
  for (const c of components) {
    byCode.set(c.code.toUpperCase(), c);
    byCode.set(text(c.name).toUpperCase(), c);
  }
  // Two rows may give the same component for months that do not meet; months
  // that do meet would count twice, so only the first is kept.
  const overlaps = (list, id, code, from, to) =>
    list.find((a) => a.employeeId === id && a.code === code && a.from <= (to || FOREVER) && (!a.to || a.to >= from));

  const items = [];
  const problems = [];
  for (const row of rows) {
    const person = people.get(row.id);
    const who = `Row ${row.at}, ${row.id}${row.name ? ` ${row.name}` : person ? ` ${person.name}` : ""}`;
    const component = byCode.get(row.code.toUpperCase());
    const amount = amountOf(row.amount);
    const from = monthOf(row.from) || (text(row.from) ? null : month);
    const forever = FOREVER_WORDS.test(text(row.to));
    const to = forever ? "" : monthOf(row.to);

    if (!person) problems.push(`${who}: not found in COSEC`);
    else if (!row.code) problems.push(`${who}: no component code`);
    else if (!component) problems.push(`${who}: "${row.code}" is not a component. The codes are on the Components sheet.`);
    else if (!component.active) problems.push(`${who}: ${component.name} is switched off`);
    else if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
      problems.push(`${who}: "${text(row.amount)}" is not a whole rupee amount from 1 to ${MAX_AMOUNT.toLocaleString("en-IN")}`);
    } else if (!from) problems.push(`${who}: "${text(row.from)}" is not a month. Write it as 2026-12.`);
    else if (to === null) problems.push(`${who}: "${text(row.to)}" is not a month. Write it as 2026-12, or Always for every month.`);
    else if (to && to < from) problems.push(`${who}: the last month ${monthLabel(to)} is before ${monthLabel(from)}`);
    else {
      // Blank To = that one month; the server reads "" as every month.
      const last = forever ? "" : to || from;
      const old = overlaps(amounts || [], row.id, component.code, from, last);
      const twice = overlaps(items, row.id, component.code, from, last);
      if (old) {
        const when = old.to === old.from ? `for ${monthLabel(old.from)}` : `from ${monthLabel(old.from)}${old.to ? ` to ${monthLabel(old.to)}` : ""}`;
        problems.push(`${who}: already has ${component.name} of ${old.amount} ${when}. Stop or delete that first.`);
      } else if (twice) {
        problems.push(`${who}: ${component.name} is in the sheet twice for the same months, so this row is left out`);
      } else {
        items.push({
          at: row.at,
          employeeId: row.id,
          name: person.name || row.name,
          code: component.code,
          componentName: component.name,
          type: component.type,
          amount,
          from,
          to: last,
          note: row.note
        });
      }
    }
  }
  return { items, problems };
}
