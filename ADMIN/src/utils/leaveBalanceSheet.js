import { XLSX, loadXlsx } from "./xlsx";

// Leave Balances > Bulk upload: the Excel sheet HR fills with new days left,
// and reading it back. Each leave has two columns: "PL now" (for reference,
// never read) and "PL new days left" (HR fills). A blank cell changes nothing.

const label = (cell) => String(cell ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const text = (cell) => String(cell ?? "").trim().replace(/\s+/g, " ");

const ID_HEADINGS = ["employee id", "employee code", "emp id", "emp code", "emp_code", "cosec id", "id", "code"];
const NAME_HEADINGS = ["employee name", "name"];
const NOTE_HEADINGS = ["note", "remark", "remarks", "reason"];
const YEAR_TEXT = /financial year (\d{4})-\d{2}/i;

// "VIKAS  KUMAR" and "Vikas Kumar." are the same name.
const bareName = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// "PL", "PL days left", "PL new days left" or the leave's name.
const headingsOf = (type) =>
  [type.code, type.name].flatMap((word) => ["", " new", " left", " days", " days left", " new days left", " balance"].map((end) => label(word + end)));

export async function downloadLeaveSheet({ rows, types, fyText }) {
  await loadXlsx();
  const header = ["Employee ID", "Employee Name", "Department", ...types.flatMap((t) => [`${t.code} now`, `${t.code} new days left`]), "Note"];
  const sheet = XLSX.utils.aoa_to_sheet([
    [`Financial year ${fyText}. Fill only the "new days left" columns. Blank = no change. Halves allowed, e.g. 7.5`],
    header,
    ...rows.map((r) => [r.employeeId, r.name, r.department, ...types.flatMap((t) => [r.balances[t.code]?.left ?? "", ""]), ""])
  ]);
  sheet["!cols"] = [14, 30, 32, ...types.flatMap(() => [10, 18]), 30].map((wch) => ({ wch }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Leave balances");
  XLSX.writeFile(workbook, `Leave_balances_${fyText}.xlsx`);
}

// -> { fyText: "2026-27" or "", codes: [leave codes with a column],
//      rows: [{ at (Excel row), id, name, note, days: { PL: cell as typed } }] }
export async function readLeaveSheet(file, types) {
  await loadXlsx();
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  // blankrows + range 0 keep each row at its Excel row number.
  const grid = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true, blankrows: true, range: 0 }) : [];
  const headAt = grid.findIndex((row) => row.some((cell) => ID_HEADINGS.includes(label(cell))));
  if (headAt < 0) throw new Error("No Employee ID column found in the first sheet. Use the file from Download Excel.");

  const head = grid[headAt].map(label);
  const columnOf = (names) => head.findIndex((cell) => names.includes(cell));
  const idAt = columnOf(ID_HEADINGS);
  const nameAt = columnOf(NAME_HEADINGS);
  const noteAt = columnOf(NOTE_HEADINGS);
  const columns = [];
  for (const type of types) {
    const found = head.flatMap((cell, at) => (headingsOf(type).includes(cell) ? [at] : []));
    if (found.length > 1) throw new Error(`Two columns are for ${type.code}. Keep only one.`);
    if (found.length) columns.push([type.code, found[0]]);
  }
  if (!columns.length) {
    throw new Error(`No leave column found. Name it ${types.map((t) => `"${t.code} new days left"`).join(" or ")}.`);
  }

  const year = grid.slice(0, headAt).flat().map((cell) => String(cell).match(YEAR_TEXT)).find(Boolean);
  const rows = grid
    .slice(headAt + 1)
    .map((row, index) => ({
      at: headAt + index + 2,
      id: text(row[idAt]),
      name: nameAt >= 0 ? text(row[nameAt]) : "",
      note: noteAt >= 0 ? text(row[noteAt]).slice(0, 200) : "",
      days: Object.fromEntries(columns.filter(([, at]) => text(row[at]) !== "").map(([code, at]) => [code, text(row[at])]))
    }))
    .filter((row) => Object.keys(row.days).length);
  return { fyText: year ? year[0].slice(-7) : "", codes: columns.map(([code]) => code), rows };
}

// What the upload would save, against the balances on the page now.
// adjustFor(balance, left) works out the adjustment; badDays(value) is true
// for days that can't be saved.
// -> { items: [{ employeeId, name, type, before, after, days, note }], same, problems: [text] }
export function planLeaveSheet(sheetRows, { people, adjustFor, badDays }) {
  const byId = new Map(people.map((p) => [p.employeeId.toUpperCase(), p]));
  // The card's own code (EMP_00314) works too.
  for (const p of people) if (p.code && !byId.has(p.code.toUpperCase())) byId.set(p.code.toUpperCase(), p);

  const items = [];
  const problems = [];
  const seen = new Map(); // employeeId -> Excel row
  let same = 0;
  for (const row of sheetRows) {
    const person = byId.get(row.id.toUpperCase());
    const who = `Row ${row.at}, ${[row.id, row.name || person?.name].filter(Boolean).join(" ") || "no employee ID"}`;
    if (!person) {
      problems.push(row.id ? `${who}: no such employee in Leave Balances` : who);
      continue;
    }
    if (row.name && bareName(row.name) !== bareName(person.name)) {
      problems.push(`${who}: this ID belongs to ${person.name}`);
      continue;
    }
    if (seen.has(person.employeeId)) {
      problems.push(`${who}: already on row ${seen.get(person.employeeId)}, so this row is left out`);
      continue;
    }
    seen.set(person.employeeId, row.at);
    for (const [type, typed] of Object.entries(row.days)) {
      const balance = person.balances[type];
      const after = Number(typed);
      if (!balance || balance.left === null) problems.push(`${who}: ${type} has no days to set`);
      else if (badDays(typed) || badDays(adjustFor(balance, after))) {
        problems.push(`${who}: ${type} "${typed}" is not a number of days (halves allowed, e.g. 7 or 7.5)`);
      } else if (after === balance.left) same += 1;
      else {
        items.push({
          employeeId: person.employeeId,
          name: person.name,
          type,
          before: balance.left,
          after,
          days: adjustFor(balance, after),
          note: row.note || balance.note
        });
      }
    }
  }
  return { items, same, problems };
}
