import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import MonthSummary from "../components/MonthSummary";
import { useConfirm } from "../components/ConfirmDialog";
import { useLive } from "../api/live";
import {
  DAY_KINDS,
  dayKindOf,
  employeeStatusOf,
  marksFrom,
  dotClass,
  daysInMonthOf,
  weekdayOf,
  rupees,
  shareText,
  paidShareOf,
  dayAmount,
  monthSummary,
  monthLabel,
  isoOf,
  isoFromDisplay,
  displayFromIso
} from "../utils/attendanceMarks";
import { loanCuts } from "../utils/loanCut";
import { adjustmentsOf } from "../utils/payAdjust";
import { exportMonthSummary } from "../utils/exportMonthSummary";
import { exportMonthMatrix } from "../utils/exportMonthMatrix";
import { planIncentives, readIncentiveSheet } from "../utils/importIncentives";
import { changeSummary, planMonthUpload, planOt, readMonthSheet } from "../utils/importMonthMatrix";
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
import { markShown, payLookup } from "../utils/payLookup";

// Attendance Register: its own top menu, apart from Daily Register. Every
// employee for a day (or a month up to today) -- present, absent, on leave or
// off -- with the Daily Register's day figures but no ENTRY / EXIT times.
// Status is the employee's: Active, or Inactive (left). Rows come from
// GET /attendance?view=register&absent=1 (server/dailyRegister: empty rows for
// employees who did not punch, marked weeklyOff / holidayName; inactive
// employees only up to their leaving date).

// Day rules (kinds, marks, pay) live in utils/attendanceMarks.js, shared with
// the Month summary. Marks picked by hand are saved (server/attendanceMarks):
// one per employee per day; a closed month's marks are locked until an admin
// reopens it.

// Speed: a month is ~10,000 rows (every employee x every day). Drawing them
// all at once froze the page for seconds on every filter change, so the table
// draws STEP rows and adds more as it is scrolled near its end; each row is
// drawn again only when its own record or mark changes.
const STEP = 300;

// A leave type code (PL, SL ...), not P, H/D, OT, A or no mark.
const isLeaveMark = (mark) => Boolean(mark) && !["P", "H/D", "OT", "A"].includes(mark);
// Financial year of a "YYYY-MM" month: 2026 = April 2026 .. March 2027.
const fyOfMonth = (month) => {
  const [y, m] = month.split("-").map(Number);
  return m >= 4 ? y : y - 1;
};

// Day salary of a row (null when the employee master has no in hand).
function daySalaryOf(doc, kind, saved, { payOf, markPay, payOfLeave }) {
  const pay = payOf?.(doc.ID, doc.Date);
  if (!pay?.inHand) return null;
  const days = daysInMonthOf(doc.Date);
  const share = paidShareOf(markShown(saved, kind), kind, doc, markPay, payOfLeave);
  return { ...share, perDay: pay.inHand / days, extraPerDay: pay.extraBase / days, amount: dayAmount(pay, share, days).amount };
}

const when = (at) => (at ? new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
// A hand-saved mark's tooltip: who saved it and when.
const savedText = (saved) => (saved?.by || saved?.at ? ` · saved${saved.by ? ` by ${saved.by}` : ""}${saved.at ? `, ${when(saved.at)}` : ""}` : "");

// "2026-11" or "2026-11-05" with a whole year from 2000 on. While a year is
// being typed the box holds 0002, 0020, 0202 ... -- not worth a month's load.
const wholeDate = (value) => /^\d{4}-\d{2}(-\d{2})?$/.test(value) && Number(value.slice(0, 4)) >= 2000;

// The Date / Month box: what is typed shows at once, but the page loads it
// only once accept(value) and typing has paused for a moment.
function useTypedValue(value, apply, accept) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  useEffect(() => {
    if (typed === value || !accept(typed)) return undefined;
    const timer = setTimeout(() => apply(typed), 350);
    return () => clearTimeout(timer);
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  return [typed, setTyped];
}

// The Shift filter groups employees by their Add Employee > Employee shift
// ({ in, out } as "HH:mm"). The label is the in–out time; a shift whose Out is
// before its In runs past midnight (a night shift). SHIFT_NONE is the option
// for employees with no shift set.
const SHIFT_NONE = "\u0000no-shift";
const shiftLabelOf = (s) => (s && s.in && s.out ? `${s.in}–${s.out}${s.out < s.in ? " (night)" : ""}` : "");

// The nearest box that scrolls (the table's own scroll area), for drawing more
// rows as it nears its end; null = the page.
function scrollParentOf(el) {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box);
    if (overflowY === "auto" || overflowY === "scroll") return box;
  }
  return null;
}

