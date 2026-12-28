import { XLSX, loadXlsx } from "./xlsx";
import { isoFromDisplay } from "./attendanceMarks";

// Attendance Register > Month, "Upload month sheet": the day-by-day sheet from
// "Download month sheet" (utils/exportMonthMatrix.js), filled in or corrected
// in Excel and read back. One row per employee (Employee Code = COSEC ID), one
// column per day with a code:
//   PR / P present, P/2 / HD half day, OT overtime, AB / A absent, or a leave
//   code in use (PL, SL ...). WO, PH and an empty cell change nothing.
// Only cells that differ from what the register already shows become marks,
// so a sheet uploaded unchanged saves nothing.

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const pad = (n) => String(n).padStart(2, "0");

// A day column's heading -> "DD-MM-YYYY", or "" when it is not a date:
// "01-NOV-2026" (as downloaded), "01-11-2026", "01/11/2026", "2026-11-01", or
// a real Excel date.
export function dayOfHeading(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Excel dates are read as UTC midnight, a few seconds off: round to the day.
    const d = new Date(value.getTime() + 12 * 60 * 60 * 1000);
    return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
  }
  const text = String(value ?? "").trim().toUpperCase();
  let m = /^(\d{1,2})[-/ ]([A-Z]{3})[A-Z]*[-/ ](\d{4})$/.exec(text);
  if (m && MONTHS.includes(m[2])) return `${pad(m[1])}-${pad(MONTHS.indexOf(m[2]) + 1)}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (m) return `${pad(m[1])}-${pad(m[2])}-${m[3]}`;
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return `${pad(m[3])}-${pad(m[2])}-${m[1]}`;
  return "";
}

// The sheet's cells: { cells: [{ id, name, display: "DD-MM-YYYY", code }], days }.
// Throws an Error with a plain message when the file is not a month sheet.
export async function readMonthSheet(file) {
  await loadXlsx();
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const grid = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }) : [];
  // The heading row: the first one with day columns.
  const headAt = grid.findIndex((row) => row.filter((cell) => dayOfHeading(cell)).length >= 1);
  if (headAt < 0) throw new Error("This is not a month sheet: no day columns (01-NOV-2026 ...) found. Use the file from Download month sheet.");
  const head = grid[headAt];
  const label = (cell) => String(cell ?? "").trim().toLowerCase();
  let idAt = head.findIndex((cell) => ["employee code", "employee id", "emp code", "id"].includes(label(cell)));
  if (idAt < 0) idAt = 0;
  const nameAt = head.findIndex((cell) => ["employee name", "name"].includes(label(cell)));
  const dayColumns = head.map((cell, at) => ({ at, display: dayOfHeading(cell) })).filter((c) => c.display);

  const cells = [];
  for (const row of grid.slice(headAt + 1)) {
    const id = String(row[idAt] ?? "").trim();
    if (!id) continue;
    for (const { at, display } of dayColumns) {
      const code = String(row[at] ?? "").trim().toUpperCase();
      if (code) cells.push({ id, name: nameAt >= 0 ? String(row[nameAt] ?? "").trim() : "", display, code });
    }
  }
  return { cells, days: dayColumns.map((c) => c.display) };
}

// A sheet code -> the register's mark; null = leave the day as it is;
// undefined = not a code.
function markOfCode(code, leaveCodes) {
  if (code === "PR" || code === "P") return "P";
  if (code === "P/2" || code === "HD" || code === "H/D") return "H/D";
  if (code === "OT") return "OT";
  if (code === "AB" || code === "A") return "A";
  if (code === "WO" || code === "PH" || code === "HO") return null;
  if (leaveCodes.includes(code)) return code;
  return undefined;
}

// What the upload would change.
//   cells: readMonthSheet()'s
//   rows: the register's month rows [{ doc, kind }] (every employee the user sees)
//   marks: "ID|DD-MM-YYYY" -> { mark } saved by hand
//   leaveCodes: leave types in use with a register mark (PL, SL ...)
//   month: "YYYY-MM" shown on the page
// -> { changes: [{ employeeId, date: "YYYY-MM-DD", mark, from }], same,
//      problems: [text], otherMonth }
export function planMonthUpload(cells, { rows, marks, leaveCodes, month }) {
  const byKey = new Map(rows.map((row) => [`${row.doc.ID}|${row.doc.Date}`, row]));
  const ids = new Set(rows.map((row) => String(row.doc.ID)));
  const changes = [];
  const problems = [];
  const unknownIds = new Set();
  let same = 0;
  let otherMonth = 0;
  let notInRegister = 0;
  for (const { id, name, display, code } of cells) {
    const iso = isoFromDisplay(display);
    if (iso.slice(0, 7) !== month) {
      otherMonth += 1;
      continue;
    }
    const mark = markOfCode(code, leaveCodes);
    if (mark === null) continue;
    if (mark === undefined) {
      problems.push(`${id}${name ? ` ${name}` : ""}, ${display}: "${code}" is not a code (use PR, P/2, OT, AB${leaveCodes.length ? `, ${leaveCodes.join(", ")}` : ""})`);
      continue;
    }
    if (!ids.has(id)) {
      unknownIds.add(`${id}${name ? ` ${name}` : ""}`);
      continue;
    }
    const row = byKey.get(`${id}|${display}`);
    if (!row) {
      // A day still to come, or after the employee left.
      notInRegister += 1;
      continue;
    }
    const saved = marks[`${id}|${display}`];
    const shown = saved?.mark ?? (row.kind === "Absent" ? "A" : "");
    const now = shown || (row.kind === "Present" ? "P" : row.kind === "Leave" ? row.doc.leave?.type || "" : "");
    if (now === mark) {
      same += 1;
      continue;
    }
    changes.push({ employeeId: id, date: iso, mark, from: now || row.kind });
  }
  if (unknownIds.size) {
    const list = [...unknownIds];
    problems.unshift(`${list.length} employee${list.length > 1 ? "s" : ""} not in this month's register: ${list.slice(0, 8).join(", ")}${list.length > 8 ? " ..." : ""}`);
  }
  if (notInRegister) problems.push(`${notInRegister} cell${notInRegister > 1 ? "s" : ""} left out: a day still to come, or after the employee left`);
  return { changes, same, problems, otherMonth };
}

// "A → P 12 · P → OT 5": how many of each change, most first.
export function changeSummary(changes) {
  const counts = new Map();
  for (const c of changes) {
    const key = `${c.from} → ${c.mark}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => `${key}: ${n}`)
    .join(" · ");
}
