import { useEffect, useMemo, useState } from "react";
import api, { clearApiCache } from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import { useLive } from "../api/live";
import { useConfirm } from "../components/ConfirmDialog";
import Loader from "../components/Loader";
import { BankFile, Payments, SaveSalary } from "../components/SalaryPayment";
import { dayKindOf, displayFromIso, employeeStatusOf, isoOf, marksFrom, monthLabel, monthSummary, rupees, shareText } from "../utils/attendanceMarks";
import { loanCuts } from "../utils/loanCut";
import { adjustmentsOf } from "../utils/payAdjust";
import { columnsFor, exportMonthlySalary, payStateOf, salaryRows, savedComponents, savedRows } from "../utils/monthlySalary";
import { markShown, payLookup } from "../utils/payLookup";

// Payroll > Monthly Salary: pick a month and see every employee's salary, from
// basic to net, worked out in HRMS from the Attendance Register (no BC365).
// Once the month is closed, "Save salary" keeps these figures (server/salary):
// from then on the page shows what was saved, whatever changes later, and the
// HDFC bank file and Paid / Failed work on it (components/SalaryPayment.jsx).
// Nothing else is changed here: marks and incentives are set in Attendance Register,
// Add-ons and Less-ons on their own page, loans in Employee Loan. Click an employee for the full working.
const thisMonth = () => isoOf(new Date()).slice(0, 7);
const wholeMonth = (value) => /^\d{4}-\d{2}$/.test(value) && Number(value.slice(0, 4)) >= 2000;
const days = (n) => (n ? shareText(Math.round(n * 2) / 2) : "0");

const PAY_STATES = ["To pay", "Paid", "Failed", "Nothing to pay"];
const PAY_PILL = { Paid: "pill-good", Failed: "pill-left", "To pay": "pill-accent", "Nothing to pay": "pill-muted" };

// What a month's salary is worked out from.
// A failed part stops the page: a salary missing its loan or incentive would look right but be wrong.
async function loadParts(month, withLoans) {
  const get = (url, params) => api.get(url, { params }).then((res) => res.data);
  const [attendance, marks, leave, employees, incentives, adjust, emis] = await Promise.all([
    get("/attendance", { view: "register", absent: "1", limit: 10000, month }),
    get("/attendance-marks", { month }),
    get("/leave/types"),
    get("/employees"),
    get("/attendance-marks/incentives", { month }),
    get("/pay-components/amounts", { month }),
    withLoans ? get("/loans/emis", { month }) : null
  ]);
  return { attendance, marks, leave, employees, incentives, adjust, emis };
}

// loadParts() -> one row per employee (utils/monthlySalary.js salaryRows).
function workOut(data) {
  const profiles = new Map();
  for (const p of data.employees || []) {
    const id = String(p.initialsNo || p.employeeId || "").trim();
    if (id) profiles.set(id, p);
  }
  const saved = {};
  for (const m of data.marks.marks || []) saved[`${m.employeeId}|${displayFromIso(m.date)}`] = m;
  const types = data.leave.types || [];
  const { lines } = monthSummary(
    (data.attendance.records || []).map((doc) => ({ doc, kind: dayKindOf(doc), employeeStatus: employeeStatusOf(doc) })),
    {
      markOf: (key, kind) => markShown(saved[key], kind),
      markPay: Object.fromEntries(marksFrom(types).map((m) => [m.value, m.pay])),
      payOfLeave: (code) => types.find((t) => t.code === code)?.payShare ?? (code === "LWP" ? 0 : 1),
      payOf: payLookup(profiles),
      otAdded: new Map((data.marks.ot || []).map((o) => [o.employeeId, o.days]))
    }
  );
  const incentives = new Map(data.incentives.incentives.map((i) => [i.employeeId, i]));
  const adjust = adjustmentsOf(data.adjust);
  return salaryRows(lines, { incentives, profiles, adjust, cuts: data.emis ? loanCuts(lines, data.emis.rows, {}, incentives, adjust) : null });
}

