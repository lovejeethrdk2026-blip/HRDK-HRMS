import mongoose from "mongoose";

// Employee Loan: a loan an employee asks for from the employee app
// (HRDK-EMP-APP), which HR approves or rejects on the ADMIN Employee Loan page.
// employeeId is the COSEC / Matrix ID the employee logs in with (the same ID
// the Daily Register and Leave use). Amounts in rupees, months as "YYYY-MM".

const text = { type: String, default: "" };

// One amount paid back. EMI: for one salary month (one EMI a month). Extra: any
// other payment, e.g. cash to close the loan early.
const paymentSchema = new mongoose.Schema({
  kind: { type: String, enum: ["EMI", "Extra"], required: true },
  month: text, // EMI only: the salary month it is for, "YYYY-MM"
  date: { type: String, required: true }, // "YYYY-MM-DD"
  amount: { type: Number, required: true },
  mode: text, // PAY_MODES in loan.controller.js
  note: text,
  by: text,
  at: { type: Date, default: Date.now }
});

// The Loan Form HR fills after approving (one signed blank cheque each of the
// employee and the guarantor is kept as security). The employee's own details
// are not copied here: they come from the employee card.
const cheque = { bank: text, number: text };
const loanFormSchema = new mongoose.Schema(
  {
    loanDate: text, // date of the loan form / agreement, "YYYY-MM-DD"
    monthlySalary: { type: Number, default: null }, // as on that date
    bankBranch: text,
    guarantor: { name: text, relation: text, mobile: text, idNo: text, address: text },
    employeeCheque: cheque,
    guarantorCheque: cheque,
    // Loan before this one, as it stood when the form was filled; null = none.
    previousLoan: {
      type: new mongoose.Schema({ date: text, amount: Number, balance: Number, emisPaid: Number, emisLeft: Number }, { _id: false }),
      default: null
    }
  },
  { _id: false }
);

const loanRequestSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    code: text, // employee code on the master (EMP_00012), when there is one
    name: text,
    department: text,
    section: text,

    // What the employee asked for.
    amount: { type: Number, required: true },
    months: { type: Number, required: true },
    emi: { type: Number, required: true }, // amount / months, rounded up
    reason: text,

    status: { type: String, enum: ["Pending", "Approved", "Rejected", "Cancelled"], default: "Pending" },
    appliedBy: text, // "employee app"

    // What HR approved (may differ from what was asked).
    approvedAmount: { type: Number, default: null },
    approvedMonths: { type: Number, default: null },
    approvedEmi: { type: Number, default: null },
    startMonth: text, // first EMI month, "YYYY-MM"

    loanNo: text, // "LN-0001", given on approval and never used again
    form: { type: loanFormSchema, default: null },
    chequesReturnedOn: text, // both security cheques given back, "YYYY-MM-DD"

    decidedBy: text, // HR username
    decidedAt: { type: Date, default: null },
    remarks: text, // HR's note to the employee (why rejected, etc.)

    // After approval: money given, then paid back (loanCalc.js works out the
    // balance and schedule from these). paidOn "" = not given yet.
    paidOn: text, // "YYYY-MM-DD"
    paidMode: text,
    paidRef: text, // cheque / UTR number
    payments: { type: [paymentSchema], default: [] },
    skips: { type: [{ _id: false, month: String, reason: String, by: String, at: Date }], default: [] },
    // One month's EMI agreed at another amount (Change EMI); the difference moves to the end.
    emiChanges: { type: [{ _id: false, month: String, amount: Number, reason: String, by: String, at: Date }], default: [] },
    closedAt: { type: Date, default: null }, // fully paid back
    history: { type: [{ _id: false, at: Date, by: String, text: String }], default: [] } // who did what (HR only)
  },
  // optimisticConcurrency: two people saving the same loan at once: the second is refused.
  { timestamps: true, collection: "loan_requests", optimisticConcurrency: true }
);
loanRequestSchema.index({ employeeId: 1, createdAt: -1 });
loanRequestSchema.index({ status: 1, createdAt: -1 });
loanRequestSchema.index({ loanNo: 1 }, { unique: true, partialFilterExpression: { loanNo: { $gt: "" } } });

export const LoanRequest = mongoose.model("LoanRequest", loanRequestSchema);

// Last loan number given out: one document, { _id: "loan", last }.
export const LoanCounter = mongoose.model(
  "LoanCounter",
  new mongoose.Schema({ _id: String, last: { type: Number, default: 0 } }, { collection: "loan_counters", versionKey: false })
);
