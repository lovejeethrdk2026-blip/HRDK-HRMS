import { useState } from "react";
import { monthText, rupees } from "../utils/loanText";

// The Loan Form of an approved loan, inside LoanDetail.jsx: final amount and
// months, guarantor, and the two blank cheques kept as security. It can be
// saved half filled; the money can be recorded as given once the fields marked *
// are in. The employee's own details are printed from the employee card.
const blankCheque = { bank: "", number: "" };

function Field({ label, wide, ...input }) {
  return (
    <label className={wide ? "loan-form-wide" : undefined}>
      {label}
      <input className="dept-modal-input" {...input} />
    </label>
  );
}

export default function LoanFormFields({ loan, details, limits, today, save, saving, onBack }) {
  const { form, employee, previous } = details;
  const given = Boolean(loan.paidOn); // terms are fixed once the money is given
  const [terms, setTerms] = useState({ amount: String(loan.approvedAmount), months: String(loan.approvedMonths), startMonth: loan.startMonth });
  const [v, setV] = useState({
    loanDate: form?.loanDate || today,
    monthlySalary: form?.monthlySalary ?? employee.monthlySalary ?? "",
    bankBranch: form?.bankBranch || ""
  });
  const [guarantor, setGuarantor] = useState({ name: "", relation: "", mobile: "", idNo: "", address: "", ...form?.guarantor });
  const [mine, setMine] = useState({ ...blankCheque, ...form?.employeeCheque });
  const [theirs, setTheirs] = useState({ ...blankCheque, ...form?.guarantorCheque });
  const [old, setOld] = useState((form ? form.previousLoan : previous) || null);

  const bind = (state, set, key) => ({ value: state[key] ?? "", onChange: (e) => set({ ...state, [key]: e.target.value }) });
  const cheque = { inputMode: "numeric", pattern: "[0-9]{6}", maxLength: 6, title: "6 digits" };
  const a = Number(terms.amount);
  const m = Number(terms.months);
  const emi = a > 0 && m > 0 ? Math.ceil(a / m) : 0;

  function submit(e) {
    e.preventDefault();
    const salaryTouched = v.monthlySalary !== "" || form?.monthlySalary;
    save("put", "/form", {
      ...(given ? {} : { amount: a, months: m, startMonth: terms.startMonth }),
      loanDate: v.loanDate,
      bankBranch: v.bankBranch,
      ...(salaryTouched && employee.monthlySalary !== null ? { monthlySalary: v.monthlySalary } : {}),
      guarantor,
      employeeCheque: mine,
      guarantorCheque: theirs,
      previousLoan: old
    });
  }

  return (
    <form className="loan-form" onSubmit={submit}>
      <h3>Loan form</h3>
      <p className="loan-form-note">
        {[employee.designation, employee.mobile, employee.bankName && `${employee.bankName} ${employee.accountNo}`].filter(Boolean).join(" · ") || "No details on the employee card."} (from the
        employee card)
      </p>

      <h4>Final loan</h4>
      <div className="loan-form-row">
        <Field label="Amount (₹)" type="number" min={limits.minAmount} max={limits.maxAmount} step="1" required disabled={given} {...bind(terms, setTerms, "amount")} />
        <Field label="Months" type="number" min="1" max={limits.maxMonths} step="1" required disabled={given} {...bind(terms, setTerms, "months")} />
        <Field label="First EMI month" type="month" required disabled={given} {...bind(terms, setTerms, "startMonth")} />
        <Field label="Loan date *" type="date" max={today} required {...bind(v, setV, "loanDate")} />
      </div>
      <p className="loan-form-note">
        {given ? "The money was given, so the amount and months are fixed. " : ""}EMI <b>{emi ? rupees(emi) : "–"}</b> a month from {monthText(terms.startMonth)}, no interest.
      </p>
      <div className="loan-form-row">
        {employee.monthlySalary !== null && <Field label="Monthly salary (₹)" type="number" min="0" step="any" {...bind(v, setV, "monthlySalary")} />}
        <Field label="Bank branch" maxLength={100} {...bind(v, setV, "bankBranch")} />
      </div>

      <h4>Previous loan</h4>
      {old ? (
        <>
          <div className="loan-form-row">
            <Field label="Date" type="date" max={today} {...bind(old, setOld, "date")} />
            <Field label="Amount (₹)" type="number" min="1" step="1" required {...bind(old, setOld, "amount")} />
            <Field label="Balance (₹)" type="number" min="0" step="1" {...bind(old, setOld, "balance")} />
            <Field label="EMIs paid" type="number" min="0" step="1" {...bind(old, setOld, "emisPaid")} />
            <Field label="EMIs left" type="number" min="0" step="1" {...bind(old, setOld, "emisLeft")} />
          </div>
          <button type="button" className="loan-link" onClick={() => setOld(null)}>
            Remove previous loan
          </button>
        </>
      ) : (
        <button type="button" className="loan-link" onClick={() => setOld(previous || { date: "", amount: "", balance: "", emisPaid: "", emisLeft: "" })}>
          None. Add a previous loan
        </button>
      )}

      <h4>Guarantor</h4>
      <div className="loan-form-row">
        <Field label="Name *" maxLength={100} {...bind(guarantor, setGuarantor, "name")} />
        <Field label="Relation / designation" maxLength={100} {...bind(guarantor, setGuarantor, "relation")} />
        <Field label="Mobile *" inputMode="numeric" pattern="[0-9]{10}" maxLength={10} title="10 digits" {...bind(guarantor, setGuarantor, "mobile")} />
        <Field label="Aadhaar / PAN / Emp ID" maxLength={40} {...bind(guarantor, setGuarantor, "idNo")} />
        <Field label="Address" wide maxLength={300} {...bind(guarantor, setGuarantor, "address")} />
      </div>

      <h4>Blank cheques kept as security</h4>
      <div className="loan-form-row">
        <Field label="Employee: bank *" maxLength={100} {...bind(mine, setMine, "bank")} />
        <Field label="Employee: cheque no. *" {...cheque} {...bind(mine, setMine, "number")} />
        <Field label="Guarantor: bank *" maxLength={100} {...bind(theirs, setTheirs, "bank")} />
        <Field label="Guarantor: cheque no. *" {...cheque} {...bind(theirs, setTheirs, "number")} />
      </div>
      <p className="loan-form-note">You can save now and add the rest later. Fields marked * are needed before the money is given.</p>
      <div className="loan-form-actions">
        <button type="button" className="btn" onClick={onBack} disabled={saving}>
          Back
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Saving…" : "Save loan form"}
        </button>
      </div>
    </form>
  );
}
