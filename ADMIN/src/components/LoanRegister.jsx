import { useEffect, useState } from "react";
import api from "../api/axios";
import Loader from "./Loader";
import { exportLoanRegister, REGISTER_GROUPS } from "../utils/loanRegister";
import { errorText } from "../utils/loanText";

// Employee Loan > Register: every approved loan with the columns of the
// office's Staff Loan Register, and the same as an Excel file.
// version: changes when the loans reload, so the register reads again.
export default function LoanRegister({ today, search, version, onOpenLoan }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    api
      .get("/loans/register")
      .then(({ data }) => {
        if (!current) return;
        setRows(data.rows);
        setError("");
      })
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [version]);

  if (error) return <div className="error-banner">{error}</div>;
  if (!rows) return <Loader text="Loading the loan register…" />;

  const q = search.trim().toLowerCase();
  const shown = rows.filter(({ loan }) => !q || [loan.loanNo, loan.employeeId, loan.code, loan.name].some((x) => String(x || "").toLowerCase().includes(q)));
  const show = (value, kind) => (value === null || value === undefined || value === "" ? "–" : kind === "num" ? Number(value).toLocaleString("en-IN") : value);

  return (
    <>
      <div className="loan-bar">
        <p className="loan-hint">
          {shown.length} loan{shown.length === 1 ? "" : "s"}. Amounts in ₹. Click a loan no. to open it.
        </p>
        <button type="button" className="btn btn-primary" disabled={!shown.length} onClick={() => exportLoanRegister(shown, today).catch((err) => setError(err.message))}>
          Download Excel
        </button>
      </div>
      {!shown.length ? (
        <div className="card">
          <p className="state-panel">No loans here. A loan comes into the register when HR approves it.</p>
        </div>
      ) : (
        <div className="card emp-list-card">
          <div className="table-scroll emp-list-scroll">
            <table className="people-table emp-list-table loan-table loan-register">
              <thead>
                <tr className="loan-groups">
                  {REGISTER_GROUPS.map(([title, columns]) => (
                    <th key={title} colSpan={columns.length} scope="colgroup">
                      {title}
                    </th>
                  ))}
                </tr>
                <tr>
                  {REGISTER_GROUPS.flatMap(([, columns]) =>
                    columns.map(([label, , kind]) => (
                      <th key={label} className={kind === "num" ? "loan-num" : undefined}>
                        {label}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.loan._id}>
                    {REGISTER_GROUPS.flatMap(([, columns]) =>
                      columns.map(([label, value, kind]) => (
                        <td key={label} className={kind === "num" ? "loan-num" : undefined}>
                          {label === "Loan No" ? (
                            <button type="button" className="loan-link" onClick={() => onOpenLoan(r.loan._id)}>
                              {show(value(r))}
                            </button>
                          ) : (
                            show(value(r), kind)
                          )}
                        </td>
                      ))
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
