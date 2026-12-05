import { useEffect, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useLive } from "../api/live";

// Payroll > F&F Settlement > F&F Rules: how leave encashment, gratuity,
// notice recovery and the exit-month salary are worked out for every F&F.
// Admins change them; others with fnf.view only read them. Saved in
// "fnf_rules" (server/fnf/fnfRules.js). An approved F&F keeps the rules it
// was approved with.

const copy = (v) => JSON.parse(JSON.stringify(v));

function Row({ label, hint, children }) {
  return (
    <label className="tax-rule">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className="tax-rule-input">{children}</span>
    </label>
  );
}

function Num({ value, onChange, disabled, suffix, prefix, step = "1" }) {
  return (
    <>
      {prefix}
      <input type="number" min="0" step={step} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
      {suffix}
    </>
  );
}

function Pick({ value, onChange, disabled, options }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}

function Flag({ value, onChange, disabled }) {
  return <input type="checkbox" className="lv-tick" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />;
}

const BASES = [
  ["basic", "Basic"],
  ["gross", "Gross"]
];

export default function FnfRules() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [data, setData] = useState(null); // { rules, defaults, leaveTypes, exitTypes, updatedAt, updatedBy }
  const [rules, setRules] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  async function load() {
    try {
      const { data: d } = await api.get("/fnf/rules");
      setData(d);
      setRules(copy(d.rules));
      setDirty(false);
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  useLive(["fnf"], () => !dirty && load());

  const set = (key) => (value) => {
    setRules((r) => ({ ...r, [key]: value }));
    setDirty(true);
    setNote("");
  };
  const toggleIn = (key, item) => (on) => set(key)(on ? [...rules[key], item] : rules[key].filter((x) => x !== item));

  async function save() {
    setSaving(true);
    setError("");
    try {
      const numbers = Object.fromEntries(
        Object.entries(rules).map(([k, v]) => [k, typeof data.defaults[k] === "number" ? Number(v) : v])
      );
      const { data: d } = await api.put("/fnf/rules", numbers);
      setData(d);
      setRules(copy(d.rules));
      setDirty(false);
      setNote("F&F rules saved. Drafts use them next time they are opened; approved F&F keep their own.");
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!rules) {
    return error ? (
      <div className="error-banner">
        <span>{error}</span>
        <button className="btn" onClick={load}>Retry</button>
      </div>
    ) : (
      <Loader text="Loading F&F rules…" />
    );
  }

  const off = !isAdmin;
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">F&amp;F Rules</h1>
          <p className="page-subtitle">How every full and final settlement is worked out. {isAdmin ? "" : "Only admins change them."}</p>
        </div>
        {isAdmin && (
          <div className="page-header-actions tax-actions">
            <button type="button" className="btn" onClick={() => { setRules(copy(data.defaults)); setDirty(true); }} disabled={saving}>
              Standard rules
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !dirty}>
              {saving ? "Saving…" : "Save rules"}
            </button>
          </div>
        )}
      </div>

      <p className="tax-rules-status">
        {data.updatedAt ? `Last saved ${new Date(data.updatedAt).toLocaleString("en-GB")}${data.updatedBy ? ` by ${data.updatedBy}` : ""}.` : "Standard rules (never changed)."}
        {" "}Labour Codes in force since 21-11-2025: F&amp;F due within 2 working days of the exit. Have your CA confirm these rules.
      </p>
      {note && <div className="detail-banner" role="status"><span>{note}</span></div>}
      {error && <div className="error-banner" role="alert"><span>{error}</span></div>}

      <div className="tax-rules-grid">
        <div className="card tax-rules-card">
          <h3 className="tax-h3">Exit-month salary</h3>
          <Row label="Pay the exit month in F&F" hint="Off: the monthly Pay Sheet pays it">
            <Flag value={rules.includeExitMonthSalary} onChange={set("includeExitMonthSalary")} disabled={off} />
          </Row>
          <Row label="Days in a month" hint="Gross ÷ this × paid days (present, weekly off, holiday, paid leave)">
            <Pick value={rules.salaryDivisor} onChange={set("salaryDivisor")} disabled={off} options={[["month", "Days in month"], ["30", "Always 30"]]} />
          </Row>
          <Row label="Pay within" hint="Working days after the last working day">
            <Num value={rules.payWithinDays} onChange={set("payWithinDays")} disabled={off} suffix="days" />
          </Row>

          <h3 className="tax-h3">Notice period</h3>
          <Row label="Notice period" hint="Shortfall = this − days from resignation to last day">
            <Num value={rules.noticeDays} onChange={set("noticeDays")} disabled={off} suffix="days" />
          </Row>
          <Row label="Recovery on">
            <Pick value={rules.noticeBase} onChange={set("noticeBase")} disabled={off} options={BASES} />
          </Row>
          <Row label="Divided by" hint="Day rate = pay ÷ this">
            <Num value={rules.noticeDivisor} onChange={set("noticeDivisor")} disabled={off} />
          </Row>
          <div className="fnf-rule-ticks">
            <span>Recover notice for these exits</span>
            {data.exitTypes.map((t) => (
              <label key={t}>
                <Flag value={rules.noticeExitTypes.includes(t)} onChange={toggleIn("noticeExitTypes", t)} disabled={off} /> {t}
              </label>
            ))}
          </div>

          <h3 className="tax-h3">Loan / advance</h3>
          <Row label="Read balance from BC365" hint="G/L 1602 closing balance (Loans (BC365))">
            <Flag value={rules.loanFromBc365} onChange={set("loanFromBc365")} disabled={off} />
          </Row>
        </div>

        <div className="card tax-rules-card">
          <h3 className="tax-h3">Leave encashment</h3>
          <div className="fnf-rule-ticks">
            <span>Leave types paid out</span>
            {data.leaveTypes.map((t) => (
              <label key={t.code}>
                <Flag value={rules.encashTypes.includes(t.code)} onChange={toggleIn("encashTypes", t.code)} disabled={off} /> {t.code} {t.name}
                {!t.active ? " (off)" : ""}
              </label>
            ))}
          </div>
          <Row label="Paid on">
            <Pick value={rules.encashBase} onChange={set("encashBase")} disabled={off} options={BASES} />
          </Row>
          <Row label="Divided by" hint="Day rate = pay ÷ this (26 working days usual)">
            <Num value={rules.encashDivisor} onChange={set("encashDivisor")} disabled={off} />
          </Row>
          <Row label="Most days paid" hint="0 = no limit">
            <Num value={rules.encashMaxDays} onChange={set("encashMaxDays")} disabled={off} suffix="days" />
          </Row>
          <Row label="Earned only up to last day" hint="Year's days × days worked this year ÷ days in year">
            <Flag value={rules.encashProRata} onChange={set("encashProRata")} disabled={off} />
          </Row>
          <Row label="Take back leave over balance" hint="Days taken over earned × gross ÷ 30">
            <Flag value={rules.recoverExcessLeave} onChange={set("recoverExcessLeave")} disabled={off} />
          </Row>

          <h3 className="tax-h3">Gratuity</h3>
          <Row label="Due after" hint="Death: no minimum">
            <Num value={rules.gratuityMinYears} onChange={set("gratuityMinYears")} disabled={off} suffix="years" step="0.5" />
          </Row>
          <Row label="Fixed-term (Contract) after">
            <Num value={rules.gratuityFixedTermYears} onChange={set("gratuityFixedTermYears")} disabled={off} suffix="years" step="0.5" />
          </Row>
          <Row label="Wage">
            <Pick value={rules.gratuityBase} onChange={set("gratuityBase")} disabled={off} options={BASES} />
          </Row>
          <Row label="Labour Code 50% rule" hint="Allowances over half of gross: wage = half of gross">
            <Flag value={rules.gratuityWage50} onChange={set("gratuityWage50")} disabled={off} />
          </Row>
          <Row label="Days a year ÷ divisor" hint="15/26: 15 days' wage per year of service">
            <span className="fnf-pair">
              <input type="number" min="1" value={rules.gratuityDays} onChange={(e) => set("gratuityDays")(e.target.value)} disabled={off} />/
              <input type="number" min="1" value={rules.gratuityDivisor} onChange={(e) => set("gratuityDivisor")(e.target.value)} disabled={off} />
            </span>
          </Row>
          <Row label="Most gratuity" hint="Rs 20 lakh in law">
            <Num value={rules.gratuityCap} onChange={set("gratuityCap")} disabled={off} prefix="₹" />
          </Row>
          <p className="tax-note">A part year over 6 months counts as a full year. Service counts from joining (or the last rejoin) to the last working day.</p>
        </div>
      </div>
    </div>
  );
}