// One register row: drawn again only when its record, its saved mark, its
// saving state or the page's settings (ctx) change.
const RegisterRow = memo(function RegisterRow({ doc, kind, employeeStatus, saved, busy, ctx }) {
  const { MARKS, closed, canMark, seeSalary, payOf, noDaysOf, leftOf, fyLabel, onPick } = ctx;
  const key = `${doc.ID}|${doc.Date}`;
  const current = markShown(saved, kind);
  const punches = punchCount(doc);
  const total = punches ? totalWorkingText(doc) : "";
  const lunchTime = punches ? lunchTimeText(doc) : "";
  const outs = punches ? lunchOutCount(doc) : 0;
  const outside = punches ? outsideBreaks(doc) : [];
  const outsideTime = punches ? outsideTimeText(doc) : "";
  // Sunday red; a company holiday (Holidays page) orange, with its name below.
  const weekday = weekdayOf(doc.Date);
  const tone = weekday === "Sunday" ? " weekday-sunday" : doc.holidayName ? " weekday-holiday" : "";
  return (
    <tr>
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
      <td className="col-weekday">
        <span className={`weekday-pill${tone}`}>{weekday}</span>
        {doc.holidayName && (
          <span className="holiday-tag" title={`Company holiday: ${doc.holidayName}`}>
            Holiday · {doc.holidayName}
          </span>
        )}
      </td>
      <td className="col-action">
        <span className="mark-group" role="group" aria-label={`Attendance mark for ${doc.NAME || doc.ID} on ${doc.Date}`}>
          {MARKS.map((mark) => {
            const active = current === mark.value;
            const noDays = !active && noDaysOf(doc.ID, mark);
            // A leave mark takes 1 day from the year's balance: days left on
            // hover; less than 1 left = can't be picked (unless an approved
            // application already covers the day: it takes nothing more).
            const left = mark.leave ? leftOf(doc.ID, mark.value) : null;
            const noneLeft = !active && !noDays && left !== null && left < 1 && !doc.leave;
            const leftText = left !== null ? ` · ${left} left in ${fyLabel}` : "";
            // Picked mark: saved by hand, or automatic (A for no punch).
            const how = active ? (saved ? savedText(saved) || " · saved" : " · automatic (no punch)") : "";
            const locked = closed || !canMark;
            return (
              <button
                key={mark.value}
                type="button"
                className={`mark-btn ${mark.className}${active ? (saved ? " active" : " active is-auto") : ""}${locked ? " is-locked" : ""}`}
                title={
                  noDays
                    ? `${mark.title}: ${doc.NAME || doc.ID} gets 0 days (Leave > Employee Leave Setup)`
                    : noneLeft
                      ? `${mark.title}: ${left > 0 ? `only ${left}` : "no days"} left in ${fyLabel}, a mark takes 1 (Leave > Leave Balances)`
                      : `${mark.title}${leftText}${how}${closed ? " · month closed" : ""}`
                }
                aria-pressed={active}
                disabled={noDays || noneLeft || locked}
                aria-busy={busy || undefined}
                onClick={() => onPick(key, current, mark.value)}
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
      {seeSalary &&
        (() => {
          const pay = payOf?.(doc.ID, doc.Date);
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
          const day = daySalaryOf(doc, kind, saved, ctx);
          return (
            <>
              {cell(pay?.inHand, "in hand")}
              {cell(pay?.ctc, "CTC")}
              <td
                className={`col-day-amount ${day ? (day.extra ? "day-amount-extra" : day.paid ? "" : "day-amount-zero") : "punch-empty"}`}
                title={
                  day
                    ? `${day.text || day.label}: ${rupees(day.perDay)} × ${shareText(day.paid - (day.extra || 0))}${
                        day.extra ? ` + ${rupees(day.extraPerDay)} × ${shareText(day.extra)} extra (no PF / ESIC cut)` : ""
                      }`
                    : undefined
                }
              >
                {day ? rupees(day.amount) : payOf ? "–" : "…"}
                {day && <small className="day-amount-sub">{day.text || `${day.label} × ${shareText(day.paid)}`}</small>}
              </td>
            </>
          );
        })()}
    </tr>
  );
});

// A live reload of the same day or month: keep the row objects that did not
// change, so only rows with new punches are drawn again.
function keepUnchanged(previous, next) {
  if (!previous.length) return next;
  const before = new Map(previous.map((doc) => [`${doc.ID}|${doc.Date}`, doc]));
  return next.map((doc) => {
    const old = before.get(`${doc.ID}|${doc.Date}`);
    return old && JSON.stringify(old) === JSON.stringify(doc) ? old : doc;
  });
}

export default function AttendanceRegister() {
  const { user, can } = useAuth();
  // Per-day amounts (monthly in hand and CTC ÷ days in the month): only for
  // users who may see salary.
  const seeSalary = can("employees.salary");
  // payOf(COSEC ID, "DD-MM-YYYY") -> { ctc, inHand } a month on that day, from
  // the employee master's pay history (payLookup); null while loading.
  const [payOf, setPayOf] = useState(null);
  // Users page "Daily Register department": one department locks the filter to it.
  const myRegister = user.role !== "admin" ? user.registerDepartments || [] : [];
  const lockedDepartment = myRegister.length === 1 ? myRegister[0].name : "";

  const [date, setDate] = useState(() => isoOf(new Date()));
  const [month, setMonth] = useState(""); // "YYYY-MM" instead of one date
  const [department, setDepartment] = useState(lockedDepartment);
  const [section, setSection] = useState("");
  const [shift, setShift] = useState(""); // "" all; SHIFT_NONE = no shift set; else an "in–out" label
  const [status, setStatus] = useState("Active"); // employee: "Active", "Inactive" or "" (both)
  const [dayKind, setDayKind] = useState(""); // "Present", "Absent", ... or "" (every day)
  const [search, setSearch] = useState("");
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const quiet = useRef(false); // the next load keeps the table on screen (live refresh)
  const haveRows = useRef(false); // a load has put rows on screen
  const confirm = useConfirm();
  const isAdmin = user.role === "admin";
  const canMark = can("attendance.mark");
  const canClose = can("attendance.close");

  // The month the page shows ("YYYY-MM"): the picked month, or the picked day's.
  const periodMonth = month || date.slice(0, 7);
  // "ID|DD-MM-YYYY" -> { mark, by, at } saved by hand (mark "" = cleared).
  // Loaded for periodMonth; a pick is saved at once (PUT /attendance-marks).
  const [marks, setMarks] = useState({});
  const [otData, setOtData] = useState(null); // { month, map: Map(COSEC ID -> OT days from the month sheet's OT column) }
  const otAdded = useMemo(() => (otData?.month === periodMonth ? otData.map : new Map()), [otData, periodMonth]);
  // { month, closed, closedBy, closedAt, ... } for periodMonth; null while loading.
  const [monthState, setMonthState] = useState(null);
  const [marksError, setMarksError] = useState("");
  const [saving, setSaving] = useState(() => new Set()); // keys being saved
  const [marksReload, setMarksReload] = useState(0);
  useEffect(() => {
    if (!periodMonth) return undefined;
    let cancelled = false;
    setMonthState((s) => (s?.month === periodMonth ? s : null)); // no other month's Closed / Open meanwhile
    api
      .get("/attendance-marks", { params: { month: periodMonth } })
      .then(({ data }) => {
        if (cancelled) return;
        const map = {};
        for (const m of data.marks || []) map[`${m.employeeId}|${displayFromIso(m.date)}`] = m;
        setMarks(map);
        setOtData({ month: data.month.month, map: new Map((data.ot || []).map((o) => [o.employeeId, o.days])) });
        setMonthState(data.month);
      })
      .catch((err) => !cancelled && setMarksError(err.response?.data?.message || err.message));
    return () => {
      cancelled = true;
    };
  }, [periodMonth, marksReload]);
  // Someone else saved a mark or closed / reopened the month.
  useLive(["marks"], () => {
    setMarksReload((n) => n + 1);
    setBalanceReload((n) => n + 1);
  });

  // Leave days left per employee in the financial year of the month shown
  // (Leave Balances; a leave mark takes 1 day): "ID" -> { PL: { left, ... } }.
  const fy = fyOfMonth(periodMonth || isoOf(new Date()).slice(0, 7));
  const fyLabel = `FY ${fy}-${String(fy + 1).slice(2)}`;
  const [balances, setBalances] = useState(() => new Map());
  const [balanceReload, setBalanceReload] = useState(0);

  const closed = Boolean(monthState?.closed);
  // Clicking the shown mark clears it (also the automatic A). Shown at once,
  // put back if the save fails.
  async function pickMark(key, current, value) {
    if (!canMark || closed || saving.has(key)) return;
    const [employeeId, display] = key.split("|");
    const mark = current === value ? "" : value;
    const before = marks[key];
    setMarksError("");
    setMarks((m) => ({ ...m, [key]: { ...before, mark } }));
    setSaving((s) => new Set(s).add(key));
    try {
      const { data } = await api.put("/attendance-marks", { employeeId, date: isoFromDisplay(display), mark });
      setMarks((m) => ({ ...m, [key]: data }));
      // A leave mark put on or taken off: that leave's days left changed.
      if (isLeaveMark(current) || isLeaveMark(mark)) setBalanceReload((n) => n + 1);
    } catch (err) {
      setMarks((m) => {
        const next = { ...m };
        if (before) next[key] = before;
        else delete next[key];
        return next;
      });
      setMarksError(`Mark not saved for ${employeeId} on ${display}: ${err.response?.data?.message || err.message}`);
      if (err.response?.status === 409) setMarksReload((n) => n + 1); // month was closed meanwhile
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  }

  // Close month: locks its marks (attendance.close). Reopen: admins only.
  const [closing, setClosing] = useState(false);
  const [sheetBusy, setSheetBusy] = useState(false); // building the day-by-day Excel

  // Download the month's day-by-day sheet (the NOVEMBER SAMPLE layout). Reads
  // employee profiles for the Reporting manager and Date of joining columns.
  async function downloadMonthSheet() {
    setSheetBusy(true);
    try {
      let profiles = new Map();
      try {
        const { data } = await api.get("/employees");
        for (const p of data || []) {
          const id = String(p.initialsNo || p.employeeId || "").trim();
          if (id) profiles.set(id, p);
        }
      } catch {
        // manager / DOJ columns are left blank if the list cannot be read
      }
      // INCENTIVE column with the saved amounts, for users who see salary.
      const incentives = seeSalary ? await savedIncentives() : null;
      await exportMonthMatrix(inView, {
        markOf: (key, kind) => markShown(marks[key], kind),
        markPay,
        payOfLeave,
        profiles,
        incentives,
        otAdded,
        month,
        closed: monthState
      });
    } catch (err) {
      setMarksError(`Month sheet not downloaded: ${err.response?.data?.message || err.message}`);
    } finally {
      setSheetBusy(false);
    }
  }
  // The month's saved incentives: Map(COSEC ID -> amount).
  async function savedIncentives() {
    const { data } = await api.get("/attendance-marks/incentives", { params: { month } });
    return new Map(data.incentives.map((i) => [String(i.employeeId), i.amount]));
  }
  // Upload incentives: only the Incentive column of an Excel (utils/importIncentives.js);
  // attendance in it is not read. Saved after a confirm (PUT /attendance-marks/incentives/bulk).
  const incentiveInput = useRef(null);
  const [incentiveBusy, setIncentiveBusy] = useState("");
  async function uploadIncentives(file) {
    if (!file || !month) return;
    setMarksError("");
    setUploadNote(null);
    setIncentiveBusy("Reading…");
    try {
      const sheet = await readIncentiveSheet(file);
      const label = monthLabel(month);
      const plan = planIncentives(sheet, { ids: new Set(rows.map((row) => String(row.doc.ID))), saved: await savedIncentives(), month });
      if (!plan.changes.length) {
        setUploadNote({
          text: sheet.rows.length ? `No incentive to save for ${label} (${plan.same} already the same).` : "The Incentive column is empty: nothing saved.",
          problems: plan.problems
        });
        return;
      }
      const n = plan.changes.length;
      const replaced = plan.changes.filter((c) => c.from).length;
      const ok = await confirm({
        title: `Save incentive for ${n} employee${n > 1 ? "s" : ""} in ${label}?`,
        message:
          `Total of these ${rupees(plan.changes.reduce((sum, c) => sum + c.amount, 0))}.` +
          (replaced ? ` ${replaced} already ${replaced > 1 ? "have" : "has"} an incentive: the sheet's amount replaces it.` : "") +
          (plan.problems.length ? ` ${plan.problems.length} row${plan.problems.length > 1 ? "s" : ""} with a problem will be left out (listed after saving).` : "") +
          " Attendance in the sheet is not changed.",
        confirmLabel: "Save incentives"
      });
      if (!ok) return;
      setIncentiveBusy("Saving…");
      let saved = 0;
      const failed = [];
      for (let at = 0; at < n; at += 1000) {
        const items = plan.changes.slice(at, at + 1000).map(({ employeeId, amount }) => ({ employeeId, amount }));
        const { data } = await api.put("/attendance-marks/incentives/bulk", { month, items });
        saved += data.saved;
        failed.push(...data.failed);
      }
      setUploadNote({
        text: `Incentive saved for ${saved} employee${saved === 1 ? "" : "s"} in ${label}${failed.length ? `, ${failed.length} not saved` : ""}. It is in Month summary and Monthly Salary.`,
        problems: [...failed.map((f) => `${f.employeeId}: ${f.message}`), ...plan.problems]
      });
    } catch (err) {
      setMarksError(`Incentives not uploaded: ${err.response?.data?.message || err.message}`);
    } finally {
      setIncentiveBusy("");
      setMarksReload((n) => n + 1);
    }
  }
  // Upload month sheet: the downloaded day-by-day sheet, corrected in Excel,
  // read back. Only cells that differ from the register become marks; they
  // are saved after a confirm, 500 a call (PUT /attendance-marks/bulk).
  const uploadInput = useRef(null);
  const [uploadBusy, setUploadBusy] = useState("");
  const [uploadNote, setUploadNote] = useState(null); // { text, problems: [text] }
  async function uploadMonthSheet(file) {
    if (!file || !month) return;
    setMarksError("");
    setUploadNote(null);
    setUploadBusy("Reading…");
    try {
      const sheet = await readMonthSheet(file);
      const label = monthLabel(month);
      const plan = planMonthUpload(sheet.cells, {
        rows,
        marks,
        leaveCodes: MARKS.filter((m) => m.leave).map((m) => m.value),
        month
      });
      const otPlan = (changes) => planOt(sheet, { rows, marks, changes, otAdded, markPay, payOfLeave, month });
      const ot = otPlan(plan.changes);
      plan.problems.push(...ot.problems);
      if (!plan.changes.length && !ot.items.length) {
        setUploadNote({
          text: plan.otherMonth && !plan.same
            ? `This sheet is for another month, not ${label}: nothing saved. Pick the sheet's month first.`
            : `Nothing to change: the sheet matches ${label}'s register (${plan.same} cells checked).`,
          problems: plan.problems
        });
        return;
      }
      const people = new Set([...plan.changes, ...ot.items].map((c) => c.employeeId)).size;
      const marksText = plan.changes.length ? `${plan.changes.length} mark${plan.changes.length > 1 ? "s" : ""}` : "";
      const otText = ot.items.length ? "OT days" : "";
      const ok = await confirm({
        title: `Save ${[marksText, otText].filter(Boolean).join(" and ")} for ${people} employee${people > 1 ? "s" : ""} in ${label}?`,
        message:
          (plan.changes.length ? `${changeSummary(plan.changes)}. ` : "") +
          (ot.items.length ? `OT column: ${ot.items.slice(0, 8).map((o) => `${o.name || o.employeeId} ${shareText(o.total)}`).join(", ")}${ot.items.length > 8 ? ` and ${ot.items.length - 8} more` : ""}. ` : "") +
          `${plan.same} cells already match and stay as they are.` +
          (plan.problems.length ? ` ${plan.problems.length} problem${plan.problems.length > 1 ? "s" : ""} in the sheet will be left out (listed after saving).` : "") +
          (plan.changes.length ? " A leave mark takes 1 day from that leave's balance." : ""),
        confirmLabel: plan.changes.length ? "Save marks" : "Save OT"
      });
      if (!ok) return;
      let saved = 0;
      const failed = [];
      for (let at = 0; at < plan.changes.length; at += 500) {
        setUploadBusy(`Saving ${Math.min(at + 500, plan.changes.length)} of ${plan.changes.length}…`);
        const items = plan.changes.slice(at, at + 500).map(({ employeeId, date, mark }) => ({ employeeId, date, mark }));
        const { data } = await api.put("/attendance-marks/bulk", { items });
        saved += data.saved || 0;
        failed.push(...(data.failed || []));
      }
      // Worked out again without the marks that were refused.
      const refused = new Set(failed.map((f) => `${f.employeeId}|${f.date}`));
      const { items: otItems } = otPlan(plan.changes.filter((c) => !refused.has(`${c.employeeId}|${c.date}`)));
      let otSaved = 0;
      const otFailed = [];
      for (let at = 0; at < otItems.length; at += 1000) {
        const items = otItems.slice(at, at + 1000).map(({ employeeId, days }) => ({ employeeId, days }));
        const { data } = await api.put("/attendance-marks/ot/bulk", { month, items });
        otSaved += data.saved;
        otFailed.push(...data.failed);
      }
      plan.problems.unshift(...otFailed.map((f) => `${f.employeeId}, OT: ${f.message}`));
      setUploadNote({
        text: `${saved} mark${saved === 1 ? "" : "s"}${otItems.length ? ` and OT days of ${otSaved} employee${otSaved === 1 ? "" : "s"}` : ""} saved for ${label}${failed.length ? `, ${failed.length} not saved` : ""}. Open Month summary for the month's calculation.`,
        problems: [...failed.map((f) => `${f.employeeId}, ${displayFromIso(f.date)}, ${f.mark}: ${f.message}`), ...plan.problems]
      });
    } catch (err) {
      setMarksError(`Upload not finished: ${err.response?.data?.message || err.message}`);
    } finally {
      setUploadBusy("");
      setMarksReload((n) => n + 1);
      setBalanceReload((n) => n + 1);
    }
  }
  async function setMonthClosed(close) {
    const label = monthLabel(periodMonth);
    const notOver = periodMonth >= isoOf(new Date()).slice(0, 7);
    const ok = await confirm(
      close
        ? {
            title: `Close ${label}?`,
            message: `Attendance marks, incentives, Add-ons and Less-ons for ${label} will be locked: nobody can change them until an admin reopens the month.${
              notOver ? ` ${label} is not over yet: days still to come will be locked too.` : ""
            }`,
            confirmLabel: "Close month"
          }
        : {
            title: `Reopen ${label}?`,
            message: `Attendance marks for ${label} can be changed again. Close it again once the changes are done.`,
            confirmLabel: "Reopen month"
          }
    );
    if (!ok) return;
    setClosing(true);
    setMarksError("");
    try {
      const { data } = await api.post(`/attendance-marks/months/${periodMonth}/${close ? "close" : "reopen"}`);
      setMonthState(data);
    } catch (err) {
      setMarksError(err.response?.data?.message || err.message);
    } finally {
      setClosing(false);
    }
  }

  // Month picked: day-by-day rows, or one summary line per employee.
  const [view, setView] = useState("days"); // "days" | "summary"
  const showSummary = Boolean(month) && view === "summary";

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
  useEffect(() => {
    let cancelled = false;
    api
      .get("/leave/balances", { params: { fy } })
      .then(({ data }) => !cancelled && setBalances(new Map((data.rows || []).map((r) => [String(r.employeeId), r.balances]))))
      .catch(() => !cancelled && setBalances(new Map()));
    return () => {
      cancelled = true;
    };
  }, [fy, leaveReload, balanceReload]);
  // Days left of a leave with a yearly limit; null when not known or no limit (LWP).
  const leftOf = useCallback((id, code) => balances.get(String(id).trim())?.[code]?.left ?? null, [balances]);
  const MARKS = useMemo(() => marksFrom(leaveTypes), [leaveTypes]);
  const markPay = useMemo(() => Object.fromEntries(MARKS.map((m) => [m.value, m.pay])), [MARKS]);
  // Pay of a Leave page leave (any type, also one not in use any more);
  // unknown: unpaid only for LWP.
  const payOfLeave = useCallback(
    (code) => leaveTypes.find((t) => t.code === code)?.payShare ?? (code === "LWP" ? 0 : 1),
    [leaveTypes]
  );
  // A paid leave this employee gets no days of (own 0, or a 0 default).
  const noDaysOf = useCallback(
    (id, mark) => mark.leave && mark.pay > 0 && (ownDays.get(`${id}|${mark.value}`) ?? mark.leave.yearlyDays) === 0,
    [ownDays]
  );
  // Rows get one click handler that never changes (so they are not all drawn
  // again); it runs the newest pickMark.
  const pickRef = useRef(pickMark);
  pickRef.current = pickMark;
  const onPick = useCallback((key, current, value) => pickRef.current(key, current, value), []);
  // What every row needs from the page.
  const ctx = useMemo(
    () => ({ MARKS, markPay, payOfLeave, noDaysOf, leftOf, fyLabel, closed, canMark, seeSalary, payOf, onPick }),
    [MARKS, markPay, payOfLeave, noDaysOf, leftOf, fyLabel, closed, canMark, seeSalary, payOf, onPick]
  );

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
    const silent = quiet.current;
    if (!silent) setLoading(true);
    quiet.current = false;
    const params = { view: "register", absent: "1", limit: 10000, ...(month ? { month } : { date }) };
    api
      .get("/attendance", { params })
      .then(({ data }) => {
        if (cancelled) return;
        const next = data.records || [];
        haveRows.current = next.length > 0;
        setRecords((previous) => (silent ? keepUnchanged(previous, next) : next));
      })
      .catch((err) => {
        if (cancelled) return;
        // A live refresh that fails (server restarting, slow database) keeps
        // the rows already on screen: showing the error instead took the
        // table away and, once the next refresh worked, put it back scrolled
        // to the top. The next live refresh or Refresh tries again.
        if (silent && haveRows.current) return;
        setError(err.response?.data?.message || err.message);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [date, month, reload]);

  // Monthly CTC and in hand (the salary split's, before income tax) per COSEC
  // ID and day: the pay in force on that day (payLookup), not today's.
  useEffect(() => {
    if (!seeSalary) return;
    api
      .get("/employees")
      .then(({ data }) => {
        const profiles = new Map();
        for (const p of data || []) {
          const id = String(p.initialsNo || p.employeeId || "").trim();
          if (id) profiles.set(id, p);
        }
        setPayOf(() => payLookup(profiles));
      })
      .catch(() => setPayOf(() => payLookup(new Map())));
  }, [seeSalary]);

  // New punches, leave or holidays saved: reload quietly with the same filters.
  useLive(["attendance", "leave", "holidays"], () => {
    quiet.current = true;
    setReload((n) => n + 1);
  });
  useLive(["leave"], () => setLeaveReload((n) => n + 1));

  // Worked out again only when the records or a filter change (not on every
  // mark picked or rows drawn).
  const rows = useMemo(
    () => records.map((doc) => ({ doc, kind: dayKindOf(doc), employeeStatus: employeeStatusOf(doc) })),
    [records]
  );
  const departments = useMemo(
    () => [...new Set([...records.map((d) => d.department), department].filter(Boolean))].sort(),
    [records, department]
  );
  const sections = useMemo(
    () =>
      [
        ...new Set(
          [...records.filter((d) => !department || d.department === department).map((d) => d.subDepartment), section].filter(Boolean)
        )
      ].sort(),
    [records, department, section]
  );
  // Distinct shifts across every employee shown (ignores the other filters, so
  // the chosen shift never vanishes); plus "No shift set" when some have none.
  const shiftOptions = useMemo(() => {
    const labels = new Set();
    let anyNone = false;
    for (const d of records) {
      const label = shiftLabelOf(d.shift);
      if (label) labels.add(label);
      else anyNone = true;
    }
    return { labels: [...labels].sort(), anyNone };
  }, [records]);
  // Search narrows the rows a moment after typing, so the box never lags.
  const q = useDeferredValue(search).trim().toLowerCase();
  // The filters above narrow the rows; the day counts below are for those.
  const inView = useMemo(
    () =>
      rows.filter(
        ({ doc, employeeStatus }) =>
          (!status || employeeStatus === status) &&
          (!department || doc.department === department) &&
          (!section || doc.subDepartment === section) &&
          (!shift || (shift === SHIFT_NONE ? !shiftLabelOf(doc.shift) : shiftLabelOf(doc.shift) === shift)) &&
          (!q || String(doc.ID).toLowerCase().includes(q) || String(doc.NAME || "").toLowerCase().includes(q))
      ),
    [rows, status, department, section, shift, q]
  );
  const kindCounts = useMemo(() => {
    const counts = {};
    for (const { kind } of inView) counts[kind] = (counts[kind] || 0) + 1;
    return counts;
  }, [inView]);
  const count = (kind) => kindCounts[kind] || 0;
  const shown = useMemo(() => (dayKind ? inView.filter((r) => r.kind === dayKind) : inView), [inView, dayKind]);
  // Day Salary total of every row shown (drawn or not yet), and the extra
  // days for weekly off / holiday worked.
  const { daySalaryTotal, extraDays } = useMemo(() => {
    let total = 0;
    let extra = 0;
    if (seeSalary) {
      for (const { doc, kind } of shown) {
        const day = daySalaryOf(doc, kind, marks[`${doc.ID}|${doc.Date}`], ctx);
        total += day?.amount || 0;
        extra += day?.extra || 0;
      }
    }
    return { daySalaryTotal: total, extraDays: extra };
  }, [seeSalary, shown, marks, ctx]);
  // Month summary: the filtered employees (not the Present / Absent ... buttons).
  const summary = useMemo(
    () =>
      showSummary
        ? monthSummary(inView, {
            markOf: (key, kind) => markShown(marks[key], kind),
            markPay,
            payOfLeave,
            payOf: seeSalary ? payOf : null,
            leaveCodes: MARKS.filter((m) => m.leave).map((m) => m.value),
            otAdded
          })
        : null,
    [showSummary, inView, marks, otAdded, markPay, payOfLeave, seeSalary, payOf, MARKS]
  );
  // Month summary's Incentive: HR types it per employee; saved at once
  // (PUT /attendance-marks/incentives), locked with the month. Loaded with the
  // month's Add-ons and Less-ons, which are set on their own page.
  const showIncentives = showSummary && seeSalary && Boolean(payOf);
  const [incentiveData, setIncentiveData] = useState(null); // { month, map: Map(id -> { amount, by }), adjust }
  const [incentiveSaving, setIncentiveSaving] = useState(0); // saves on the way
  useEffect(() => {
    if (!showIncentives) return undefined;
    let cancelled = false;
    Promise.all([api.get("/attendance-marks/incentives", { params: { month } }), api.get("/pay-components/amounts", { params: { month } })])
      .then(([{ data }, { data: amounts }]) => {
        if (!cancelled) setIncentiveData({ month: data.month, map: new Map(data.incentives.map((i) => [i.employeeId, i])), adjust: adjustmentsOf(amounts) });
      })
      .catch((err) => {
        if (cancelled) return;
        setIncentiveData(null);
        setMarksError(`Incentives, Add-ons and Less-ons not loaded, so Net salary is not shown: ${err.response?.data?.message || err.message}`);
      });
    return () => {
      cancelled = true;
    };
  }, [showIncentives, month, marksReload]);
  const incentives = showIncentives && incentiveData?.month === month ? incentiveData.map : null;
  const adjust = incentives ? incentiveData.adjust : null;
  // -> true when saved
  async function saveIncentive(employeeId, amount) {
    setIncentiveSaving((n) => n + 1);
    setMarksError("");
    try {
      const { data } = await api.put("/attendance-marks/incentives", { employeeId, month, amount });
      setIncentiveData((d) => (d?.month === month ? { ...d, map: new Map(d.map).set(employeeId, data) } : d));
      return true;
    } catch (err) {
      setMarksError(`Incentive not saved for ${employeeId}: ${err.response?.data?.message || err.message}`);
      if (err.response?.status === 409) setMarksReload((n) => n + 1); // month was closed meanwhile
      return false;
    } finally {
      setIncentiveSaving((n) => n - 1);
    }
  }
  // Month summary's Loan EMI and Net salary: this month's EMIs from Employee
  // Loan (utils/loanCut.js). HR may change an amount, then records them all.
  const showLoans = showSummary && seeSalary && Boolean(payOf) && can("loans.view");
  const [emiData, setEmiData] = useState(null); // { month, canRecord, rows }
  const [emiTyped, setEmiTyped] = useState({}); // loanId -> typed amount
  const [emiReload, setEmiReload] = useState(0);
  const [emiSaving, setEmiSaving] = useState(false);
  const [emiNote, setEmiNote] = useState("");
  useEffect(() => {
    setEmiTyped({});
    setEmiNote("");
  }, [month]);
  useEffect(() => {
    if (!showLoans) return undefined;
    let cancelled = false;
    api
      .get("/loans/emis", { params: { month } })
      .then(({ data }) => !cancelled && setEmiData(data))
      .catch((err) => {
        if (cancelled) return;
        setEmiData(null);
        setMarksError(`Loan EMIs not loaded, so Net salary is not shown: ${err.response?.data?.message || err.message}`);
      });
    return () => {
      cancelled = true;
    };
  }, [showLoans, month, emiReload]);
  useLive(["loans"], () => setEmiReload((n) => n + 1));
  const emis = showLoans && emiData?.month === month ? emiData.rows : null;
  const cuts = useMemo(() => (summary && emis && incentives ? loanCuts(summary.lines, emis, emiTyped, incentives, adjust) : null), [summary, emis, emiTyped, incentives, adjust]);
  const openCuts = cuts ? [...cuts.values()].flatMap((c) => c.loans).filter((l) => l.open) : [];
  const toRecord = openCuts.filter((l) => l.cut > 0);
  const canRecordEmis = Boolean(emis) && emiData.canRecord && can("loans.approve") && monthState?.month === month;
  async function recordMonthEmis() {
    const total = toRecord.reduce((sum, l) => sum + l.cut, 0);
    const label = monthLabel(month);
    const ok = await confirm({
      title: `Record ${toRecord.length} loan EMI${toRecord.length === 1 ? "" : "s"} for ${label}?`,
      message:
        `${rupees(total)} comes off the loan balances of the employees shown.` +
        (closed ? "" : ` ${label} is still open: if its marks or incentives change later, the salary changes but the recorded EMI does not. Close the month first to be safe.`),
      confirmLabel: "Record EMIs"
    });
    if (!ok) return;
    setEmiSaving(true);
    setMarksError("");
    setEmiNote("");
    try {
      const { data } = await api.post("/loans/emis", { month, rows: toRecord.map((l) => ({ loanId: l.loanId, amount: l.cut })) });
      setEmiTyped({});
      setEmiNote(`${data.saved} EMI${data.saved === 1 ? "" : "s"} recorded for ${label}: ${rupees(data.total)}.`);
      if (data.failed.length) setMarksError(`EMI not recorded: ${data.failed.map((f) => `${f.name || "unknown loan"} (${f.message})`).join("; ")}`);
    } catch (err) {
      setMarksError(`EMIs not recorded: ${err.response?.data?.message || err.message}`);
    } finally {
      setEmiSaving(false);
      setEmiReload((n) => n + 1);
    }
  }
  const markTitles = Object.fromEntries(MARKS.map((m) => [m.value, m.title]));

  // Rows drawn so far: STEP for each new filter, STEP more each time the
  // table is scrolled near its end (live reloads keep what is drawn).
  const drawKey = [date, month, department, section, shift, status, dayKind, q].join("|");
  const [draw, setDraw] = useState({ key: drawKey, count: STEP });
  const drawn = draw.key === drawKey ? draw.count : STEP;
  const moreRef = useRef(null);
  useEffect(() => {
    const el = moreRef.current;
    if (!el) return undefined;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setDraw({ key: drawKey, count: drawn + STEP }),
      { root: scrollParentOf(el), rootMargin: "800px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [drawKey, drawn, shown.length, loading, showSummary]);

  // The Date and Month boxes load once a whole date is typed (see useTypedValue).
  const [dateTyped, setDateTyped] = useTypedValue(
    date,
    (value) => {
      setDate(value);
      setMonth("");
    },
    wholeDate
  );
  const [monthTyped, setMonthTyped] = useTypedValue(
    month,
    (value) => {
      setMonth(value);
      // Month cleared: back to one day (today).
      setDate(value ? "" : isoOf(new Date()));
    },
    (value) => value === "" || wholeDate(value)
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Attendance Register</h1>
          <p className="page-subtitle">Every employee for the day, active or inactive: present, absent, on leave or off.</p>
        </div>
        <div className="page-header-actions">
          {closed
            ? isAdmin && (
                <button className="btn btn-ghost" onClick={() => setMonthClosed(false)} disabled={closing}>
                  Reopen {monthLabel(periodMonth)}
                </button>
              )
            : canClose &&
              monthState && (
                <button className="btn btn-ghost" onClick={() => setMonthClosed(true)} disabled={closing}>
                  Close {monthLabel(periodMonth)}
                </button>
              )}
          <button
            className="btn btn-primary"
            onClick={() => {
              setReload((n) => n + 1);
              setMarksReload((n) => n + 1);
              setEmiReload((n) => n + 1);
            }}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
      </div>

      {monthState && (
        <div className={`ar-month-state${closed ? " is-closed" : ""}`} role="status">
          <span className={`pill ${closed ? "pill-left" : "pill-good"}`}>{closed ? "Closed" : "Open"}</span>
          <span>
            {closed ? (
              <>
                <b>{monthLabel(periodMonth)}</b> closed{monthState.closedBy ? ` by ${monthState.closedBy}` : ""}
                {monthState.closedAt ? ` on ${when(monthState.closedAt)}` : ""}: marks are locked
                {isAdmin ? "." : ". Only an admin can reopen it."}
              </>
            ) : (
              <>
                <b>{monthLabel(periodMonth)}</b> is open: {canMark ? "marks you pick are saved at once" : "you can see marks but not change them"}.
                {monthState.reopenedBy ? ` Reopened by ${monthState.reopenedBy}${monthState.reopenedAt ? ` on ${when(monthState.reopenedAt)}` : ""}.` : ""}
              </>
            )}
          </span>
        </div>
      )}

      <div className="filters">
        <div className="field-group">
          <label htmlFor="ar-date">Date</label>
          <input
            id="ar-date"
            type="date"
            value={dateTyped}
            min="2000-01-01"
            aria-invalid={Boolean(dateTyped) && !wholeDate(dateTyped)}
            title={dateTyped && !wholeDate(dateTyped) ? "Type the whole year, e.g. 2026" : undefined}
            onChange={(e) => setDateTyped(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label htmlFor="ar-month">Month</label>
          <input
            id="ar-month"
            type="month"
            value={monthTyped}
            min="2000-01"
            aria-invalid={Boolean(monthTyped) && !wholeDate(monthTyped)}
            title={monthTyped && !wholeDate(monthTyped) ? "Type the whole year, e.g. 2026" : undefined}
            onChange={(e) => setMonthTyped(e.target.value)}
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
          <label htmlFor="ar-shift">Shift</label>
          <select id="ar-shift" value={shift} onChange={(e) => setShift(e.target.value)}>
            <option value="">All shifts</option>
            {shiftOptions.labels.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
            {shiftOptions.anyNone && <option value={SHIFT_NONE}>No shift set</option>}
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

      {month && (
        <div className="ar-view-bar">
          <div className="segmented" role="group" aria-label="View">
            <button type="button" className={view === "days" ? "active" : undefined} aria-pressed={view === "days"} onClick={() => setView("days")}>
              Day by day
            </button>
            <button type="button" className={view === "summary" ? "active" : undefined} aria-pressed={view === "summary"} onClick={() => setView("summary")}>
              Month summary
            </button>
          </div>
          <div className="ar-export-buttons">
            {canRecordEmis && toRecord.length > 0 && (
              <button type="button" className="btn btn-primary" disabled={emiSaving || incentiveSaving > 0 || openCuts.some((l) => l.bad)} onClick={recordMonthEmis}>
                {emiSaving ? "Saving…" : `Record ${toRecord.length} loan EMI${toRecord.length === 1 ? "" : "s"}`}
              </button>
            )}
            {showSummary && can("attendance.export") && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={!summary?.lines.length || (showIncentives && !incentives) || incentiveSaving > 0 || (showLoans && !cuts) || openCuts.some((l) => l.bad)}
                onClick={() => exportMonthSummary(summary, month, { withSalary: seeSalary && Boolean(payOf), closed: monthState, cuts, incentives, adjust })}
              >
                Export to Excel
              </button>
            )}
            {can("attendance.export") && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={sheetBusy || !inView.length}
                title="Day-by-day sheet (PR / P/2 / OT / WO / PH / AB / PL) with month totals, like the printed attendance sheet"
                onClick={downloadMonthSheet}
              >
                {sheetBusy ? "Preparing…" : "Download month sheet"}
              </button>
            )}
            {canMark && !closed && (
              <>
                <input
                  ref={uploadInput}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = ""; // the same file can be picked again
                    uploadMonthSheet(file);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={Boolean(uploadBusy) || loading || !rows.length || monthState?.month !== month}
                  title="Fill the downloaded month sheet in Excel (PR, P/2, OT, AB, PL, SL per day, or the number of OT days in the OT column) and upload it: every changed day is saved as a mark"
                  onClick={() => uploadInput.current?.click()}
                >
                  {uploadBusy || "Upload month sheet"}
                </button>
                {seeSalary && (
                  <>
                    <input
                      ref={incentiveInput}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      hidden
                      aria-label="Incentive sheet"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        uploadIncentives(file);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={Boolean(incentiveBusy) || Boolean(uploadBusy) || loading || !rows.length}
                      title="Fill the INCENTIVE column of the downloaded month sheet and upload it: only incentives are saved, attendance is not changed"
                      onClick={() => incentiveInput.current?.click()}
                    >
                      {incentiveBusy || "Upload incentives"}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {!loading && !error && records.length > 0 && !showSummary && (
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
      {marksError && (
        <div className="error-banner" role="alert">
          <span>{marksError}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMarksError("")}>
            Dismiss
          </button>
        </div>
      )}
      {uploadNote && (
        <div className="ar-month-state ar-upload-note" role="status">
          <div>
            <b>{uploadNote.text}</b>
            {uploadNote.problems.length > 0 && (
              <ul>
                {uploadNote.problems.slice(0, 12).map((line) => (
                  <li key={line}>{line}</li>
                ))}
                {uploadNote.problems.length > 12 && <li>and {uploadNote.problems.length - 12} more</li>}
              </ul>
            )}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setUploadNote(null)}>
            Dismiss
          </button>
        </div>
      )}
      {loading && <Loader text="Loading attendance…" />}

      {!loading && !error && (showSummary ? inView : shown).length === 0 && (
        <div className="card">
          <p className="state-panel">{records.length ? "No employees match these filters." : "No employees for this day."}</p>
        </div>
      )}

      {!loading && !error && showSummary && inView.length > 0 && (
        <>
          <p className="ar-note">
            One line per employee for {monthLabel(month)}{periodMonth === isoOf(new Date()).slice(0, 7) ? ", up to today" : ""}. Saved marks count;
            a day nobody marked counts by its automatic mark (punch = P, no punch = A, Leave page leave, weekly off, holiday).
            Department, Section, Status and Search narrow it.
          </p>
          <MonthSummary
            summary={summary}
            titles={markTitles}
            seeSalary={seeSalary && Boolean(payOf)}
            incentives={incentives}
            adjust={adjust}
            onIncentive={saveIncentive}
            canIncentive={canMark && !closed && monthState?.month === month}
            cuts={cuts}
            emis={emis || []}
            typed={emiTyped}
            onType={(loanId, value) => setEmiTyped((old) => ({ ...old, [loanId]: value }))}
            canType={canRecordEmis && !emiSaving}
          />
          {emiNote && (
            <p className="ar-note" role="status">
              {emiNote}
            </p>
          )}
        </>
      )}

      {!loading && !error && !showSummary && shown.length > 0 && (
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
          No punch (and not on leave, weekly off or holiday) = A, picked for you. A leave mark (PL, CL …) takes 1 day from that
          employee&apos;s leave for {fyLabel}; hover it for days left.{" "}
          {closed
            ? "This month is closed: marks are locked."
            : canMark
              ? "A mark you pick is saved at once; click the picked mark again to clear it."
              : "Your role may see marks but not change them (Roles & Permissions: Pick and save attendance marks)."}
          {month ? " Month summary (above) adds the month up per employee." : ""}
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
                  <th className="col-action" title="Pick the day's mark: saved at once. Click the picked mark again to clear it.">Attendance Mark</th>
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
                        title="Monthly in hand (salary split: gross − PF, ESIC, PT; before income tax) ÷ days in the month, Sundays included (30 for November). The pay in force on the row's day: a salary revision or increment counts from its effective date."
                      >
                        In Hand / Day
                      </th>
                      <th className="col-day-amount" title="Monthly CTC ÷ days in the month, Sundays included (30 for November). From the employee master: the CTC in force on the row's day (a raise counts from its effective date).">
                        CTC / Day
                      </th>
                      <th
                        className="col-day-amount"
                        title={`In Hand / Day × what the mark pays: ${MARKS.map((m) => `${m.value} ${shareText(m.pay)}`).join(" · ")} (leave pay from Leave > Leave Types). No mark: punch day = P, weekly off and holiday paid, Leave page leave as its type pays. Worked on the weekly off or a holiday: 1 + 1 extra day (H/D: 1 + ½). Extra days are paid without PF and ESIC cut.`}
                      >
                        Day Salary
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, drawn).map(({ doc, kind, employeeStatus }) => {
                  const key = `${doc.ID}|${doc.Date}`;
                  return (
                    <RegisterRow
                      key={key}
                      doc={doc}
                      kind={kind}
                      employeeStatus={employeeStatus}
                      saved={marks[key]}
                      busy={saving.has(key)}
                      ctx={ctx}
                    />
                  );
                })}
              </tbody>
              {seeSalary && payOf && (
                <tfoot>
                  <tr className="ar-total-row">
                    <td colSpan={14}>
                      Day Salary total, {shown.length} {shown.length === 1 ? "row" : "rows"} shown
                      {extraDays ? `, incl. ${shareText(extraDays)} extra ${extraDays > 1 ? "days" : "day"} for weekly off / holiday worked and OT` : ""}
                      {month ? "" : " (pick a Month and one employee for a month's total)"}
                    </td>
                    <td className="col-day-amount">{rupees(daySalaryTotal)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
            {drawn < shown.length && (
              <p ref={moreRef} className="ar-more" role="status">
                Showing {drawn.toLocaleString("en-IN")} of {shown.length.toLocaleString("en-IN")} rows · more appear as you scroll
              </p>
            )}
          </div>
        </div>
        </>
      )}
    </div>
  );
}
