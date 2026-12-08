import { Fragment, useEffect, useMemo, useState } from "react";
import api from "../api/axios";
import Loader from "../components/Loader";
import RegisterScopeNote from "../components/RegisterScopeNote";

// Pay Sheet > Boiler Return: Factories / Boiler Act audit data for one calendar
// year, laid out like "SAMPLE FOR FACTORIES BOILER ACT AUDIT DATA.xlsx". Every
// employee who worked in the year (paid in it, or employed per the BC365
// card), with BC365's card details (gender, salary type, joining and left
// date), today's department from COSEC (Daily Register) and, for each month,
// Gross, Net, PF, PT, ESIC and IT deduction from Pay Sheet 1.
// GET /api/paysheets/boiler-return?year= (same department scope as the Pay
// Sheet pages). Location and Present / Absent / OT
// days are not in BC365: blank columns, on screen and in the Excel, for HR to
// fill in by hand in the Excel.

// Screen and Excel columns, in the sample's order: [key, label, Excel width].
// A column with no key is not in BC365 and stays blank.
const INFO = [
  ["empCode", "Employee Code", 14],
  ["name", "Employee Name", 30],
  ["gender", "Gender", 9],
  ["department", "Department", 18],
  [null, "Location", 12],
  ["salaryType", "Salary Type", 11],
  ["joiningDate", "Date of Joining", 12],
  ["leftDate", "Date of Left", 12]
];
// The nine columns of every month.
const MONTH_COLUMNS = [
  [null, "Present Days", 9],
  [null, "Absent Days", 9],
  [null, "OT Days", 9],
  ["gross", "Gross Salary", 12],
  ["net", "Net Salary", 12],
  ["pf", "PF", 10],
  ["pt", "PT", 8],
  ["esic", "ESIC", 9],
  ["it", "IT Deduction", 11]
];
// The month columns that come from Pay Sheet 1.
const AMOUNTS = MONTH_COLUMNS.filter(([key]) => key);
const BLANK_TITLE = "Not in BC365: fill in by hand in the Excel";

// Pay data in BC365 starts in 2024.
const FIRST_YEAR = 2024;
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: CURRENT_YEAR - FIRST_YEAR + 1 }, (_, i) => CURRENT_YEAR - i);

// BC365's "YYYY-MM-DD" as DD-MM-YYYY, the app's date format; "" stays blank.
const showDate = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join("-") : "");

