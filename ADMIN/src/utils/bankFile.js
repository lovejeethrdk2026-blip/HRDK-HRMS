import { XLSX, loadXlsx } from "./xlsx";
import { monthLabel } from "./attendanceMarks";

// Monthly Salary > HDFC bank file: one row per employee to pay, for the bank's
// bulk upload, from the saved salary only. Bank details are the ones saved with
// it (taken from the employee card).

// The file's columns, in order. HDFC sets the layout for each company, so to
// match the company's own HDFC sample change only this list.
const BANK_COLUMNS = [
  { label: "Beneficiary Name", width: 30, value: (r) => plain(r.name) },
  { label: "Beneficiary Account Number", width: 26, value: (r) => r.bank.accountNo },
  { label: "IFSC Code", width: 14, value: (r) => r.bank.ifscCode },
  { label: "Bank Name", width: 34, value: (r) => plain(r.bank.bankName) },
  { label: "Amount", width: 12, value: (r) => r.pay },
  { label: "Payment Mode", width: 14, value: (r) => (r.bank.ifscCode.startsWith("HDFC") ? "HDFC" : "NEFT") },
  { label: "Payment Date", width: 13, value: (r, { date }) => date.split("-").reverse().join("/") },
  { label: "Remarks", width: 20, value: (r, { month }) => `SALARY ${monthLabel(month).toUpperCase()}` },
  { label: "Employee ID", width: 12, value: (r) => r.id }
];

// Banks refuse commas and signs in names.
const plain = (text) => String(text ?? "").replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().toUpperCase();

// Splits the salary rows into who can be paid and who cannot, with the reason.
// pay is the net salary to the paisa, the same as the page's Net salary column.
export function bankRows(rows) {
  const ready = [];
  const skipped = [];
  for (const r of rows) {
    const bank = {
      bankName: String(r.bank?.bankName ?? "").trim(),
      accountNo: String(r.bank?.accountNo ?? "").trim(),
      ifscCode: String(r.bank?.ifscCode ?? "").trim().toUpperCase()
    };
    const pay = Math.round((r.net || 0) * 100) / 100;
    let reason = "";
    if (!r.known || r.net === null) reason = "No salary on the employee card";
    else if (pay <= 0) reason = "Net salary is 0";
    // Paise left when a Less-on or loan EMI took the whole rupees.
    else if (pay < 1) reason = "Net salary is less than ₹1";
    else if (!/^\d{6,18}$/.test(bank.accountNo)) reason = "Bank account number missing or wrong";
    else if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifscCode)) reason = "IFSC missing or wrong";
    if (reason) skipped.push({ id: r.id, name: r.name, reason });
    else ready.push({ ...r, bank, pay });
  }
  return { ready, skipped, total: ready.reduce((sum, r) => sum + r.pay, 0) };
}

// The sheet as rows of cells. Account numbers stay text: Excel would round a
// long one and drop its leading zeros.
export const bankSheetRows = (ready, options) => [BANK_COLUMNS.map((c) => c.label), ...ready.map((r) => BANK_COLUMNS.map((c) => c.value(r, options)))];

// part: added to the file name, e.g. "Failed" for the ones paid again.
export async function exportBankFile(ready, { month, date, part = "" }) {
  await loadXlsx();
  const sheet = XLSX.utils.aoa_to_sheet(bankSheetRows(ready, { month, date }));
  sheet["!cols"] = BANK_COLUMNS.map((c) => ({ wch: c.width }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Salary");
  XLSX.writeFile(workbook, `HDFC_Salary_${month}${part && `_${part}`}.xlsx`);
}
