import { useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useLive } from "../api/live";
import {
  punchCount,
  totalWorkingText,
  lunchTimeText,
  lunchOutCount,
  lunchBreaksRange,
  outsideBreaks,
  outsideTimeText,
  outsideBreaksRange
} from "../utils/attendanceStats";

// Attendance Register: its own top menu, apart from Daily Register. Every
// employee for a day (or a month up to today) -- present, absent, on leave or
// off -- with the Daily Register's day figures but no ENTRY / EXIT times.
// Status is the employee's: Active, or Inactive (left). Rows come from
// GET /attendance?view=register&absent=1 (server/dailyRegister: empty rows for
// employees who did not punch, marked weeklyOff / holidayName; inactive
// employees only up to their leaving date).

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// "DD-MM-YYYY" -> "YYYY-MM-DD"
const isoFromDisplay = (display) => display.split("-").reverse().join("-");

// The day's attendance. Punches win: someone who worked on a weekly off or a
// holiday is Present.
const DAY_KINDS = ["Present", "Absent", "Leave", "Weekly off", "Holiday"];
function dayKindOf(doc) {
  if (punchCount(doc)) return "Present";
  if (doc.leave) return "Leave";
  if (doc.holidayName) return "Holiday";
  if (doc.weeklyOff) return "Weekly off";
  return "Absent";
}
// The server marks a left employee "Left"; shown here as Inactive.
const employeeStatusOf = (doc) => (doc.status === "Left" ? "Inactive" : "Active");

// Attendance Mark buttons, one row each: P, H/D and A always, then every leave
// type in use with "Attendance Register" ticked (Leave > Leave Types). `pay` =
// share of the day's salary (a leave's pay setting). A pick is kept on this
// screen only and is not saved anywhere yet.
// H/D = half day (HR: "HL is HD", so no separate HL mark, 2026-11-30).
const FIXED_MARKS = [
  { value: "P", title: "Present", className: "mark-btn-p", pay: 1 },
  { value: "H/D", title: "Half day", className: "mark-btn-hd", pay: 0.5 },
  { value: "A", title: "Absent", className: "mark-btn-a", pay: 0 }
];
// PL, ML and CL keep their colours; other leave takes the next spare one.
const LEAVE_COLOURS = { PL: "mark-btn-pl", ML: "mark-btn-ml", CL: "mark-btn-cl" };
const SPARE_COLOURS = ["mark-btn-x1", "mark-btn-x2", "mark-btn-x3", "mark-btn-x4"];
function marksFrom(types) {
  let spare = 0;
  const leave = types
    .filter((t) => t.active && t.inRegister)
    .map((t) => ({
      value: t.code,
      title: t.name,
      pay: t.payShare,
      leave: t,
      className: LEAVE_COLOURS[t.code] || SPARE_COLOURS[spare++ % SPARE_COLOURS.length]
    }));
  return [...FIXED_MARKS, ...leave];
}
// Legend dot colour = the button's colour when picked (theme.css .ar-dot-*).
const dotClass = (mark) => mark.className.replace("mark-btn-", "ar-dot-");

// Days in the month of a "DD-MM-YYYY" date, Sundays included (30 for November).
const daysInMonthOf = (display) => {
  const [, m, y] = display.split("-").map(Number);
  return new Date(y, m, 0).getDate();
};
// Weekday of a "DD-MM-YYYY" date: "Sunday", "Monday", ...
const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdayOf = (display) => {
  const [d, m, y] = display.split("-").map(Number);
  return WEEK_DAYS[new Date(y, m - 1, d).getDay()];
};
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Day salary: In Hand / Day × the share of the day the mark pays.
// 0.5 -> "½", 1.5 -> "1½", 2 -> "2".
const shareText = (n) => (Number.isInteger(n) ? String(n) : `${Math.floor(n) || ""}½`);
// { label, paid, extra?, text? } for a row: the mark when there is one (its
// pay: markPay); else the day itself. Weekly off and holidays are paid (the
// month's day count includes Sundays); a punch day with no mark counts as P;
// Leave page leave pays as its leave type says (payOfLeave), half for a half day.
// Worked on the weekly off (the employee's own, Sunday by default) or a
// holiday: the off day stays paid and one day extra is added, ½ for H/D
// (HR, 2026-12-02). A mark of A or a leave there is paid as usual.
function paidShareOf(mark, kind, doc, markPay, payOfLeave) {
  const offDay = doc.holidayName ? "Holiday" : doc.weeklyOff ? weekdayOf(doc.Date) : "";
  const worked = mark ? mark === "P" || mark === "H/D" : kind === "Present";
  if (offDay && worked) {
    const extra = mark === "H/D" ? 0.5 : 1;
    return { label: `${offDay} worked`, paid: 1 + extra, extra, text: `${offDay} worked: 1 + ${shareText(extra)} extra` };
  }
  if (mark) return { label: mark, paid: markPay[mark] ?? 0 };
  if (kind === "Present") return { label: "P (no mark)", paid: 1 };
  if (kind === "Weekly off" || kind === "Holiday") return { label: kind, paid: 1 };
  if (kind === "Leave") {
    const type = doc.leave?.type || "Leave";
    const paid = payOfLeave(type) * (doc.leave?.half ? 0.5 : 1);
    return { label: `${type}${doc.leave?.half ? " half day" : ""}`, paid };
  }
  return { label: "No mark", paid: 0 };
}

