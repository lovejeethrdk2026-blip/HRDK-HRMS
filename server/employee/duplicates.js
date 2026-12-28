import EmployeeProfile from "./models/EmployeeProfile.js";

// Aadhaar, PAN and bank account number belong to one employee only (HR,
// 2026-12-28). Checked on Add Employee, bulk upload, Edit and the employee
// app's own correction. Employees who have left count too: someone coming back
// is a Rejoin, not a new record. Family members' and PF nominees' numbers are
// not compared.
const UNIQUE_PATHS = {
  aadhaarNo: "Aadhaar Number",
  pan: "PAN Number",
  "bank.accountNo": "Bank Account Number"
};

const valueAt = (record, path) => String(path.split(".").reduce((node, key) => node?.[key], record) ?? "").trim();

// record: the values about to be saved. previous: the saved employee when
// editing; a number they already have is not checked again, so a duplicate
// from before this rule does not stop other edits of that employee.
// Returns [{ field, message, employeeId, name }], one per number that another
// employee has (employeeId and name are that employee's); [] when none.
export async function findDuplicates(record, previous = null) {
  const found = await Promise.all(
    Object.entries(UNIQUE_PATHS).map(async ([field, label]) => {
      const value = valueAt(record, field);
      if (!value || (previous && value === valueAt(previous, field))) return null;
      const other = await EmployeeProfile.findOne({
        [field]: value,
        ...(previous && { employeeId: { $ne: previous.employeeId } })
      })
        .select("employeeId name")
        .lean();
      return other && { field, message: `This ${label} already exists in the system.`, employeeId: other.employeeId, name: other.name };
    })
  );
  return found.filter(Boolean);
}

// The 409 answer for HR: says whose number it is, and which form fields are wrong.
export const duplicateAnswer = (duplicates) => ({
  message: duplicates.map((d) => `${d.message} (${d.employeeId} ${d.name})`).join(" "),
  duplicates: duplicates.map((d) => ({ field: d.field, message: `${d.message} (${d.employeeId} ${d.name})` }))
});