export default function MonthlySalary({ onNavigate }) {
  const { can, user } = useAuth();
  const withLoans = can("loans.view");
  const [month, setMonth] = useState(thisMonth);
  const [typed, setTyped] = useState(month);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState("");
  const [payState, setPayState] = useState("");
  const [dialog, setDialog] = useState(""); // "", "save", "bank" or "payments"
  const [notice, setNotice] = useState("");
  const confirm = useConfirm();
  const isAdmin = user?.role === "admin";
  const canPay = can("payroll.pay") && withLoans;

  // The saved salary when there is one, else worked out now.
  useEffect(() => {
    let cancelled = false;
    setError("");
    api
      .get(`/salary/${month}`)
      .then(async ({ data: { saved } }) => ({ month, saved, ...(saved ? {} : await loadParts(month, withLoans)) }))
      .then((loaded) => !cancelled && setData(loaded))
      .catch((err) => !cancelled && setError(err.response?.data?.message || err.message));
    return () => {
      cancelled = true;
    };
  }, [month, reload, withLoans]);
  useLive(["attendance", "marks", "leave", "holidays", "employees", "loans", "salary"], () => setReload((n) => n + 1));

  const ready = data?.month === month ? data : null;
  const saved = ready?.saved || null;
  const all = useMemo(() => (!ready ? [] : ready.saved ? savedRows(ready.saved.rows) : workOut(ready)), [ready]);

  const q = search.trim().toLowerCase();
  const rows = all.filter(
    (r) =>
      (!department || r.department === department) &&
      (!status || r.status === status) &&
      (!saved || !payState || payStateOf(r) === payState) &&
      (!q || [r.id, r.code, r.name].some((v) => String(v).toLowerCase().includes(q)))
  );
  const departments = [...new Set(all.map((r) => r.department).filter(Boolean))].sort();
  const columns = columnsFor(all, withLoans, saved ? savedComponents(all) : ready?.adjust.components);
  const short = rows.filter((r) => r.lessonShort);
  const unknown = rows.filter((r) => !r.known).length;
  const closed = Boolean(saved || ready?.marks.month?.closed);
  const open = openId ? all.find((r) => r.id === openId) : null;
  const countOf = (state) => all.filter((r) => payStateOf(r) === state).length;
  const lastDay = month === thisMonth() && isoOf(new Date(Date.now() + 86400000)).slice(0, 7) !== month;
  const saveBlocked = !closed
    ? "Close the month in Attendance Register first"
    : month === thisMonth() && !lastDay
      ? "The month is not over yet"
      : "";

  // Another month, or a dialog's save: what the server answered is shown at once.
  const showSaved = (answer, message) => {
    setData({ month: answer.month, saved: answer.saved });
    setNotice(message);
  };
  // The figures as they are this moment, not when the page was opened.
  const freshRows = async () => {
    clearApiCache();
    return workOut(await loadParts(month, withLoans));
  };

  async function removeSaved() {
    const made = saved.files.length;
    const ok = await confirm({
      title: `Delete the saved salary of ${monthLabel(month)}?`,
      message: `${made ? `A bank file was already made ${made === 1 ? "once" : `${made} times`}: if it was uploaded to HDFC, do not delete, mark the payments instead. ` : ""}The salary will be worked out again from attendance, and can then be saved again.`,
      confirmLabel: "Delete saved salary",
      danger: true
    });
    if (!ok) return;
    try {
      await api.delete(`/salary/${month}`);
      setNotice(`Saved salary of ${monthLabel(month)} deleted.`);
    } catch (err) {
      setNotice(`Not deleted: ${err.response?.data?.message || err.message}`);
    }
    setData(null);
    setReload((n) => n + 1);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Monthly Salary</h1>
          <p className="page-subtitle">Every employee&apos;s salary for the month, from basic to net. Click an employee for the full working.</p>
        </div>
        <div className="page-header-actions">
          {can("attendance.export") && (
            <button type="button" className="btn btn-primary" disabled={!rows.length || Boolean(error)} onClick={() => exportMonthlySalary(rows, columns, month, closed, Boolean(saved))}>
              Export to Excel
            </button>
          )}
          {canPay && ready && !error && !saved && (
            <button type="button" className="btn btn-primary" disabled={!all.length || Boolean(saveBlocked)} title={saveBlocked || undefined} onClick={() => setDialog("save")}>
              Save salary
            </button>
          )}
          {canPay && saved && !error && (
            <>
              <button type="button" className="btn btn-primary" onClick={() => setDialog("bank")}>
                HDFC bank file
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setDialog("payments")}>
                Mark Paid / Failed
              </button>
            </>
          )}
        </div>
      </div>

      <div className="filters">
        <div className="field-group">
          <label htmlFor="ms-month">Month</label>
          <input
            id="ms-month"
            type="month"
            min="2000-01"
            max={thisMonth()}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              if (wholeMonth(e.target.value) && e.target.value <= thisMonth()) {
                setMonth(e.target.value);
                setNotice("");
              }
            }}
            onBlur={() => setTyped(month)}
          />
        </div>
        <div className="field-group">
          <label htmlFor="ms-department">Department</label>
          <select id="ms-department" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">All departments</option>
            {departments.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor="ms-status">Status</label>
          <select id="ms-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Active and inactive</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>
        {saved && withLoans && (
          <div className="field-group">
            <label htmlFor="ms-payment">Payment</label>
            <select id="ms-payment" value={payState} onChange={(e) => setPayState(e.target.value)}>
              <option value="">All payments</option>
              {PAY_STATES.map((state) => (
                <option key={state} value={state}>
                  {state} ({countOf(state)})
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field-group">
          <label htmlFor="ms-search">Search Employee</label>
          <input id="ms-search" type="search" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>Salary not loaded: {error}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReload((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {notice && (
        <div className="detail-banner" role="status">
          <span>{notice}</span>
        </div>
      )}
      {!ready && !error && <Loader text={`Working out ${monthLabel(month)}…`} />}

      {ready && !error && (
        <>
          <p className="ar-note">
            {saved
              ? `Saved${saved.savedBy ? ` by ${saved.savedBy}` : ""} on ${new Date(saved.savedAt).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}. These figures stay as they are, whatever changes later.${withLoans ? ` Paid ${countOf("Paid")}, to pay ${countOf("To pay")}, failed ${countOf("Failed")}.` : ""}`
              : closed ? `${monthLabel(month)} is closed: attendance, incentives, Add-ons and Less-ons are final. The salary is not saved yet.` : `${monthLabel(month)} is open${month === thisMonth() ? " and counted up to today" : ""}: these figures can still change.`}
            {unknown ? ` ${unknown} without a salary on the employee master ${unknown === 1 ? "shows" : "show"} –.` : ""}
            {withLoans ? "" : " Your role cannot see loans, so Loan EMI and Net salary are not shown."}
            {!saved && canPay && saveBlocked ? ` Save salary: ${saveBlocked.charAt(0).toLowerCase()}${saveBlocked.slice(1)}.` : ""}
            {saved && isAdmin && countOf("Paid") === 0 && (
              <>
                {" "}
                <button type="button" className="loan-link" onClick={removeSaved}>
                  Delete saved salary
                </button>
              </>
            )}
          </p>
          {short.length > 0 && (
            <div className="error-banner" role="alert">
              <span>
                Less-on is more than the salary, so only part of it is deducted:{" "}
                {short.map((r) => `${r.name || r.id} (${rupees(r.lessonShort)} left over)`).join(", ")}. The left-over amount is not carried to the next month by itself: add it there.
              </span>
            </div>
          )}
          <div className="card emp-list-card">
            {rows.length === 0 ? (
              <p className="state-panel">No employees match.</p>
            ) : (
              <div className="table-scroll emp-list-scroll">
                <table className="people-table emp-list-table loan-table">
                  <thead>
                    <tr>
                      <th>Emp ID</th>
                      <th>Name</th>
                      <th>Department</th>
                      <th className="loan-num">Paid days</th>
                      {saved && withLoans && <th>Payment</th>}
                      {columns.map((c) => (
                        <th key={c.key} className="loan-num" title={c.title}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span className="loan-who">
                            {r.code || r.id}
                            {r.code && r.code !== r.id && <small>{r.id}</small>}
                          </span>
                        </td>
                        <td>
                          <button type="button" className="loan-link" onClick={() => setOpenId(r.id)}>
                            {r.name || r.id}
                          </button>
                          {r.status === "Inactive" && <small className="loan-asked">Left</small>}
                        </td>
                        <td>{r.department || "–"}</td>
                        <td className="loan-num">{days(r.paid)}</td>
                        {saved && withLoans && (
                          <td title={r.payment.reason || r.payment.ref || undefined}>
                            <span className={`pill ${PAY_PILL[payStateOf(r)]}`}>{payStateOf(r)}</span>
                            {r.payment.date && <small className="loan-asked">{displayFromIso(r.payment.date)}</small>}
                          </td>
                        )}
                        {columns.map((c) => (
                          <td key={c.key} className="loan-num">
                            {c.strong ? <b>{amountText(r, c.key)}</b> : amountText(r, c.key)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={saved && withLoans ? 5 : 4}>
                        <b>
                          Total, {rows.length} {rows.length === 1 ? "employee" : "employees"}
                        </b>
                      </td>
                      {columns.map((c) => (
                        <td key={c.key} className="loan-num">
                          <b>{rupees(rows.reduce((sum, r) => sum + (r[c.key] || 0), 0))}</b>
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}
      {dialog === "save" && ready && !saved && <SaveSalary month={month} shown={all} freshRows={freshRows} onSaved={showSaved} onClose={() => setDialog("")} />}
      {dialog === "bank" && saved && <BankFile rows={rows} all={all.length} month={month} files={saved.files} onSaved={showSaved} onClose={() => setDialog("")} />}
      {dialog === "payments" && saved && <Payments rows={all} month={month} isAdmin={isAdmin} onSaved={showSaved} onClose={() => setDialog("")} />}
      {open && <SalaryDetail row={open} month={month} withLoans={withLoans} onClose={() => setOpenId("")} onNavigate={onNavigate} />}
    </div>
  );
}

const amountText = (r, key) => (r[key] ? rupees(r[key]) : "–");

// One employee: the days, what was earned, what was cut, and the net.
function SalaryDetail({ row, month, withLoans, onClose, onNavigate }) {
  const { line } = row;
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const NAMES = { P: "Present", "H/D": "Half days", OT: "OT days", A: "Absent", WO: "Weekly off", HO: "Holiday" };
  const counts = [
    ...Object.entries(line.counts).filter(([, n]) => n).map(([code, n]) => [NAMES[code] || code, n]),
    ...(line.otAdded ? [["OT days (month sheet)", line.otAdded]] : []),
    ...(line.offWorked ? [["Off day worked", line.offWorked]] : []),
    ["Paid days", line.paid]
  ];
  const normal = line.paid - line.extra;
  const earned = [
    ["Basic", row.basic],
    ["HRA", row.hra],
    ["Special allowance", row.special],
    ["Statutory bonus", row.bonus],
    ["Other", row.other],
    [`OT / extra days (${days(line.extra)})`, row.ot],
    ["Incentive", row.incentive],
    ...row.addons.map((a) => [a.name, a.amount])
  ];
  const cut = [
    ["PF", row.pf],
    ["ESIC", row.esic],
    ["Professional Tax", row.pt],
    ...row.lessons.map((l) => [l.cut < l.amount ? `${l.name} (of ${rupees(l.amount)})` : l.name, l.cut]),
    ...(withLoans ? [["Loan EMI", row.loan]] : [])
  ];
  const waiting = row.loans.some((l) => l.open && l.cut);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-card dept-modal loan-detail" role="dialog" aria-modal="true" aria-labelledby="sd-title">
        <div className="loan-detail-head">
          <div>
            <h2 id="sd-title">{row.name || row.id}</h2>
            <p>{[row.code, row.id !== row.code && `ID ${row.id}`, row.department, monthLabel(month)].filter(Boolean).join(" · ")}</p>
          </div>
          {row.net !== null && (
            <dl className="loan-facts">
              <div className="is-main">
                <dt>Net salary</dt>
                <dd>{rupees(row.net)}</dd>
              </div>
            </dl>
          )}
        </div>
        <div className="loan-detail-body">
          <dl className="loan-facts">
            {counts.map(([label, n]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{days(n)}</dd>
              </div>
            ))}
          </dl>
          {row.known ? (
            <>
              <p className="loan-detail-note">
                In hand for a full month {rupees(line.inHand)}. Basic, HRA, bonus, PF and ESIC below are for {days(normal)} normal paid days; OT, incentive and Add-ons have no PF or ESIC cut.
                {line.inHandBefore ? ` The pay changed this month (in hand was ${rupees(line.inHandBefore)}); each day counts at its own day's pay.` : ""}
              </p>
              <table className="people-table loan-table salary-parts">
                <tbody>
                  <Part title="Earned" items={earned} total={row.gross} totalLabel="Gross" />
                  <Part title="Deducted" items={cut} total={row.deductions} totalLabel="Total deducted" />
                  {row.net !== null && (
                    <tr>
                      <td>
                        <b>Net salary</b>
                      </td>
                      <td className="loan-num">
                        <b>{rupees(row.net)}</b>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {row.payment && row.net !== null && (
                <p className="loan-detail-note">
                  Payment: {payStateOf(row)}
                  {row.payment.status === "Paid" ? ` on ${displayFromIso(row.payment.date)}${row.payment.ref ? `, reference ${row.payment.ref}` : ""}` : ""}
                  {row.payment.reason ? `, ${row.payment.reason}` : ""}. Account {row.bank.accountNo || "–"}, IFSC {row.bank.ifscCode || "–"}.
                </p>
              )}
              {waiting && <p className="loan-detail-note">The loan EMI is not recorded yet: record it in Attendance Register &gt; Month summary.</p>}
            </>
          ) : (
            <p className="loan-detail-note">No salary on the employee master, so nothing can be worked out. Add the CTC in All Employees.</p>
          )}
        </div>
        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={() => onNavigate("attendanceRegister")}>
            Open Attendance Register
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function Part({ title, items, total, totalLabel }) {
  const shown = items.filter(([, amount]) => amount);
  return (
    <>
      <tr>
        <th colSpan={2} scope="colgroup">
          {title}
        </th>
      </tr>
      {shown.map(([label, amount]) => (
        <tr key={label}>
          <td>{label}</td>
          <td className="loan-num">{rupees(amount)}</td>
        </tr>
      ))}
      <tr>
        <td>
          <b>{totalLabel}</b>
        </td>
        <td className="loan-num">
          <b>{rupees(total)}</b>
        </td>
      </tr>
    </>
  );
}