export default function AttendanceRegister() {
  const { user, can } = useAuth();
  // Per-day amounts (monthly in hand and CTC ÷ days in the month): only for
  // users who may see salary.
  const seeSalary = can("employees.salary");
  // COSEC ID (profile Initials No.) -> { ctc, inHand } a month, from the employee master.
  const [payOf, setPayOf] = useState(null);
  // Users page "Daily Register department": one department locks the filter to it.
  const myRegister = user.role !== "admin" ? user.registerDepartments || [] : [];
  const lockedDepartment = myRegister.length === 1 ? myRegister[0].name : "";

  const [date, setDate] = useState(() => isoOf(new Date()));
  const [month, setMonth] = useState(""); // "YYYY-MM" instead of one date
  const [department, setDepartment] = useState(lockedDepartment);
  const [section, setSection] = useState("");
  const [status, setStatus] = useState("Active"); // employee: "Active", "Inactive" or "" (both)
  const [dayKind, setDayKind] = useState(""); // "Present", "Absent", ... or "" (every day)
  const [search, setSearch] = useState("");
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const quiet = useRef(false); // the next load keeps the table on screen (live refresh)
  // "ID|DD-MM-YYYY" -> mark picked by hand ("" = cleared). Not saved: gone on reload.
  const [marks, setMarks] = useState({});
  // The mark a row shows: the hand-picked one, else A for a day with no punch
  // (Absent: not on leave, weekly off or holiday). Punches arriving later drop
  // the automatic A.
  const markOf = (key, kind) => marks[key] ?? (kind === "Absent" ? "A" : "");
  // Clicking the shown mark clears it (also the automatic A).
  const pickMark = (key, current, value) => setMarks((m) => ({ ...m, [key]: current === value ? "" : value }));

  // Leave types (mark buttons, pay) and each employee's own days a year
  // (Leave > Employee Leave Setup): a leave they get 0 days of is switched off.
  const [leaveTypes, setLeaveTypes] = useState([]);
  const [ownDays, setOwnDays] = useState(() => new Map()); // "ID|CL" -> days
  const [leaveReload, setLeaveReload] = useState(0);
  useEffect(() => {
    api
      .get("/leave/types")
      .then(({ data }) => setLeaveTypes(data.types || []))
      .catch(() => setLeaveTypes([]));
    api
      .get("/leave/quotas")
      .then(({ data }) => setOwnDays(new Map((data || []).map((q) => [`${q.employeeId}|${q.type}`, q.days]))))
      .catch(() => setOwnDays(new Map()));
  }, [leaveReload]);
  const MARKS = useMemo(() => marksFrom(leaveTypes), [leaveTypes]);
  const markPay = useMemo(() => Object.fromEntries(MARKS.map((m) => [m.value, m.pay])), [MARKS]);
  // Pay of a Leave page leave (any type, also one not in use any more);
  // unknown: unpaid only for LWP.
  const payOfLeave = (code) => leaveTypes.find((t) => t.code === code)?.payShare ?? (code === "LWP" ? 0 : 1);
  // A paid leave this employee gets no days of (own 0, or a 0 default).
  const noDaysOf = (id, mark) => mark.leave && mark.pay > 0 && (ownDays.get(`${id}|${mark.value}`) ?? mark.leave.yearlyDays) === 0;

  // Open on the newest day that has punches when today has none yet (the COSEC
  // feed can lag), or every employee would show as absent.
  useEffect(() => {
    api
      .get("/attendance/range")
      .then(({ data }) => {
        if (!data.lastDate) return;
        const last = isoFromDisplay(data.lastDate);
        setDate((current) => (last < current ? last : current));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!date && !month) return undefined;
    let cancelled = false;
    setError("");
    if (!quiet.current) setLoading(true);
    quiet.current = false;
    const params = { view: "register", absent: "1", limit: 10000, ...(month ? { month } : { date }) };
    api
      .get("/attendance", { params })
      .then(({ data }) => !cancelled && setRecords(data.records || []))
      .catch((err) => !cancelled && setError(err.response?.data?.message || err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [date, month, reload]);

  // Monthly CTC and in hand (the salary split's, before income tax) per COSEC ID.
  useEffect(() => {
    if (!seeSalary) return;
    api
      .get("/employees")
      .then(({ data }) => {
        const map = new Map();
        for (const p of data || []) {
          const id = String(p.initialsNo || p.employeeId || "").trim();
          if (id && Number(p.monthlyCtc) > 0) map.set(id, { ctc: Number(p.monthlyCtc), inHand: Number(p.salary?.inHand) || 0 });
        }
        setPayOf(map);
      })
      .catch(() => setPayOf(new Map()));
  }, [seeSalary]);

  // New punches, leave or holidays saved: reload quietly with the same filters.
  useLive(["attendance", "leave", "holidays"], () => {
    quiet.current = true;
    setReload((n) => n + 1);
  });
  useLive(["leave"], () => setLeaveReload((n) => n + 1));

  const rows = records.map((doc) => ({ doc, kind: dayKindOf(doc), employeeStatus: employeeStatusOf(doc) }));
  const departments = [...new Set([...records.map((d) => d.department), department].filter(Boolean))].sort();
  const sections = [
    ...new Set([...records.filter((d) => !department || d.department === department).map((d) => d.subDepartment), section].filter(Boolean))
  ].sort();
  const q = search.trim().toLowerCase();
  // The filters above narrow the rows; the day counts below are for those.
  const inView = rows.filter(
    ({ doc, employeeStatus }) =>
      (!status || employeeStatus === status) &&
      (!department || doc.department === department) &&
      (!section || doc.subDepartment === section) &&
      (!q || String(doc.ID).toLowerCase().includes(q) || String(doc.NAME || "").toLowerCase().includes(q))
  );
  const count = (kind) => inView.filter((r) => r.kind === kind).length;
  const shown = dayKind ? inView.filter((r) => r.kind === dayKind) : inView;
  // Day salary of a row (null when the employee master has no in hand).
  const daySalaryOf = ({ doc, kind }) => {
    const inHand = payOf?.get(String(doc.ID).trim())?.inHand;
    if (!inHand) return null;
    const perDay = inHand / daysInMonthOf(doc.Date);
    const share = paidShareOf(markOf(`${doc.ID}|${doc.Date}`, kind), kind, doc, markPay, payOfLeave);
    return { ...share, perDay, amount: perDay * share.paid };
  };
  let daySalaryTotal = 0;
  let extraDays = 0; // weekly off / holiday worked
  if (seeSalary) {
    for (const row of shown) {
      const day = daySalaryOf(row);
      daySalaryTotal += day?.amount || 0;
      extraDays += day?.extra || 0;
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Attendance Register</h1>
          <p className="page-subtitle">Every employee for the day, active or inactive: present, absent, on leave or off.</p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-primary" onClick={() => setReload((n) => n + 1)} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>

      <div className="filters">
        <div className="field-group">
          <label htmlFor="ar-date">Date</label>
          <input
            id="ar-date"
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setMonth("");
            }}
          />
        </div>
        <div className="field-group">
          <label htmlFor="ar-month">Month</label>
          <input
            id="ar-month"
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              // Month cleared: back to one day (today).
              setDate(e.target.value ? "" : isoOf(new Date()));
            }}
          />
        </div>
        <div className="field-group">
          <label htmlFor="ar-department">Department</label>
          <select
            id="ar-department"
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value);
              setSection("");
            }}
            disabled={Boolean(lockedDepartment)}
          >
            {!lockedDepartment && <option value="">All departments</option>}
            {departments.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="ar-section">Section</label>
          <select id="ar-section" value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">All sections</option>
            {sections.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="ar-status">Status</label>
          <select id="ar-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
            <option value="">Active and inactive</option>
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="ar-search">Search Employee</label>
          <input id="ar-search" type="search" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {!loading && !error && records.length > 0 && (
        <div className="segmented ar-status" role="group" aria-label="Attendance">
          {["", ...DAY_KINDS].map((k) => (
            <button key={k || "all"} type="button" className={dayKind === k ? "active" : undefined} aria-pressed={dayKind === k} onClick={() => setDayKind(k)}>
              {k || "All"} <b>{k ? count(k) : inView.length}</b>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="error-banner">
          <span>{error}</span>
        </div>
      )}
      {loading && <Loader text="Loading attendance…" />}

      {!loading && !error && shown.length === 0 && (
        <div className="card">
          <p className="state-panel">{records.length ? "No employees match these filters." : "No employees for this day."}</p>
        </div>
      )}

      {!loading && !error && shown.length > 0 && (
        <>
        <div className="ar-legend" role="list" aria-label="Attendance marks">
          <span className="ar-legend-title">Attendance Mark</span>
          {MARKS.map((mark) => (
            <span key={mark.value} className="ar-legend-item" role="listitem">
              <span className={`ar-dot ${dotClass(mark)}`} aria-hidden="true" />
              <b>{mark.value}</b> {mark.title}
            </span>
          ))}
        </div>
        <p className="ar-note">
          No punch (and not on leave, weekly off or holiday) = A, picked for you. Attendance Mark is not saved yet: a pick is lost on reload.
        </p>
        <div className="card card-table">
          <div className="table-scroll">
            <table className="att-table att-simple ar-table">
              <thead>
                <tr>
                  <th className="col-emp">Employee ID</th>
                  <th className="col-name">Name</th>
                  <th className="col-name">Department</th>
                  <th className="col-name" title="COSEC Section (sub-department)">Section</th>
                  <th className="col-status" title="Active, or Inactive (inactive in the COSEC master or has a leaving date)">Status</th>
                  <th>Date</th>
                  <th className="col-weekday">Day</th>
                  <th className="col-action" title="Pick the day's mark. Not saved yet.">Attendance Mark</th>
                  <th className="col-punches" title="Every IN and OUT punch recorded that day">Total Punches</th>
                  <th className="col-total" title="Every IN → OUT pair added up (lunch and time outside not counted)">Total Working</th>
                  <th className="col-lunch" title="Time out on breaks that started between 13:00 and 15:00. ×2 = went out twice. Hover a cell for the times.">
                    Lunch Time Out (13:00–15:00)
                  </th>
                  <th className="col-lunch" title="Time out of the gate apart from lunch time. ×3 = went out 3 times. Hover a cell for the times.">
                    Time Outside
                  </th>
                  {seeSalary && (
                    <>
                      <th
                        className="col-day-amount"
                        title="Monthly in hand (salary split: gross − PF, ESIC, PT; before income tax) ÷ days in the month, Sundays included (30 for November)."
                      >
                        In Hand / Day
                      </th>
                      <th className="col-day-amount" title="Monthly CTC ÷ days in the month, Sundays included (30 for November). From the employee master.">
                        CTC / Day
                      </th>
                      <th
                        className="col-day-amount"
                        title={`In Hand / Day × what the mark pays: ${MARKS.map((m) => `${m.value} ${shareText(m.pay)}`).join(" · ")} (leave pay from Leave > Leave Types). No mark: punch day = P, weekly off and holiday paid, Leave page leave as its type pays. Worked on the weekly off or a holiday: 1 + 1 extra day (H/D: 1 + ½).`}
                      >
                        Day Salary
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map(({ doc, kind, employeeStatus }) => {
                  const punches = punchCount(doc);
                  const total = punches ? totalWorkingText(doc) : "";
                  const lunchTime = punches ? lunchTimeText(doc) : "";
                  const outs = punches ? lunchOutCount(doc) : 0;
                  const outside = punches ? outsideBreaks(doc) : [];
                  const outsideTime = punches ? outsideTimeText(doc) : "";
                  return (
                    <tr key={`${doc.ID}|${doc.Date}`}>
                      <td className="col-emp">
                        {doc.ID}
                        {doc.nightShift && <span className="pill pill-accent pill-night">Night</span>}
                      </td>
                      <td className="col-name">{doc.NAME || "–"}</td>
                      <td className="col-name">{doc.department || "–"}</td>
                      <td className="col-name">{doc.subDepartment || "–"}</td>
                      <td className="col-status">
                        <span
                          className={`pill ${employeeStatus === "Inactive" ? "pill-left" : "pill-good"}`}
                          title={employeeStatus === "Inactive" && doc.leavingDate ? `Left on ${doc.leavingDate}` : undefined}
                        >
                          {employeeStatus}
                        </span>
                      </td>
                      <td>{doc.Date}</td>
                      {(() => {
                        // Sunday red; a company holiday (Holidays page) orange, with its name below.
                        const weekday = weekdayOf(doc.Date);
                        const tone = weekday === "Sunday" ? " weekday-sunday" : doc.holidayName ? " weekday-holiday" : "";
                        return (
                          <td className="col-weekday">
                            <span className={`weekday-pill${tone}`}>{weekday}</span>
                            {doc.holidayName && (
                              <span className="holiday-tag" title={`Company holiday: ${doc.holidayName}`}>
                                Holiday · {doc.holidayName}
                              </span>
                            )}
                          </td>
                        );
                      })()}
                      <td className="col-action">
                        <span className="mark-group" role="group" aria-label={`Attendance mark for ${doc.NAME || doc.ID} on ${doc.Date}`}>
                          {MARKS.map((mark) => {
                            const key = `${doc.ID}|${doc.Date}`;
                            const current = markOf(key, kind);
                            const active = current === mark.value;
                            const noDays = !active && noDaysOf(doc.ID, mark);
                            return (
                              <button
                                key={mark.value}
                                type="button"
                                className={`mark-btn ${mark.className}${active ? " active" : ""}`}
                                title={noDays ? `${mark.title}: ${doc.NAME || doc.ID} gets 0 days (Leave > Employee Leave Setup)` : mark.title}
                                aria-pressed={active}
                                disabled={noDays}
                                onClick={() => pickMark(key, current, mark.value)}
                              >
                                {mark.value}
                              </button>
                            );
                          })}
                        </span>
                      </td>
                      <td className={`col-punches ${punches ? "" : "punch-empty"}`}>{punches || "–"}</td>
                      <td className={`col-total ${total ? "" : "punch-empty"}`}>{total || "–"}</td>
                      <td
                        className={`col-lunch ${lunchTime ? "" : "punch-empty"}`}
                        title={lunchTime ? `Out ${lunchBreaksRange(doc)}${outs > 1 ? ` (${outs} times)` : ""}` : undefined}
                      >
                        {lunchTime || "–"}
                        {outs > 1 && <span className="lunch-times"> ×{outs}</span>}
                      </td>
                      <td
                        className={`col-lunch ${outsideTime ? "" : "punch-empty"}`}
                        title={outsideTime ? `Out ${outsideBreaksRange(doc)}${outside.length > 1 ? ` (${outside.length} times)` : ""}` : undefined}
                      >
                        {outsideTime || "–"}
                        {outside.length > 1 && <span className="lunch-times"> ×{outside.length}</span>}
                      </td>
                      {seeSalary && (() => {
                        const pay = payOf?.get(String(doc.ID).trim());
                        const days = daysInMonthOf(doc.Date);
                        const cell = (amount, what) => (
                          <td
                            className={`col-day-amount ${amount ? "" : "punch-empty"}`}
                            title={amount ? `${what} ${rupees(amount)} ÷ ${days} days` : `No monthly ${what} on the employee master`}
                          >
                            {amount ? rupees(amount / days) : payOf ? "–" : "…"}
                            {amount ? (
                              <small className="day-amount-sub">
                                {rupees(amount)} ÷ {days}
                              </small>
                            ) : null}
                          </td>
                        );
                        const day = daySalaryOf({ doc, kind });
                        return (
                          <>
                            {cell(pay?.inHand, "in hand")}
                            {cell(pay?.ctc, "CTC")}
                            <td
                              className={`col-day-amount ${day ? (day.extra ? "day-amount-extra" : day.paid ? "" : "day-amount-zero") : "punch-empty"}`}
                              title={day ? `${day.text || day.label}: ${rupees(day.perDay)} × ${shareText(day.paid)}` : undefined}
                            >
                              {day ? rupees(day.amount) : payOf ? "–" : "…"}
                              {day && <small className="day-amount-sub">{day.text || `${day.label} × ${shareText(day.paid)}`}</small>}
                            </td>
                          </>
                        );
                      })()}
                    </tr>
                  );
                })}
              </tbody>
              {seeSalary && payOf && (
                <tfoot>
                  <tr className="ar-total-row">
                    <td colSpan={14}>
                      Day Salary total, {shown.length} {shown.length === 1 ? "row" : "rows"} shown
                      {extraDays ? `, incl. ${shareText(extraDays)} extra ${extraDays > 1 ? "days" : "day"} for weekly off / holiday worked` : ""}
                      {month ? "" : " (pick a Month and one employee for a month's total)"}
                    </td>
                    <td className="col-day-amount">{rupees(daySalaryTotal)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