// "2026-01" -> "Jan-26", as in the sample.
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]}-${ym.slice(2, 4)}`;

const amountFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
// Blank: no pay that month; "–": paid, but nothing under this head.
const formatAmount = (value) => (typeof value !== "number" ? "" : value === 0 ? "–" : amountFormat.format(value));
const round2 = (n) => Math.round(n * 100) / 100;

const infoValue = (e, key) => (!key ? "" : key === "joiningDate" || key === "leftDate" ? showDate(e[key]) : e[key]);

// Each month's amount totals over the rows given: { "2026-01": { gross, ... } }.
function monthTotals(rows, months) {
  const totals = {};
  for (const ym of months) {
    totals[ym] = {};
    for (const [key] of AMOUNTS) {
      totals[ym][key] = round2(rows.reduce((sum, e) => sum + (e.months[ym]?.[key] || 0), 0));
    }
  }
  return totals;
}

// "YYYY-MM-DD" -> a date cell (written as that calendar day), "" -> blank.
const excelDate = (iso) => {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

function download(buffer, name) {
  const url = URL.createObjectURL(
    new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The rows on screen (filters applied) as Boiler_Return_<year>.xlsx, laid out
// like the sample: three header rows (each employee column over all three;
// the month over rows 1-2 and its nine columns; their names in row 3), then
// one row per employee from row 4. Headers in capitals as in the sample, grey
// and bold, borders on every cell, Employee Code and Name frozen.
async function exportToExcel({ year, months, rows }) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Boiler Return", { views: [{ state: "frozen", xSplit: 2, ySplit: 3 }] });

  const border = { style: "thin", color: { argb: "FF808080" } };
  const borders = { top: border, left: border, bottom: border, right: border };
  const columnCount = INFO.length + months.length * MONTH_COLUMNS.length;

  sheet.columns = [
    ...INFO.map(([, , width]) => ({ width })),
    ...months.flatMap(() => MONTH_COLUMNS.map(([, , width]) => ({ width })))
  ];

  INFO.forEach(([, header], i) => {
    sheet.mergeCells(1, i + 1, 3, i + 1);
    sheet.getCell(1, i + 1).value = header.toUpperCase();
  });
  months.forEach((ym, m) => {
    const first = INFO.length + m * MONTH_COLUMNS.length + 1;
    sheet.mergeCells(1, first, 2, first + MONTH_COLUMNS.length - 1);
    sheet.getCell(1, first).value = monthLabel(ym);
    MONTH_COLUMNS.forEach(([, header], i) => {
      sheet.getCell(3, first + i).value = header.toUpperCase();
    });
  });
  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= columnCount; c++) {
      const cell = sheet.getCell(r, c);
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = borders;
    }
  }
  sheet.getRow(3).height = 30;

  rows.forEach((e, n) => {
    const row = sheet.getRow(4 + n);
    INFO.forEach(([key], i) => {
      const cell = row.getCell(i + 1);
      if (key === "joiningDate" || key === "leftDate") {
        cell.value = excelDate(e[key]);
        cell.numFmt = "dd-mm-yyyy";
      } else if (key) {
        cell.value = e[key] || null;
      }
    });
    months.forEach((ym, m) => {
      const first = INFO.length + m * MONTH_COLUMNS.length + 1;
      MONTH_COLUMNS.forEach(([key], i) => {
        const cell = row.getCell(first + i);
        const value = key ? e.months[ym]?.[key] : undefined;
        if (typeof value === "number") {
          cell.value = value;
          cell.numFmt = "#,##0.00";
        }
      });
    });
    for (let c = 1; c <= columnCount; c++) row.getCell(c).border = borders;
  });

  download(await workbook.xlsx.writeBuffer(), `Boiler_Return_${year}.xlsx`);
}

export default function BoilerReturn() {
  const [year, setYear] = useState(CURRENT_YEAR);
  const [data, setData] = useState(null); // { year, months, employees }
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  // "YYYY-MM-DD" from the date inputs; "" means no limit on that side.
  const [joinedFrom, setJoinedFrom] = useState("");
  const [joinedTo, setJoinedTo] = useState("");

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError("");
    api
      .get("/paysheets/boiler-return", { params: { year } })
      .then(({ data: answer }) => {
        if (cancelled) return;
        setData({
          year: answer?.year ?? year,
          months: Array.isArray(answer?.months) ? answer.months : [],
          employees: Array.isArray(answer?.employees) ? answer.employees : []
        });
      })
      .catch((err) => !cancelled && setError(err.response?.data?.message || err.message));
    return () => {
      cancelled = true;
    };
  }, [year]);

  const employees = data?.employees;
  const months = data?.months || [];

  // Search matches Emp Code or name. A joining-date limit leaves out employees
  // whose joining date is blank in BC365.
  const shown = useMemo(() => {
    if (!employees) return [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return employees.filter((e) => {
      const text = `${e.empCode} ${e.name}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
      const joined = (e.joiningDate || "").slice(0, 10);
      if ((joinedFrom || joinedTo) && !joined) return false;
      if (joinedFrom && joined < joinedFrom) return false;
      if (joinedTo && joined > joinedTo) return false;
      return true;
    });
  }, [employees, search, joinedFrom, joinedTo]);

  const totals = useMemo(() => monthTotals(shown, months), [shown, months]);

  const filtered = Boolean(search.trim() || joinedFrom || joinedTo);
  const clearFilters = () => {
    setSearch("");
    setJoinedFrom("");
    setJoinedTo("");
  };

  const countText = !employees
    ? ""
    : filtered
      ? `${shown.length} of ${employees.length} employees in ${data.year}, from BC365`
      : `${employees.length} employees in ${data.year}, from BC365`;

  const amountClass = (value, first) =>
    ["ps-num", value === 0 && "ps-zero", value < 0 && "ps-negative", first && "br-month-start"].filter(Boolean).join(" ");

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Boiler Return</h1>
          <p className="page-subtitle">
            {countText || "Month-wise Gross, Net, PF, PT, ESIC and IT deduction per employee, from BC365"}
          </p>
          <p className="page-subtitle">
            Department from COSEC (Daily Register). Location and Present / Absent / OT Days are not in BC365: blank
            here, fill them in the Excel.
          </p>
          <RegisterScopeNote />
        </div>
        <div className="page-header-actions">
          <button
            className="btn"
            onClick={() => exportToExcel({ year: data.year, months, rows: shown })}
            disabled={!shown.length}
          >
            Export to Excel
          </button>
        </div>
      </div>

      <div className="filters">
        <div className="field-group">
          <label htmlFor="br-year">Year</label>
          <select id="br-year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {YEARS.map((y) => (
              <option key={y} value={y}>
                Jan – Dec {y}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="br-search">Search Employee</label>
          <input id="br-search" type="search" placeholder="Emp code or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="field-group">
          <label htmlFor="br-joined-from">Joined From</label>
          <input id="br-joined-from" type="date" value={joinedFrom} max={joinedTo || undefined} onChange={(e) => setJoinedFrom(e.target.value)} />
        </div>
        <div className="field-group">
          <label htmlFor="br-joined-to">Joined To</label>
          <input id="br-joined-to" type="date" value={joinedTo} min={joinedFrom || undefined} onChange={(e) => setJoinedTo(e.target.value)} />
        </div>
        <div className="filters-actions">
          <button type="button" className="btn btn-ghost" onClick={clearFilters} disabled={!filtered}>
            Clear filters
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner">
          <span>Could not load the Boiler Return: {error}</span>
        </div>
      )}

      {!employees ? (
        !error && <Loader text={`Loading ${year} month by month from BC365… the first load of a year can take a minute.`} />
      ) : !shown.length ? (
        <div className="card">
          <p className="state-panel">{employees.length ? "No employee matches the filters." : `No employees in ${data.year}.`}</p>
        </div>
      ) : (
        <div className="card card-table">
          <div className="table-scroll">
            <table className="ps-table br-table">
              <thead>
                <tr>
                  {INFO.map(([key, label], i) => (
                    <th
                      key={label}
                      rowSpan={2}
                      className={i < 2 ? `ps-sticky ps-sticky-${i}` : key ? undefined : "br-blank"}
                      title={key ? undefined : BLANK_TITLE}
                    >
                      {label}
                    </th>
                  ))}
                  {months.map((ym) => (
                    <th key={ym} colSpan={MONTH_COLUMNS.length} className="br-month br-month-start">
                      {monthLabel(ym)}
                    </th>
                  ))}
                </tr>
                <tr>
                  {months.map((ym) =>
                    MONTH_COLUMNS.map(([key, label], i) => (
                      <th
                        key={`${ym}-${label}`}
                        className={[key ? "ps-num" : "br-blank", i === 0 && "br-month-start"].filter(Boolean).join(" ")}
                        title={key ? undefined : BLANK_TITLE}
                      >
                        {label}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                <tr className="ps-total">
                  {INFO.map(([, label], i) => (
                    <td key={label} className={i < 2 ? `ps-sticky ps-sticky-${i}` : undefined}>
                      {i === 0 ? "Total" : ""}
                    </td>
                  ))}
                  {months.map((ym) =>
                    MONTH_COLUMNS.map(([key, label], i) => (
                      <td key={`${ym}-${label}`} className={amountClass(key && totals[ym][key], i === 0)}>
                        {key ? formatAmount(totals[ym][key]) : ""}
                      </td>
                    ))
                  )}
                </tr>
                {shown.map((e) => (
                  <tr key={e.empCode}>
                    {INFO.map(([key, label], i) => (
                      <td key={label} className={i < 2 ? `ps-sticky ps-sticky-${i}` : undefined}>
                        {infoValue(e, key)}
                      </td>
                    ))}
                    {months.map((ym) => (
                      <Fragment key={ym}>
                        {MONTH_COLUMNS.map(([key, label], i) => {
                          const value = key ? e.months[ym]?.[key] : undefined;
                          return (
                            <td key={label} className={amountClass(value, i === 0)}>
                              {formatAmount(value)}
                            </td>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
