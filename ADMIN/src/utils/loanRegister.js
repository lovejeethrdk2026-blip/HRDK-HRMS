import { XLSX, loadXlsx } from "./xlsx";
import { dayText } from "./loanText";

// The Staff Loan Register: one row per approved loan, the columns of the
// office's Staff Loan Manager Excel, for the Register view and its download.
// Row: { loan, form, employee } of GET /loans/register. EMIs left, balance and
// status are worked out by HRMS from the payments recorded.
const day = (iso) => (iso ? dayText(iso) : "");
const settledOn = (loan) => (loan.state.stage === "Closed" ? (loan.payments || []).map((p) => p.date).sort().pop() || "" : "");
const settledVia = (loan) => (loan.state.stage === "Closed" ? [...new Set((loan.payments || []).map((p) => p.mode))].join(", ") : "");
const chequeStatus = ({ loan, form }) => (loan.chequesReturnedOn ? "Returned" : form?.employeeCheque?.number || form?.guarantorCheque?.number ? "Held" : "");
const STAGE = { "To pay": "Money not given", Running: "Active", Closed: "Closed" };

// [group, [[label, value, "num" for amounts and counts], ...]]
export const REGISTER_GROUPS = [
  [
    "Employee details",
    [
      ["Loan No", (r) => r.loan.loanNo],
      ["Employee ID", (r) => r.loan.code || r.loan.employeeId],
      ["Employee Name", (r) => r.loan.name],
      ["Designation", (r) => r.employee.designation],
      ["Department", (r) => r.loan.department],
      ["Mobile", (r) => r.employee.mobile],
      ["Date of Joining", (r) => r.employee.joiningDate],
      ["Monthly Salary (Rs.)", (r) => r.form?.monthlySalary ?? r.employee.monthlySalary, "num"],
      ["Address", (r) => r.employee.address]
    ]
  ],
  [
    "Bank details",
    [
      ["Bank Name", (r) => r.employee.bankName],
      ["Account No.", (r) => r.employee.accountNo],
      ["IFSC Code", (r) => r.employee.ifscCode],
      ["Branch", (r) => r.form?.bankBranch]
    ]
  ],
  [
    "Previous loan",
    [
      ["Prev. Loan Date", (r) => day(r.form?.previousLoan?.date)],
      ["Prev. Loan Amount (Rs.)", (r) => r.form?.previousLoan?.amount, "num"],
      ["Prev. Loan Balance (Rs.)", (r) => r.form?.previousLoan?.balance, "num"],
      ["Prev. EMIs Paid", (r) => r.form?.previousLoan?.emisPaid, "num"],
      ["Prev. EMIs Left", (r) => r.form?.previousLoan?.emisLeft, "num"],
      ["Previous Loan Status", (r) => (r.form ? (r.form.previousLoan?.balance > 0 ? "Outstanding" : "None") : "")]
    ]
  ],
  [
    "New loan",
    [
      ["New Loan Date", (r) => day(r.form?.loanDate || r.loan.paidOn)],
      ["New Loan Amount (Rs.)", (r) => r.loan.state.amount, "num"],
      ["Interest % p.a.", () => 0, "num"],
      ["Tenure (EMIs)", (r) => r.loan.approvedMonths, "num"],
      ["Reason for Loan", (r) => r.loan.reason],
      ["Monthly EMI (Rs.)", (r) => r.loan.state.emi, "num"],
      ["EMIs Paid", (r) => r.loan.state.emisPaid, "num"],
      ["EMIs Left", (r) => r.loan.state.emisLeft, "num"],
      ["Balance Due (Rs.)", (r) => r.loan.state.balance, "num"],
      ["Loan Status", (r) => STAGE[r.loan.state.stage]],
      ["Loan Settled On", (r) => day(settledOn(r.loan))],
      ["Settled Via", (r) => settledVia(r.loan)]
    ]
  ],
  [
    "Guarantor",
    [
      ["Guarantor Name", (r) => r.form?.guarantor?.name],
      ["Relation / Designation", (r) => r.form?.guarantor?.relation],
      ["Guarantor Mobile", (r) => r.form?.guarantor?.mobile],
      ["Guarantor ID (Aadhaar/PAN/Emp ID)", (r) => r.form?.guarantor?.idNo],
      ["Guarantor Address", (r) => r.form?.guarantor?.address]
    ]
  ],
  [
    "Blank cheques (security)",
    [
      ["Employee Cheque: Bank", (r) => r.form?.employeeCheque?.bank],
      ["Employee Cheque No.", (r) => r.form?.employeeCheque?.number],
      ["Guarantor Cheque: Bank", (r) => r.form?.guarantorCheque?.bank],
      ["Guarantor Cheque No.", (r) => r.form?.guarantorCheque?.number],
      ["Cheques Status", chequeStatus]
    ]
  ]
];
const COLUMNS = REGISTER_GROUPS.flatMap(([, columns]) => columns);

// Amounts stay numbers; IDs, account and cheque numbers stay text (leading zeros).
export async function exportLoanRegister(rows, today) {
  await loadXlsx();
  const groups = REGISTER_GROUPS.flatMap(([title, columns]) => columns.map((_, i) => (i ? "" : title)));
  const body = rows.map((r) => COLUMNS.map(([, value, kind]) => (kind === "num" ? value(r) ?? "" : String(value(r) ?? ""))));
  const sheet = XLSX.utils.aoa_to_sheet([["Staff Loan Register"], [`As on ${dayText(today)}. Amounts in Rs.`], [], groups, COLUMNS.map(([label]) => label), ...body]);
  let at = 0;
  sheet["!merges"] = REGISTER_GROUPS.map(([, columns]) => {
    const merge = { s: { r: 3, c: at }, e: { r: 3, c: at + columns.length - 1 } };
    at += columns.length;
    return merge;
  });
  sheet["!cols"] = COLUMNS.map(([label], i) => ({ wch: Math.min(40, Math.max(label.length, ...body.map((line) => String(line[i]).length)) + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Loan Register");
  XLSX.writeFile(book, `Staff_Loan_Register_${today}.xlsx`);
}
