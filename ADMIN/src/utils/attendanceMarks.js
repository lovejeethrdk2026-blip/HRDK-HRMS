import { punchCount } from "./attendanceStats";

// Attendance Register day rules, shared by the day-by-day table and the Month
// summary (pages/AttendanceRegister.jsx, components/MonthSummary.jsx).

const pad = (n) => String(n).padStart(2, "0");
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// "DD-MM-YYYY" <-> "YYYY-MM-DD"
export const isoFromDisplay = (display) => display.split("-").reverse().join("-");
export const displayFromIso = (iso) => iso.split("-").reverse().join("-");
// "2026-11" -> "November 2026"
export const monthLabel = (month) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" });
};

// The day's attendance. Punches win: someone who worked on a weekly off or a
// holiday is Present.
export const DAY_KINDS = ["Present", "Absent", "Leave", "Weekly off", "Holiday"];
export function dayKindOf(doc) {
  if (punchCount(doc)) return "Present";
  if (doc.leave) return "Leave";
  if (doc.holidayName) return "Holiday";
  if (doc.weeklyOff) return "Weekly off";
  return "Absent";
}
// The server marks a left employee "Left"; shown here as Inactive.
export const employeeStatusOf = (doc) => (doc.status === "Left" ? "Inactive" : "Active");

