// ID proofs of an employee, one number each. Older records held one "Other ID"
// instead (otherId: { type, number }), read here as the matching one until the
// employee is saved again (server/employee/idProofs.js moves it). A Passport
// number still lives in otherId.
const TYPE_OF = { voterId: "Voter ID", drivingLicence: "Driving licence", rationCard: "Ration card" };

export const isIdPath = (path) => path in TYPE_OF;

export function idNumber(employee, path) {
  const old = employee?.otherId;
  return employee?.[path] || (old?.type && old.type === TYPE_OF[path] ? old.number || "" : "");
}

export const passportNumber = (employee) => (employee?.otherId?.type === "Passport" ? employee.otherId.number || "" : "");
