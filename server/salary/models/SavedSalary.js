import mongoose from "mongoose";

// Monthly Salary > Save salary: one document per month, every employee's salary
// as it was worked out when saved, with the bank account it goes to and whether
// it was paid. Later changes to CTC, formulas or cards do not touch it. The
// whole month is one document, so it is saved completely or not at all.
// employeeId is the COSEC ID; amounts are rupees to the paisa.
const money = { type: Number, default: 0 };
const text = { type: String, default: "" };

const payment = {
  status: { type: String, enum: ["", "Paid", "Failed"], default: "" }, // "" = not paid yet
  date: text, // Paid: "YYYY-MM-DD"
  ref: text, // Paid: bank reference
  reason: text, // Failed: why
  by: text,
  at: { type: Date, default: null }
};

const rowSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    code: text,
    name: text,
    department: text,
    section: text,
    status: text, // Active / Inactive when saved
    known: { type: Boolean, default: false }, // false = no salary on the employee card
    // Days
    counts: [{ _id: false, code: String, days: Number }],
    paidDays: money,
    extraDays: money,
    otAdded: money,
    offWorked: money,
    inHand: money,
    inHandBefore: money,
    // Earned
    basic: money,
    hra: money,
    special: money,
    bonus: money,
    other: money,
    ot: money,
    incentive: money,
    addons: [{ _id: false, code: String, name: String, amount: Number }],
    gross: money,
    // Deducted
    pf: money,
    esic: money,
    pt: money,
    lessons: [{ _id: false, code: String, name: String, amount: Number, cut: Number }],
    lessonShort: money,
    loan: money,
    deductions: money,
    net: { type: Number, default: null }, // null when known is false
    bank: { bankName: text, accountNo: text, ifscCode: text },
    payment,
    // Every Paid / Failed set on this row, oldest first.
    history: [{ _id: false, ...payment }]
  },
  { _id: false }
);

const savedSalarySchema = new mongoose.Schema(
  {
    _id: String, // the month, "YYYY-MM": one saved salary a month
    savedBy: text,
    savedAt: { type: Date, default: Date.now },
    rows: [rowSchema],
    // Bank files made from it, so a second file is noticed.
    files: [{ _id: false, by: String, at: Date, count: Number, total: Number }]
  },
  // Two people marking payments at once: the second is told to reload.
  { timestamps: true, collection: "monthly_salaries", optimisticConcurrency: true }
);

export const SavedSalary = mongoose.model("SavedSalary", savedSalarySchema);

// Refusal text when a change would no longer match a month's saved salary, else "".
export async function savedSalaryBlocks(month) {
  if (!(await SavedSalary.exists({ _id: month }))) return "";
  return `The salary of ${month} is already saved. An admin must delete the saved salary first (Payroll > Monthly Salary).`;
}
