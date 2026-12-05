import mongoose from "mongoose";

// HR's own Active / Left for a COSEC employee (Daily Register > COSEC
// Employees). Wins over the COSEC master's active flag and leaving date
// everywhere this app asks whether someone still works here; the COSEC sync
// never writes here. No row = follow COSEC.
const employeeStatusSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true, unique: true }, // COSEC ID
    status: { type: String, enum: ["Active", "Left"], required: true },
    leftOn: { type: String, default: "" }, // "DD-MM-YYYY", last working day (Left only)
    remark: { type: String, default: "" },
    by: { type: String, default: "" } // user name of who saved it
  },
  { timestamps: true, collection: "employee_statuses" }
);

export default mongoose.model("EmployeeStatus", employeeStatusSchema);
