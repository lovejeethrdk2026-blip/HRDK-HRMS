// ID proofs each kept in their own field: Voter ID, Driving licence, Ration
// card. Older records held one "Other ID" instead (otherId: { type, number });
// that is read as the matching field until the employee is saved again, which
// moves it. A Passport number still lives in otherId.
export const ID_PATHS = { "Voter ID": "voterId", "Driving licence": "drivingLicence", "Ration card": "rationCard" };

const TYPE_OF = Object.fromEntries(Object.entries(ID_PATHS).map(([type, path]) => [path, type]));

export const isIdPath = (path) => path in TYPE_OF;

// The employee's number at one of those paths, old records included.
export function idNumber(employee, path) {
  const old = employee?.otherId;
  return employee?.[path] || (old?.type && old.type === TYPE_OF[path] ? old.number || "" : "");
}

// Moves an old-style otherId into its own field on `record`, in place.
// previous: the saved employee when editing.
export function moveOtherId(record, previous = null) {
  for (const old of [record.otherId, record.otherId ? null : previous?.otherId]) {
    const path = ID_PATHS[old?.type];
    if (!path) continue;
    if (!record[path] && !(previous?.[path]) && old.number) record[path] = old.number;
    record.otherId = { type: "", number: "" };
  }
}
