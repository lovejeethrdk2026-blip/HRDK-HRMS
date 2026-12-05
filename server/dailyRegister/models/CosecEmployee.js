import mongoose from "mongoose";
import { cosecDb } from "../../config/cosecDb.js";

// Employee master maintained by the external COSEC sync (read-only here).
// Employee ID, name, department, section, active flag and leaving date are
// read from it (cosecSync.js copies them into models/Employee.js).
const cosecEmployeeSchema = new mongoose.Schema(
  {
    employeeId: String,
    name: String,
    fullName: String,
    department: String
  },
  {
    strict: false,
    collection: "employees",
    autoIndex: false,
    autoCreate: false
  }
);

export default cosecDb.model("CosecEmployee", cosecEmployeeSchema);
