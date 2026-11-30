import mongoose from "mongoose";

// Employee Loan: a loan an employee asks for from the employee app
// (HRDK-EMP-APP), which HR approves or rejects on the ADMIN Employee Loan page.
// employeeId is the COSEC / Matrix ID the employee logs in with (the same ID
// the Daily Register and Leave use). Amounts in rupees, months as "YYYY-MM".

const text = { type: String, default: "" };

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

    decidedBy: text, // HR username
    decidedAt: { type: Date, default: null },
    remarks: text // HR's note to the employee (why rejected, etc.)
  },
  { timestamps: true, collection: "loan_requests" }
);
loanRequestSchema.index({ employeeId: 1, createdAt: -1 });
loanRequestSchema.index({ status: 1, createdAt: -1 });

export const LoanRequest = mongoose.model("LoanRequest", loanRequestSchema);