// Attendance Mark buttons, one row each: P, H/D, OT and A always, then every leave
// type in use with "Attendance Register" ticked (Leave > Leave Types). `pay` =
// share of the day's salary (a leave's pay setting).
// H/D = half day (HR: "HL is HD", so no separate HL mark, 2026-11-30).
// OT = overtime day: present and paid double, 1 + 1 extra day (HR, 2026-12-26).
export const FIXED_MARKS = [
  { value: "P", title: "Present", className: "mark-btn-p", pay: 1 },
  { value: "H/D", title: "Half day", className: "mark-btn-hd", pay: 0.5 },
  { value: "OT", title: "Overtime (double pay)", className: "mark-btn-ot", pay: 2 },
  { value: "A", title: "Absent", className: "mark-btn-a", pay: 0 }
];
// PL, ML and CL keep their colours; other leave takes the next spare one.
// SL took over from ML (2026-12-26), so it wears ML's colour.
const LEAVE_COLOURS = { PL: "mark-btn-pl", ML: "mark-btn-ml", SL: "mark-btn-ml", CL: "mark-btn-cl" };
const SPARE_COLOURS = ["mark-btn-x1", "mark-btn-x2", "mark-btn-x3", "mark-btn-x4"];
export function marksFrom(types) {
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
export const dotClass = (mark) => mark.className.replace("mark-btn-", "ar-dot-");

// Days in the month of a "DD-MM-YYYY" date, Sundays included (30 for November).
export const daysInMonthOf = (display) => {
  const [, m, y] = display.split("-").map(Number);
  return new Date(y, m, 0).getDate();
};
// Weekday of a "DD-MM-YYYY" date: "Sunday", "Monday", ...
const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekdayOf = (display) => {
  const [d, m, y] = display.split("-").map(Number);
  return WEEK_DAYS[new Date(y, m - 1, d).getDay()];
};
export const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Pay of one day. pay: { inHand, extraBase } a month; share: paidShareOf().
// Normal days are paid from the in hand (PF and ESIC already cut). Extra days
// (OT, weekly off / holiday worked) are paid from extraBase, the in hand with
// the employee's PF and ESIC added back: neither is cut on them (HR, 2026-12-28).
export function dayAmount(pay, share, days) {
  const extra = share.extra || 0;
  const extraPay = ((pay.extraBase || pay.inHand) / days) * extra;
  return { amount: (pay.inHand / days) * (share.paid - extra) + extraPay, extraPay };
}

// 0.5 -> "½", 1.5 -> "1½", 2 -> "2".
export const shareText = (n) => (Number.isInteger(n) ? String(n) : `${Math.floor(n) || ""}½`);

// Day salary: In Hand / Day × the share of the day the mark pays.
// { label, paid, extra?, text? } for a row: the mark when there is one (its
// pay: markPay); else the day itself. Weekly off and holidays are paid (the
// month's day count includes Sundays); a punch day with no mark counts as P;
// Leave page leave pays as its leave type says (payOfLeave), half for a half day.
// Worked on the weekly off (the employee's own, Sunday by default) or a
// holiday: the off day stays paid and one day extra is added, ½ for H/D
// (HR, 2026-12-02). A mark of A or a leave there is paid as usual.
// OT: the day and one day extra (double pay); on a weekly off or holiday the
// off day stays paid and OT's two days are extra (1 + 2).
export function paidShareOf(mark, kind, doc, markPay, payOfLeave) {
  const offDay = doc.holidayName ? "Holiday" : doc.weeklyOff ? weekdayOf(doc.Date) : "";
  const worked = mark ? mark === "P" || mark === "H/D" || mark === "OT" : kind === "Present";
  if (offDay && worked) {
    const extra = mark === "OT" ? 2 : mark === "H/D" ? 0.5 : 1;
    return { label: `${offDay} worked${mark === "OT" ? " (OT)" : ""}`, paid: 1 + extra, extra, text: `${offDay} worked${mark === "OT" ? " on OT" : ""}: 1 + ${shareText(extra)} extra` };
  }
  if (mark === "OT") return { label: "OT", paid: 2, extra: 1, text: "OT: 1 + 1 extra (double pay)" };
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

// Month summary: one line per employee from the month's day rows.
//   rows: [{ doc, kind, employeeStatus }] (the register's, already filtered)
//   markOf(key, kind): the day's mark (saved, else automatic)
//   payOf(id, "DD-MM-YYYY"): { inHand, extraBase } a month on that day (the pay
//   in force then: a raise counts from its effective date), or undefined when
//   not known or not shown
//   otAdded: Map(id -> days) OT typed in the month sheet's OT column, on top
//   of the day marks: extra days at the month's last day's pay, no PF / ESIC cut
// -> { lines, codes } where each line is { id, name, department, section,
// status, days, counts: { P, "H/D", OT, A, CL, ..., WO, HO }, offWorked, otAdded, extra,
// paid, inHand, inHandBefore, amount, extraAmount, parts } and codes are the leave codes found,
// after the given ones (MARKS order). inHand is the month's last day's in
// hand; inHandBefore its first day's when the pay changed within the month
// (else 0). amount adds each day at its own day's pay (dayAmount); extraAmount
// is the extra days' part of it; parts is the rest split into basic, HRA, PF ...
export function monthSummary(rows, { markOf, markPay, payOfLeave, payOf, leaveCodes = [], otAdded = new Map() }) {
  const byId = new Map();
  const codes = new Set(leaveCodes);
  for (const { doc, kind, employeeStatus } of rows) {
    const id = String(doc.ID);
    let line = byId.get(id);
    if (!line) {
      line = {
        id,
        name: doc.NAME || "",
        department: doc.department || "",
        section: doc.subDepartment || "",
        status: employeeStatus,
        days: 0,
        counts: {},
        offWorked: 0,
        otAdded: 0,
        extra: 0,
        paid: 0,
        inHand: 0,
        inHandBefore: 0,
        amount: 0,
        extraAmount: 0,
        parts: {},
        firstDay: "",
        lastDay: ""
      };
      byId.set(id, line);
    }
    // This day's pay; the line keeps the month's first and last day's.
    const pay = payOf?.(id, doc.Date);
    const dayInHand = Number(pay?.inHand) || 0;
    const sortable = isoFromDisplay(doc.Date);
    if (!line.lastDay || sortable > line.lastDay) {
      line.lastDay = sortable;
      line.lastPay = pay;
      line.inHand = dayInHand;
    }
    if (!line.firstDay || sortable < line.firstDay) {
      line.firstDay = sortable;
      line.inHandBefore = dayInHand;
    }
    const mark = markOf(`${doc.ID}|${doc.Date}`, kind);
    const share = paidShareOf(mark, kind, doc, markPay, payOfLeave);
    let bucket;
    let units = 1;
    if (mark === "OT") bucket = "OT"; // an OT day, also on a weekly off / holiday
    else if (share.extra) bucket = "";
    else if (mark) bucket = mark;
    else if (kind === "Present") bucket = "P";
    else if (kind === "Weekly off") bucket = "WO";
    else if (kind === "Holiday") bucket = "HO";
    else if (kind === "Leave") {
      bucket = doc.leave?.type || "Leave";
      units = doc.leave?.half ? 0.5 : 1;
    } else bucket = "A"; // automatic A cleared by hand: no mark, unpaid
    if (bucket) line.counts[bucket] = (line.counts[bucket] || 0) + units;
    else line.offWorked += 1;
    if (bucket && !["P", "H/D", "OT", "A", "WO", "HO"].includes(bucket)) codes.add(bucket);
    line.days += 1;
    line.extra += share.extra || 0;
    line.paid += share.paid;
    if (dayInHand) {
      const { amount, extraPay } = dayAmount(pay, share, daysInMonthOf(doc.Date));
      line.amount += amount;
      line.extraAmount += extraPay;
      // The normal days' share of basic, HRA, PF, ... (Monthly Salary page).
      const normal = (share.paid - (share.extra || 0)) / daysInMonthOf(doc.Date);
      for (const [key, value] of Object.entries(pay.parts || {})) line.parts[key] = (line.parts[key] || 0) + value * normal;
    }
  }
  for (const line of byId.values()) {
    const added = otAdded.get(line.id) || 0;
    if (added) {
      line.otAdded = added;
      line.extra += added;
      line.paid += added;
      if (line.inHand) {
        const { amount, extraPay } = dayAmount(line.lastPay, { paid: added, extra: added }, daysInMonthOf(displayFromIso(line.lastDay)));
        line.amount += amount;
        line.extraAmount += extraPay;
      }
    }
    delete line.lastPay;
    if (line.inHandBefore === line.inHand) line.inHandBefore = 0;
    delete line.firstDay;
    delete line.lastDay;
  }
  const lines = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { lines, codes: [...codes] };
}
