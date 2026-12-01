import { useEffect, useState } from "react";
import api from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import Loader from "../components/Loader";
import { useLive } from "../api/live";

// Payroll > Income Tax > Tax Rules: slabs, rebate, surcharge, cess and the
// deduction limits of one financial year, which the TDS Working and its Excel
// use. Admins change them; others with tax.view only read them. Saved per
// year in "tax_rules" (server/tax/taxRules.js); a year never saved uses the
// year before, or the standard FY 2026-27 rules.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const copy = (v) => JSON.parse(JSON.stringify(v));
const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function currentFy() {
  const now = new Date(Date.now() + 5.5 * 3600000);
  const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

const LIMITS = [
  ["sec80C", "80C + 80CCC + 80CCD(1) together (employee PF included)", "80C / s.123"],
  ["sec80CCD1B", "80CCD(1B) own NPS, extra", "80CCD(1B) / s.124"],
  ["sec80DSelf", "80D self / family", "80D / s.126"],
  ["sec80DSelfSenior", "80D self / family, employee 60+", "80D / s.126"],
  ["sec80DParents", "80D parents", "80D / s.126"],
  ["sec80DParentsSenior", "80D parents 60+", "80D / s.126"],
  ["sec80DD", "80DD disabled dependant (severe)", "80DD / s.127"],
  ["sec80DDB", "80DDB specified disease", "80DDB / s.128"],
  ["sec80DDBSenior", "80DDB, patient 60+", "80DDB / s.128"],
  ["sec80EEA", "80EEA affordable housing interest", "80EEA / s.131"],
  ["sec80GG", "80GG rent with no HRA, a year", "80GG / s.134"],
  ["sec80TTA", "80TTA savings interest", "80TTA / s.153"],
  ["sec80TTB", "80TTB deposit interest, 60+", "80TTB / s.153"],
  ["sec80U", "80U self with disability (severe)", "80U / s.154"],
  ["homeLoanInterest", "Home loan interest, self-occupied (and loss set-off cap)", "24(b) / s.22"],
  ["landlordPanRent", "Rent a year above which landlord PAN is needed", "10(13A)"]
];

function NumberField({ label, law, value, onChange, disabled, percent }) {
  return (
    <label className="tax-rule">
      <span>
        {label}
        {law && <small>{law}</small>}
      </span>
      <span className="tax-rule-input">
        {!percent && "₹"}
        <input type="number" min="0" step={percent ? "0.01" : "1"} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
        {percent && "%"}
      </span>
    </label>
  );
}

// Slabs [{ upTo, rate }], the last one "and above".
function SlabTable({ title, slabs, onChange, disabled }) {
  const set = (i, k, v) => onChange(slabs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  return (
    <div className="tax-slabs">
      <h4>{title}</h4>
      <table className="people-table">
        <thead>
          <tr>
            <th>Income from</th>
            <th>Up to</th>
            <th>Rate %</th>
            {!disabled && <th aria-label="Remove" />}
          </tr>
        </thead>
        <tbody>
          {slabs.map((s, i) => {
            const last = i === slabs.length - 1;
            return (
              <tr key={i}>
                <td className="tax-num">₹ {money.format(i === 0 ? 0 : Number(slabs[i - 1].upTo) || 0)}</td>
                <td>{last ? "and above" : <input type="number" min="1" value={s.upTo ?? ""} onChange={(e) => set(i, "upTo", e.target.value)} disabled={disabled} aria-label={`Slab ${i + 1} up to`} />}</td>
                <td>
                  <input type="number" min="0" max="100" step="0.01" value={s.rate} onChange={(e) => set(i, "rate", e.target.value)} disabled={disabled} aria-label={`Slab ${i + 1} rate`} />
                </td>
                {!disabled && (
                  <td>
                    {slabs.length > 2 && !last && (
                      <button type="button" className="btn btn-sm" onClick={() => onChange(slabs.filter((_, j) => j !== i))} aria-label={`Remove slab ${i + 1}`}>
                        ✕
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!disabled && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const open = slabs.at(-1);
            const prevTop = Number(slabs.at(-2)?.upTo) || 0;
            onChange([...slabs.slice(0, -1), { upTo: prevTop + 100000, rate: open.rate }, open]);
          }}
        >
          + Add slab
        </button>
      )}
    </div>
  );
}

function SurchargeTable({ tiers, onChange, disabled }) {
  const set = (i, k, v) => onChange(tiers.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  return (
    <div className="tax-slabs">
      <h4>Surcharge (marginal relief applied)</h4>
      <table className="people-table">
        <thead>
          <tr>
            <th>Taxable income above</th>
            <th>Rate %</th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((t, i) => (
            <tr key={i}>
              <td>
                <input type="number" min="0" value={t.above} onChange={(e) => set(i, "above", e.target.value)} disabled={disabled} aria-label={`Surcharge ${i + 1} income above`} />
              </td>
              <td>
                <input type="number" min="0" max="100" step="0.01" value={t.rate} onChange={(e) => set(i, "rate", e.target.value)} disabled={disabled} aria-label={`Surcharge ${i + 1} rate`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function TaxRules() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [fy, setFy] = useState(currentFy);
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function load(year = fy) {
    setError("");
    try {
      const res = await api.get("/tax/rules", { params: { fy: year } });
      setData(res.data);
      setForm(copy(res.data.values));
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    }
  }
  useEffect(() => {
    load(fy);
  }, [fy]);
  useLive(["tax"], () => load(fy));

  const disabled = !isAdmin || saving;
  const set = (path, value) =>
    setForm((f) => {
      const next = copy(f);
      const keys = path.split(".");
      let o = next;
      keys.slice(0, -1).forEach((k) => (o = o[k]));
      o[keys.at(-1)] = value;
      return next;
    });
  // Rates are kept in % on the server and shown as %.
  const num = (path, label, law, percent) => {
    const value = path.split(".").reduce((o, k) => o?.[k], form);
    return <NumberField key={path} label={label} law={law} value={value ?? ""} percent={percent} disabled={disabled} onChange={(v) => set(path, v)} />;
  };

  async function save() {
    setSaving(true);
    setError("");
    setNote("");
    try {
      const res = await api.put(`/tax/rules/${fy}`, form);
      setData(res.data);
      setForm(copy(res.data.values));
      setNote(`Tax rules for FY ${fy} saved. The TDS Working uses them now.`);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Tax Rules</h1>
          <p className="page-subtitle">Slabs, rebate, surcharge, cess and deduction limits used by the TDS Working and its Excel. {isAdmin ? "" : "Only an admin can change them."}</p>
        </div>
        <div className="page-header-actions tax-actions">
          <label className="tax-inline">
            FY
            <select value={fy} onChange={(e) => setFy(e.target.value)} aria-label="Financial year">
              {(data?.years || [fy]).map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          {isAdmin && form && (
            <>
              <button type="button" className="btn" onClick={() => setForm(copy(data.defaults))} disabled={saving}>
                Standard FY 2026-27 values
              </button>
              <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save rules"}
              </button>
            </>
          )}
        </div>
      </div>

      {note && (
        <div className="detail-banner" role="status">
          <span>{note}</span>
        </div>
      )}
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}
      {!form && !error && <Loader text="Loading tax rules…" />}

      {form && data && (
        <>
          <p className="cp-note tax-rules-status">
            {data.saved
              ? `Saved for FY ${fy}${data.updatedBy ? ` by ${data.updatedBy}` : ""}${data.updatedAt ? ` on ${new Date(data.updatedAt).toLocaleDateString("en-GB").replace(/\//g, "-")}` : ""}.`
              : data.from === "default"
                ? `Not saved for FY ${fy} yet: the standard FY 2026-27 values are in use (Budget 2026 kept the FY 2025-26 slabs and limits).`
                : `Not saved for FY ${fy} yet: FY ${data.from}'s rules are in use.`}{" "}
            Income-tax Act 2025 in force from 1 April 2026; section numbers shown as 1961 Act / 2025 Act from the published concordance. Confirm with your CA.
          </p>

          <div className="tax-rules-grid">
            <section className="card tax-rules-card">
              <h3 className="tax-h3">General</h3>
              {num("cessPercent", "Health & education cess", "", true)}
              {num("noPanRate", "No-PAN minimum TDS rate", "206AA", true)}
              <label className="tax-rule">
                <span>
                  Proof cut-off month<small>from then only verified proofs count</small>
                </span>
                <select value={form.proofCutoffMonth} onChange={(e) => set("proofCutoffMonth", Number(e.target.value))} disabled={disabled}>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className="tax-rule">
                <span>
                  Metro cities (HRA 50%)<small>comma between names</small>
                </span>
                <input
                  className="tax-rule-wide"
                  value={form.metroCities.join(", ")}
                  onChange={(e) => set("metroCities", e.target.value.split(",").map((c) => c.trimStart()))}
                  disabled={disabled}
                />
              </label>
            </section>

            <section className="card tax-rules-card">
              <h3 className="tax-h3">New regime (default) · 115BAC / s.202</h3>
              {num("newRegime.standardDeduction", "Standard deduction", "16(ia) / s.19")}
              {num("newRegime.rebateIncomeLimit", "Rebate: taxable income up to", "87A / s.156")}
              {num("newRegime.rebateMax", "Rebate: at most", "87A / s.156")}
              {num("newRegime.employerNpsPercent", "Employer NPS, % of basic", "80CCD(2) / s.124", true)}
              <SlabTable title="Slabs (all ages)" slabs={form.newRegime.slabs} onChange={(v) => set("newRegime.slabs", v)} disabled={disabled} />
              <SurchargeTable tiers={form.newRegime.surcharge} onChange={(v) => set("newRegime.surcharge", v)} disabled={disabled} />
            </section>

            <section className="card tax-rules-card">
              <h3 className="tax-h3">Old regime (employee opts in)</h3>
              {num("oldRegime.standardDeduction", "Standard deduction", "16(ia) / s.19")}
              {num("oldRegime.rebateIncomeLimit", "Rebate: taxable income up to", "87A / s.156")}
              {num("oldRegime.rebateMax", "Rebate: at most", "87A / s.156")}
              {num("oldRegime.professionalTaxMax", "Professional tax, at most", "16(iii)")}
              {num("oldRegime.employerNpsPercent", "Employer NPS, % of basic", "80CCD(2) / s.124", true)}
              {num("oldRegime.hraMetroPercent", "HRA: metro, % of basic", "10(13A) / s.11", true)}
              {num("oldRegime.hraNonMetroPercent", "HRA: other cities, % of basic", "10(13A) / s.11", true)}
              {num("oldRegime.hraRentOverPercent", "HRA: rent counted above % of basic", "10(13A) / s.11", true)}
              <SlabTable title="Slabs: below 60" slabs={form.oldRegime.slabs.normal} onChange={(v) => set("oldRegime.slabs.normal", v)} disabled={disabled} />
              <SlabTable title="Slabs: 60 to 79" slabs={form.oldRegime.slabs.senior} onChange={(v) => set("oldRegime.slabs.senior", v)} disabled={disabled} />
              <SlabTable title="Slabs: 80 and above" slabs={form.oldRegime.slabs.superSenior} onChange={(v) => set("oldRegime.slabs.superSenior", v)} disabled={disabled} />
              <SurchargeTable tiers={form.oldRegime.surcharge} onChange={(v) => set("oldRegime.surcharge", v)} disabled={disabled} />
            </section>

            <section className="card tax-rules-card">
              <h3 className="tax-h3">Deduction limits (old regime)</h3>
              {LIMITS.map(([key, label, law]) => num(`limits.${key}`, label, law))}
            </section>
          </div>

          <section className="card tax-rules-card tax-sections">
            <h3 className="tax-h3">What an employee can declare</h3>
            <div className="table-scroll">
              <table className="people-table">
                <thead>
                  <tr>
                    <th>1961 Act</th>
                    <th>2025 Act</th>
                    <th>Deduction / exemption</th>
                    <th>Allowed in</th>
                    <th>Limit and eligibility</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sections.map((s) => (
                    <tr key={s.key}>
                      <td>{s.old}</td>
                      <td>{s.new}</td>
                      <td>{s.label}</td>
                      <td>{s.regime === "both" ? "Both regimes" : "Old regime"}</td>
                      <td className="tax-note">{s.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
