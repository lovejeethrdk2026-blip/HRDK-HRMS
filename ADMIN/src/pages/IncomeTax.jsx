import { useEffect, useMemo, useState } from "react";
import api, { API_URL } from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useLive } from "../api/live";

// Payroll > Income Tax > TDS Working and Tax Declarations (view="declarations").
// TDS on salary, s.392 of the Income-tax Act 2025 (old s.192): for every
// employee the year's salary (BC365 up to the last posted month, the rest
// projected), the old and new regime side by side, TDS already deducted and
// what to deduct each month from now. Declarations (Form 12BB details,
// investments and proof checks) are entered here by HR. Server: server/tax
// (/api/tax); the Excel download is utils/tdsExcel.js.

const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rupees = (n) => `₹ ${money.format(Math.round(Number(n) || 0))}`;
const amt = (n) => (Number(n) ? money.format(Math.round(Number(n))) : "–");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthText = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : "–");
const when = (d) => (d ? new Date(d).toLocaleDateString("en-GB").replace(/\//g, "-") : "");
const STATUSES = ["Declared", "Submitted", "Verified", "Rejected"];
const STATUS_PILL = { Declared: "pill-muted", Submitted: "pill-warn", Verified: "pill-good", Rejected: "pill-left" };
const LEVEL_PILL = { error: "pill-left", warn: "pill-warn", info: "pill-muted" };

function currentFy() {
  const now = new Date(Date.now() + 5.5 * 3600000);
  const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}
function fyList() {
  const now = Number(currentFy().slice(0, 4));
  const out = [];
  for (let y = 2026; y <= Math.max(now + 1, 2026); y++) out.push(`${y}-${String((y + 1) % 100).padStart(2, "0")}`);
  return out;
}
const worst = (flags) => (flags.some((f) => f.level === "error") ? "error" : flags.some((f) => f.level === "warn") ? "warn" : flags.length ? "info" : "");

// ---------------------------------------------------------------------------
// One employee's full working: old vs new, salary month by month, TDS.

const LINES = [
  ["gross", "Gross salary (with previous employer, employer NPS)", "17(1)"],
  ["hraExempt", "Less: HRA exempt", "10(13A) / s.11"],
  ["standardDeduction", "Less: standard deduction", "16(ia) / s.19"],
  ["professionalTax", "Less: professional tax", "16(iii)"],
  ["salaryIncome", "Income from salary", ""],
  ["houseLoss", "Less: home loan interest (self-occupied)", "24(b) / s.22"],
  ["otherIncome", "Add: other income declared", "392(4)"],
  ["grossTotal", "Gross total income", ""],
  ["d:s80C", "80C + 80CCC + 80CCD(1), employee PF included", "s.123"],
  ["d:s80CCD1B", "80CCD(1B) own NPS", "s.124"],
  ["d:s80CCD2", "80CCD(2) employer NPS", "s.124"],
  ["d:s80D", "80D health insurance", "s.126"],
  ["d:other", "80DD, 80DDB, 80E, 80EEA, 80G, 80GG, 80TTA/B, 80U", ""],
  ["totalDeductions", "Total deductions", ""],
  ["taxable", "Taxable income (rounded to ₹10)", ""],
  ["slabTax", "Tax on slabs", ""],
  ["rebate", "Less: rebate", "87A / s.156"],
  ["surcharge", "Add: surcharge", ""],
  ["cess", "Add: health & education cess", ""],
  ["total", "Tax for the year", ""]
];
const OTHER_DED = ["s80DD", "s80DDB", "s80E", "s80EEA", "s80G", "s80GG", "s80TTA", "s80U"];
function lineValue(t, key) {
  if (key === "d:other") return OTHER_DED.reduce((s, k) => s + (t.deductions[k] || 0), 0);
  if (key.startsWith("d:")) return t.deductions[key.slice(2)] || 0;
  return t[key] || 0;
}

function WorkingDialog({ row, data, canEdit, onEdit, onClose }) {
  const { tax, tds, salary } = row;
  const fyMonths = useMemo(() => {
    const y = Number(data.fy.slice(0, 4));
    return Array.from({ length: 12 }, (_, i) => `${i < 9 ? y : y + 1}-${String(((i + 3) % 12) + 1).padStart(2, "0")}`);
  }, [data.fy]);
  const paid = Object.fromEntries(salary.monthly.map((m) => [m.month, m]));
  // Projected only in the last salary.monthsLeft months (a later joiner starts late).
  const projected = (m) => 12 - fyMonths.indexOf(m) <= salary.monthsLeft;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-card tax-modal" role="dialog" aria-modal="true" aria-labelledby="tw-title">
        <div className="tax-modal-head">
          <div>
            <h2 id="tw-title" className="dept-modal-title">
              {row.name}
            </h2>
            <p className="cp-note">
              ID {row.employeeId}
              {row.code ? ` · ${row.code}` : ""} · PAN {row.pan || "missing"} · {row.designation || "–"} · {row.department || "–"}
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="tax-modal-body">
          {row.flags.length > 0 && (
            <ul className="tax-flags">
              {row.flags.map((f, i) => (
                <li key={i} className={`tax-flag tax-flag-${f.level}`}>
                  {f.text}
                </li>
              ))}
            </ul>
          )}

          <div className="tax-tds-strip">
            <div>
              <span>Regime applied</span>
              <b>{row.applied === "old" ? "Old" : "New"}{row.declaration.regime ? "" : " (default)"}</b>
            </div>
            <div>
              <span>Tax to deduct this year</span>
              <b>{rupees(tds.required)}</b>
            </div>
            <div>
              <span>Deducted so far</span>
              <b>{rupees(tds.paid + tds.prevTds)}</b>
            </div>
            <div>
              <span>Remaining</span>
              <b>{rupees(tds.remaining)}</b>
            </div>
            <div className="tax-tds-main">
              <span>TDS a month{data.tdsMonth ? ` from ${monthText(data.tdsMonth)}` : ""}</span>
              <b>{rupees(tds.perMonth)}</b>
            </div>
          </div>

          <h3 className="tax-h3">Old vs new regime</h3>
          <div className="table-scroll">
            <table className="people-table tax-calc-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Section (1961 / 2025 Act)</th>
                  <th className="tax-num">Old regime</th>
                  <th className="tax-num">New regime</th>
                </tr>
              </thead>
              <tbody>
                {LINES.map(([key, label, law]) => {
                  const strong = ["salaryIncome", "grossTotal", "taxable", "total"].includes(key);
                  return (
                    <tr key={key} className={strong ? "tax-strong" : undefined}>
                      <td>{label}</td>
                      <td className="tax-law">{law}</td>
                      <td className={`tax-num${key === "total" && row.better === "old" ? " tax-better" : ""}`}>{amt(lineValue(tax.old, key))}</td>
                      <td className={`tax-num${key === "total" && row.better === "new" ? " tax-better" : ""}`}>{amt(lineValue(tax.new, key))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {tds.noPanFloor > 0 && <p className="cp-note">No valid PAN: TDS at least {data.rules.noPanRate}% of taxable income = {rupees(tds.noPanFloor)} (old s.206AA).</p>}

          <h3 className="tax-h3">Salary month by month</h3>
          <p className="cp-note">
            {salary.basis
              ? `Months after ${monthText(data.upto)} projected at ${rupees(salary.monthlyProjected)} a month (${salary.basis.from === "bc365" ? `BC365 ${monthText(salary.basis.month)}` : "HRMS salary split"}); overtime, bonus and incentive not projected.`
              : "Nothing projected."}
            {row.declaration.extraPay ? ` Expected bonus / incentive: ${rupees(row.declaration.extraPay)}.` : ""}
          </p>
          <div className="table-scroll">
            <table className="people-table tax-month-table">
              <thead>
                <tr>
                  <th />
                  {fyMonths.map((m) => (
                    <th key={m} className={`tax-num${m > (data.upto || "") ? " tax-proj" : ""}`}>
                      {MONTHS[Number(m.slice(5, 7)) - 1]}
                    </th>
                  ))}
                  <th className="tax-num">Year</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Gross</td>
                  {fyMonths.map((m) => (
                    <td key={m} className={`tax-num${m > (data.upto || "") ? " tax-proj" : ""}`}>
                      {m <= (data.upto || "") ? amt(paid[m]?.gross) : amt(projected(m) ? salary.monthlyProjected : 0)}
                    </td>
                  ))}
                  <td className="tax-num">
                    <b>{amt(salary.annual.gross)}</b>
                  </td>
                </tr>
                <tr>
                  <td>TDS</td>
                  {fyMonths.map((m) => (
                    <td key={m} className={`tax-num${m > (data.upto || "") ? " tax-proj" : ""}`}>
                      {m <= (data.upto || "") ? amt(paid[m]?.tds) : amt(projected(m) ? tds.perMonth : 0)}
                    </td>
                  ))}
                  <td className="tax-num">
                    <b>{amt(tds.paid + (salary.monthsLeft ? tds.perMonth * salary.monthsLeft : 0))}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3 className="tax-h3">Investments and proofs</h3>
          {row.declaration.items.length === 0 ? (
            <p className="cp-note">None declared.</p>
          ) : (
            <div className="table-scroll">
              <table className="people-table">
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Details</th>
                    <th className="tax-num">Declared</th>
                    <th className="tax-num">Proof</th>
                    <th>Status</th>
                    <th className="tax-num">Counted</th>
                  </tr>
                </thead>
                <tbody>
                  {row.declaration.items.map((it) => (
                    <tr key={it._id}>
                      <td>{data.sections.find((s) => s.key === it.section)?.old || it.section}</td>
                      <td>{it.item || "–"}</td>
                      <td className="tax-num">{amt(it.declared)}</td>
                      <td className="tax-num">{amt(it.proof)}</td>
                      <td>
                        <span className={`pill ${STATUS_PILL[it.status]}`}>{it.status}</span>
                      </td>
                      <td className="tax-num">{amt(it.counted)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={onEdit}>
              Edit declaration
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Declaration (Form 12BB details) for one employee, entered by HR.

// A proof the employee uploaded from the app is one of their documents.
const proofUrl = (code, documentId) => `${API_URL}/employees/${encodeURIComponent(code)}/documents/${documentId}`;
const isoToDmy = (iso) => (iso ? iso.split("-").reverse().join("-") : "");
const dmyToIso = (dmy) => (/^\d{2}-\d{2}-\d{4}$/.test(dmy || "") ? dmy.split("-").reverse().join("-") : "");
let nextKey = 1;

function DeclarationDialog({ row, data, onDone, onClose }) {
  const d = row.declaration;
  const [form, setForm] = useState(() => ({
    regime: d.regime,
    dob: dmyToIso(d.dob),
    metro: d.metro,
    parentsSenior: d.parentsSenior,
    landlordName: d.landlordName,
    landlordPan: d.landlordPan,
    prevName: d.prevEmployer.name,
    prevGross: d.prevEmployer.gross || "",
    prevPt: d.prevEmployer.pt || "",
    prevTds: d.prevEmployer.tds || "",
    otherIncome: d.otherIncome || "",
    extraPay: d.extraPay || "",
    remarks: d.remarks,
    locked: d.locked
  }));
  const [items, setItems] = useState(() => d.items.map((it) => ({ ...it, key: nextKey++ })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const setItem = (key, k, value) => setItems((list) => list.map((it) => (it.key === key ? { ...it, [k]: value } : it)));
  const sectionOf = Object.fromEntries(data.sections.map((s) => [s.key, s]));

  async function submit(e) {
    e.preventDefault();
    const bad = items.find((it) => (it.status === "Verified" || it.status === "Submitted") && !(Number(it.proof) > 0));
    if (bad) return setError(`${sectionOf[bad.section]?.old || "Item"}: enter the proof amount for a ${bad.status.toLowerCase()} proof`);
    const noReason = items.find((it) => it.status === "Rejected" && !String(it.note || "").trim());
    if (noReason) return setError(`${sectionOf[noReason.section]?.old || "Item"}: write in Note why the proof is rejected; the employee sees it in the app`);
    setSaving(true);
    setError("");
    try {
      await api.put(`/tax/declarations/${data.fy}/${encodeURIComponent(row.employeeId)}`, {
        name: row.name,
        code: row.code,
        regime: form.regime,
        dob: isoToDmy(form.dob),
        metro: form.metro,
        parentsSenior: form.parentsSenior,
        landlordName: form.landlordName,
        landlordPan: form.landlordPan.trim().toUpperCase(),
        prevEmployer: { name: form.prevName, gross: form.prevGross, pt: form.prevPt, tds: form.prevTds },
        otherIncome: form.otherIncome,
        extraPay: form.extraPay,
        remarks: form.remarks,
        locked: form.locked,
        // _id keeps each item's proof file (uploaded from the employee app) with it.
        items: items.map(({ _id, section, item, declared, proof, status, note }) => ({ _id, section, item, declared, proof, status, note }))
      });
      onDone(`Declaration saved for ${row.name}.`);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      setSaving(false);
    }
  }

  const field = (id, label, input) => (
    <div className="tax-field">
      <label className="dept-modal-label" htmlFor={id}>
        {label}
      </label>
      {input}
    </div>
  );
  const moneyField = (k, label) => field(`td-${k}`, label, <input id={`td-${k}`} className="dept-modal-input" type="number" min="0" step="1" value={form[k]} onChange={set(k)} />);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card tax-modal" role="dialog" aria-modal="true" aria-labelledby="td-title" onSubmit={submit}>
        <div className="tax-modal-head">
          <div>
            <h2 id="td-title" className="dept-modal-title">
              Tax declaration · {row.name}
            </h2>
            <p className="cp-note">
              FY {data.fy} · ID {row.employeeId} · PAN {row.pan || "missing (fix on the employee master)"}
            </p>
          </div>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="tax-modal-body">
          <div className="tax-fields">
            {field(
              "td-regime",
              "Tax regime",
              <select id="td-regime" className="dept-modal-input" value={form.regime} onChange={set("regime")}>
                <option value="">Not chosen (new regime applies)</option>
                <option value="new">New regime</option>
                <option value="old">Old regime</option>
              </select>
            )}
            {field("td-dob", "Date of birth", <input id="td-dob" className="dept-modal-input" type="date" value={form.dob} onChange={set("dob")} />)}
            {field(
              "td-metro",
              "Rented house in a metro city?",
              <select id="td-metro" className="dept-modal-input" value={form.metro} onChange={set("metro")}>
                <option value="">Not set</option>
                <option value="Yes">Yes ({data.rules.metroCities.join(", ")}): 50%</option>
                <option value="No">No: 40%</option>
              </select>
            )}
            {field("td-landlord", "Landlord name", <input id="td-landlord" className="dept-modal-input" value={form.landlordName} onChange={set("landlordName")} />)}
            {field("td-lpan", "Landlord PAN (rent above ₹1 lakh a year)", <input id="td-lpan" className="dept-modal-input" value={form.landlordPan} onChange={set("landlordPan")} maxLength={10} placeholder="ABCDE1234F" />)}
            <div className="tax-field tax-check">
              <label>
                <input type="checkbox" checked={form.parentsSenior} onChange={set("parentsSenior")} /> A parent is 60 or older (80D parents limit ₹50,000)
              </label>
            </div>
          </div>

          <h3 className="tax-h3">Previous employer this year (Form 12B) and other income</h3>
          <div className="tax-fields">
            {field("td-prevName", "Previous employer", <input id="td-prevName" className="dept-modal-input" value={form.prevName} onChange={set("prevName")} />)}
            {moneyField("prevGross", "Salary there (₹)")}
            {moneyField("prevPt", "Professional tax there (₹)")}
            {moneyField("prevTds", "TDS deducted there (₹)")}
            {moneyField("otherIncome", "Other income to tax here (₹)")}
            {moneyField("extraPay", "Bonus / incentive still expected (₹)")}
          </div>

          <h3 className="tax-h3">Investments, rent and proofs</h3>
          <p className="cp-note">
            Counted: Verified = proof amount; Rejected = 0; Declared / Submitted = declared amount until {MONTHS[data.rules.proofCutoffMonth - 1]}, then 0. Employee PF from BC365 is already in 80C.
          </p>
          <div className="table-scroll">
            <table className="people-table tax-items-table">
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Details</th>
                  <th className="tax-num">Declared ₹</th>
                  <th className="tax-num">Proof ₹</th>
                  <th>Status</th>
                  <th>Note</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.key}>
                    <td>
                      <select className="dept-modal-input" value={it.section} onChange={(e) => setItem(it.key, "section", e.target.value)} aria-label="Section" title={sectionOf[it.section]?.note}>
                        {data.sections.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input className="dept-modal-input" value={it.item} onChange={(e) => setItem(it.key, "item", e.target.value)} placeholder="Policy / receipt no." aria-label="Details" />
                      {(it.proofFile || it.by === "app") && (
                        <small className="tax-proof">
                          {it.proofFile && row.code ? (
                            <a href={proofUrl(row.code, it.proofFile)} target="_blank" rel="noreferrer">
                              View proof{it.proofName ? `: ${it.proofName}` : ""}
                            </a>
                          ) : null}
                          {it.by === "app" ? ` From app${it.submittedAt ? `, sent ${when(it.submittedAt)}` : ""}` : ""}
                        </small>
                      )}
                    </td>
                    <td>
                      <input className="dept-modal-input tax-num" type="number" min="0" step="1" value={it.declared} onChange={(e) => setItem(it.key, "declared", e.target.value)} aria-label="Declared amount" />
                    </td>
                    <td>
                      <input className="dept-modal-input tax-num" type="number" min="0" step="1" value={it.proof} onChange={(e) => setItem(it.key, "proof", e.target.value)} aria-label="Proof amount" />
                    </td>
                    <td>
                      <select className="dept-modal-input" value={it.status} onChange={(e) => setItem(it.key, "status", e.target.value)} aria-label="Proof status">
                        {STATUSES.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        className="dept-modal-input"
                        value={it.note}
                        onChange={(e) => setItem(it.key, "note", e.target.value)}
                        placeholder={it.status === "Rejected" ? "Why rejected (employee sees it)" : ""}
                        aria-label="Note"
                      />
                    </td>
                    <td>
                      <button type="button" className="btn btn-danger-outline" onClick={() => setItems((list) => list.filter((x) => x.key !== it.key))} aria-label="Remove item">
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="btn tax-add"
            onClick={() => setItems((list) => [...list, { key: nextKey++, section: "s80C", item: "", declared: "", proof: "", status: "Declared", note: "" }])}
          >
            + Add investment / rent
          </button>

          {field("td-remarks", "Remarks (HR only)", <input id="td-remarks" className="dept-modal-input" value={form.remarks} onChange={set("remarks")} />)}
          <label className="tax-lock">
            <input type="checkbox" checked={form.locked} onChange={set("locked")} /> Lock this declaration: the employee can no longer change it from the app
          </label>
          {error && (
            <p className="dept-modal-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="dept-modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save declaration"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------

const FILTERS = {
  working: [
    ["taxpayers", "Tax payers"],
    ["all", "All"],
    ["tds", "TDS this month"],
    ["attention", "Needs attention"],
    ["nopan", "No PAN"],
    ["oldbetter", "Old regime cheaper"]
  ],
  declarations: [
    ["taxpayers", "Tax payers"],
    ["all", "All"],
    ["entered", "Entered"],
    ["notentered", "Not entered (tax payers)"],
    ["tocheck", "Proofs to check"],
    ["pending", "Proofs pending"],
    ["app", "From app"]
  ]
};

export default function IncomeTax({ view = "working" }) {
  const { can } = useAuth();
  const canEdit = can("tax.edit");
  const declarations = view === "declarations";
  const [fy, setFy] = useState(currentFy);
  const [upto, setUpto] = useState(undefined); // undefined = server picks
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  // Opens on the employees who pay tax: most are under the tax-free limit.
  const [filter, setFilter] = useState("taxpayers");
  const [viewing, setViewing] = useState(null); // employeeId
  const [editing, setEditing] = useState(null); // employeeId
  const [note, setNote] = useState("");
  const [downloading, setDownloading] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const params = { fy };
      if (upto !== undefined) params.upto = upto;
      const res = await api.get("/tax/working", { params });
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, [fy, upto]);
  useLive(["tax"], load);
  useEffect(() => setFilter("taxpayers"), [view]);

  const q = search.trim().toLowerCase();
  const rows = useMemo(() => {
    const all = data?.rows || [];
    return all.filter((r) => {
      if (q && !(r.employeeId.includes(q) || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q) || r.pan.toLowerCase().includes(q))) return false;
      switch (filter) {
        case "taxpayers": // a search looks through everyone
          return q ? true : !r.noTax;
        case "tds":
          return r.tds.perMonth > 0;
        case "attention":
          return r.flags.some((f) => f.level !== "info");
        case "nopan":
          return !r.panOk;
        case "oldbetter":
          return r.better === "old" && r.saving > 0;
        case "entered":
          return r.declaration.saved;
        case "notentered":
          return !r.declaration.saved && !r.noTax;
        case "pending":
          return r.declaration.items.some((it) => it.status === "Declared" || it.status === "Submitted");
        case "tocheck": // proof sent, HR has not verified or rejected it yet
          return r.declaration.items.some((it) => it.status === "Submitted");
        case "app":
          return Boolean(r.declaration.appUpdatedAt);
        default:
          return true;
      }
    });
  }, [data, q, filter]);

  const total = (f) => rows.reduce((s, r) => s + f(r), 0);
  const viewRow = data?.rows.find((r) => r.employeeId === viewing);
  const editRow = data?.rows.find((r) => r.employeeId === editing);
  const postedMonths = (data?.months || []).filter((m) => m.earnings > 0);

  async function download() {
    setDownloading(true);
    try {
      const { downloadTdsExcel } = await import("../utils/tdsExcel");
      await downloadTdsExcel(data, rows);
    } catch (err) {
      setError(`Excel download failed: ${err.message}`);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{declarations ? "Tax Declarations" : "TDS Working"}</h1>
          <p className="page-subtitle">
            {declarations
              ? "Each employee's regime, investments, rent and proofs for the year (Form 12BB). Used by the TDS Working."
              : "Salary TDS for each employee: s.392 of the Income-tax Act 2025 (old s.192). Salary and TDS paid from BC365; nothing is sent to BC365."}
          </p>
        </div>
        <div className="page-header-actions tax-actions">
          <label className="tax-inline">
            FY
            <select value={fy} onChange={(e) => { setFy(e.target.value); setUpto(undefined); }} aria-label="Financial year">
              {fyList().map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          {data && (
            <label className="tax-inline">
              Salary posted up to
              <select value={data.upto} onChange={(e) => setUpto(e.target.value)} aria-label="Salary posted in BC365 up to">
                <option value="">None yet</option>
                {postedMonths.map((m) => (
                  <option key={m.month} value={m.month}>
                    {monthText(m.month)}
                    {m.month === data.autoUpto ? " (auto)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!declarations && data && (
            <button type="button" className="btn btn-primary" onClick={download} disabled={downloading || !rows.length}>
              {downloading ? "Making Excel…" : "Download Excel"}
            </button>
          )}
        </div>
      </div>

      {note && (
        <div className="detail-banner" role="status">
          <span>{note}</span>
        </div>
      )}
      {error && (
        <div className="error-banner">
          <span>{error}</span>
          <button className="btn" onClick={load}>
            Retry
          </button>
        </div>
      )}
      {!data && !error && <Loader text="Working out TDS (reading BC365 pay)…" />}

      {data && (
        <>
          {!declarations && (
            <div className="tax-summary">
              <div className="card tax-stat">
                <span>Tax payers</span>
                <b>{data.rows.filter((r) => !r.noTax).length}</b>
                <small>
                  {data.rows.filter((r) => r.noTax).length} of {data.rows.length} have no tax (salary up to {rupees(data.noTaxUpTo)}) ·{" "}
                  {data.upto ? `pay to ${monthText(data.upto)}, ${data.monthsLeft} month${data.monthsLeft === 1 ? "" : "s"} projected` : "whole year projected"}
                </small>
              </div>
              <div className="card tax-stat">
                <span>Tax for the year</span>
                <b>{rupees(total((r) => r.tds.required))}</b>
                <small>regime applied, no-PAN minimum included</small>
              </div>
              <div className="card tax-stat">
                <span>TDS deducted so far</span>
                <b>{rupees(total((r) => r.tds.paid + r.tds.prevTds))}</b>
                <small>BC365 G/L 2403 + previous employers</small>
              </div>
              <div className="card tax-stat">
                <span>Remaining</span>
                <b>{rupees(total((r) => r.tds.remaining))}</b>
                <small>{total((r) => r.tds.excess) > 0 ? `${rupees(total((r) => r.tds.excess))} deducted in excess` : "still to deduct"}</small>
              </div>
              <div className="card tax-stat tax-stat-main">
                <span>TDS for {data.tdsMonth ? monthText(data.tdsMonth) : "–"}</span>
                <b>{rupees(total((r) => r.tds.perMonth))}</b>
                <small>{rows.filter((r) => r.tds.perMonth > 0).length} employees</small>
              </div>
            </div>
          )}

          <div className="loan-bar">
            <div className="segmented" role="group" aria-label="Show">
              {FILTERS[declarations ? "declarations" : "working"].map(([key, label]) => (
                <button key={key} type="button" className={filter === key ? "active" : undefined} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
            <input className="loan-search" type="search" placeholder="Search ID, code, name or PAN" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employee" />
          </div>
          {loading && <p className="cp-note">Refreshing…</p>}

          {rows.length === 0 ? (
            <div className="card">
              <p className="state-panel">No employees here.</p>
            </div>
          ) : declarations ? (
            <div className="card emp-list-card">
              <div className="table-scroll emp-list-scroll">
                <table className="people-table emp-list-table tax-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Regime</th>
                      <th>Date of birth</th>
                      <th>Metro</th>
                      <th className="tax-num">Rent (year)</th>
                      <th className="tax-num">Investments</th>
                      <th className="tax-num">Declared</th>
                      <th className="tax-num">Counted</th>
                      <th>Proofs</th>
                      <th className="tax-num">Prev. employer</th>
                      <th>Updated</th>
                      {canEdit && <th aria-label="Actions" />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const d = r.declaration;
                      const counts = STATUSES.map((s) => [s, d.items.filter((it) => it.status === s).length]).filter(([, n]) => n);
                      const rent = d.items.filter((it) => it.section === "hraRent");
                      return (
                        <tr key={r.employeeId}>
                          <td>
                            <span className="loan-who">
                              <b>{r.name || "–"}</b>
                              <small>
                                ID {r.employeeId}
                                {r.code ? ` · ${r.code}` : ""} · PAN {r.pan || <span className="tax-bad">missing</span>}
                              </small>
                            </span>
                          </td>
                          <td>{d.regime ? (d.regime === "old" ? "Old" : "New") : <span className="tax-muted">not chosen</span>}</td>
                          <td>{d.dob || <span className="tax-muted">missing</span>}</td>
                          <td>{d.metro || "–"}</td>
                          <td className="tax-num">{amt(rent.reduce((s, it) => s + it.declared, 0))}</td>
                          <td className="tax-num">{d.items.filter((it) => it.section !== "hraRent").length || "–"}</td>
                          <td className="tax-num">{amt(d.items.reduce((s, it) => s + it.declared, 0))}</td>
                          <td className="tax-num">{amt(d.items.reduce((s, it) => s + it.counted, 0))}</td>
                          <td>
                            {counts.length ? (
                              <span className="tax-pills">
                                {counts.map(([s, n]) => (
                                  <span key={s} className={`pill ${STATUS_PILL[s]}`}>
                                    {n} {s}
                                  </span>
                                ))}
                              </span>
                            ) : (
                              "–"
                            )}
                          </td>
                          <td className="tax-num">{amt(d.prevEmployer.gross)}</td>
                          <td>
                            {d.saved ? <small className="loan-asked">{d.updatedBy || "–"}{d.updatedAt ? `, ${when(d.updatedAt)}` : ""}</small> : <span className="tax-muted">not entered</span>}
                            {d.locked && <span className="pill pill-muted">Locked</span>}
                          </td>
                          {canEdit && (
                            <td className="loan-actions">
                              <button type="button" className="btn" onClick={() => setEditing(r.employeeId)}>
                                {d.saved ? "Edit" : "Enter"}
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="card emp-list-card">
              <div className="table-scroll emp-list-scroll">
                <table className="people-table emp-list-table tax-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Regime</th>
                      <th className="tax-num">Gross (year)</th>
                      <th className="tax-num">Taxable</th>
                      <th className="tax-num">Tax: new</th>
                      <th className="tax-num">Tax: old</th>
                      <th className="tax-num">Tax to deduct</th>
                      <th className="tax-num">Deducted</th>
                      <th className="tax-num">Remaining</th>
                      <th className="tax-num">Months left</th>
                      <th className="tax-num">TDS {data.tdsMonth ? MONTHS[Number(data.tdsMonth.slice(5, 7)) - 1] : ""}</th>
                      <th>Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const level = worst(r.flags);
                      const shown = r.flags.filter((f) => f.level !== "info");
                      return (
                        <tr key={r.employeeId} className="tax-row" onClick={() => setViewing(r.employeeId)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setViewing(r.employeeId)}>
                          <td>
                            <span className="loan-who">
                              <b>{r.name || "–"}</b>
                              <small>
                                ID {r.employeeId}
                                {r.code ? ` · ${r.code}` : ""} · {r.panOk ? r.pan : <span className="tax-bad">{r.pan ? "PAN wrong" : "no PAN"}</span>}
                              </small>
                            </span>
                          </td>
                          <td>
                            {r.applied === "old" ? "Old" : "New"}
                            {!r.declaration.regime && <small className="loan-asked">default</small>}
                          </td>
                          <td className="tax-num">{amt(r.salary.annual.gross)}</td>
                          <td className="tax-num">{amt(r.tax[r.applied].taxable)}</td>
                          <td className={`tax-num${r.better === "new" && r.saving ? " tax-better" : ""}`}>{amt(r.tax.new.total)}</td>
                          <td className={`tax-num${r.better === "old" && r.saving ? " tax-better" : ""}`}>{amt(r.tax.old.total)}</td>
                          <td className="tax-num">{amt(r.tds.required)}</td>
                          <td className="tax-num">{amt(r.tds.paid + r.tds.prevTds)}</td>
                          <td className="tax-num">{amt(r.tds.remaining)}</td>
                          <td className="tax-num">{r.tds.monthsLeft}</td>
                          <td className="tax-num tax-month">{amt(r.tds.perMonth)}</td>
                          <td>
                            {level && level !== "info" ? (
                              <span className={`pill ${LEVEL_PILL[level]}`} title={shown.map((f) => f.text).join("\n")}>
                                {shown.length} {level === "error" ? "to fix" : "to check"}
                              </span>
                            ) : (
                              <span className="tax-muted">–</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="tax-strong">
                      <td>Total ({rows.length})</td>
                      <td />
                      <td className="tax-num">{amt(total((r) => r.salary.annual.gross))}</td>
                      <td />
                      <td className="tax-num">{amt(total((r) => r.tax.new.total))}</td>
                      <td className="tax-num">{amt(total((r) => r.tax.old.total))}</td>
                      <td className="tax-num">{amt(total((r) => r.tds.required))}</td>
                      <td className="tax-num">{amt(total((r) => r.tds.paid + r.tds.prevTds))}</td>
                      <td className="tax-num">{amt(total((r) => r.tds.remaining))}</td>
                      <td />
                      <td className="tax-num tax-month">{amt(total((r) => r.tds.perMonth))}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {viewRow && (
        <WorkingDialog
          row={viewRow}
          data={data}
          canEdit={canEdit}
          onEdit={() => {
            setViewing(null);
            setEditing(viewRow.employeeId);
          }}
          onClose={() => setViewing(null)}
        />
      )}
      {editRow && (
        <DeclarationDialog
          row={editRow}
          data={data}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            setNote(message);
            load();
          }}
        />
      )}
    </div>
  );
}
