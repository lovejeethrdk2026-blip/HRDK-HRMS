import mongoose from "mongoose";

// One F&F (Full and Final) settlement: one per exit of one employee
// (employeeId = the Employees page code, lastWorkingDay "DD-MM-YYYY" = that
// exit's). While Draft the figures are worked out afresh each time it opens,
// with HR's inputs and changed amounts on top; Approve freezes them in
// `snapshot`, so Approved and Paid settlements never change underneath.
// Status: Draft -> Approved (Send back -> Draft) -> Paid.

const text = { type: String, default: "" };

const fnfSettlementSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true },
    lastWorkingDay: { type: String, required: true },
    cosecId: text,
    name: text,
    department: text,

    status: { type: String, enum: ["Draft", "Approved", "Paid"], default: "Draft" },

    // HR's inputs (null = worked out): paidDays, encashDays { PL: n },
    // noticeShortDays, loanBalance.
    inputs: { type: Object, default: {} },
    // Changed amounts: { [lineKey]: { amount, remark } }.
    overrides: { type: Object, default: {} },
    // Lines HR added: [{ id, side: "earning" | "deduction", label, amount, remark }].
    extras: { type: Array, default: [] },
    notes: text,

    // Net of the last save / approval, for the list.
    net: { type: Number, default: null },

    // Frozen at approval: { facts, lines, totals, warnings, rules }.
    snapshot: { type: Object, default: null },
    approvedBy: text,
    approvedAt: { type: Date, default: null },
    paidOn: text, // "DD-MM-YYYY"
    paymentRef: text, // BC365 voucher / bank reference
    paidBy: text,

    // Every step: [{ at, by, action, note }].
    history: { type: Array, default: [] }
  },
  { timestamps: true, collection: "fnf_settlements" }
);
fnfSettlementSchema.index({ employeeId: 1, lastWorkingDay: 1 }, { unique: true });

export const FnfSettlement = mongoose.model("FnfSettlement", fnfSettlementSchema);
