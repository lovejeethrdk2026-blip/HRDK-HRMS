import { FAMILY_PARENT_AGE, ageOn, familyEsicCovered } from "@salary";
import { RowUpload } from "./EmployeeDocuments";

// Add Employee > Family step: father, mother, spouse and any children, and
// whom ESIC covers (rule in server/utils/salaryFormulas.js: parents older than
// 60, spouse and children always). A row counts once it has a name, so the name
// is asked for when anything else in the row is filled. The PF
// nomination is its own step (PfNominees.jsx). Dates here are YYYY-MM-DD
// (date input); the page saves DD-MM-YYYY.

const isoToDmy = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};
const dmyToIso = (dmy) => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dmy || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};

const LABELS = { Father: "Father", Mother: "Mother", Spouse: "Wife / husband", Child: "Child" };

// childNo numbers the children (1, 2, ...) and stays with the child, so their
// Aadhaar file ("Child 2 Aadhaar card") still matches when another is removed.
const blankRow = (relation, childNo = 0) => ({ relation, name: "", dob: "", aadhaar: "", mobile: "", residing: "", address: "", childNo });

// The title a member's Aadhaar file is saved under.
export const aadhaarTitle = (row) =>
  `${row.relation === "Child" ? `Child ${row.childNo}` : row.relation} Aadhaar card`;

// Next free child number: above every child listed and every child file saved.
function nextChildNo(rows, docs) {
  const used = docs.map((doc) => Number(/^Child (\d+) /.exec(doc.title)?.[1] || 0));
  return Math.max(0, ...rows.map((row) => row.childNo || 0), ...used) + 1;
}

// Fresh rows: one each for father, mother and spouse; children are added.
export function emptyFamily() {
  return ["Father", "Mother", "Spouse"].map((relation) => blankRow(relation));
}

// A saved employee's family back into rows (always with the three fixed ones).
export function familyFrom(saved) {
  const rows = (saved || []).map((m) => ({
    relation: m.relation,
    name: m.name || "",
    dob: dmyToIso(m.dob),
    aadhaar: m.aadhaar || "",
    mobile: m.mobile || "",
    residing: m.residing || "",
    address: m.address || "",
    childNo: m.childNo || 0
  }));
  // Children saved before they had numbers.
  for (const row of rows) if (row.relation === "Child" && !row.childNo) row.childNo = nextChildNo(rows, []);
  for (const relation of ["Spouse", "Mother", "Father"]) {
    if (!rows.some((r) => r.relation === relation)) rows.unshift(blankRow(relation));
  }
  const order = { Father: 0, Mother: 1, Spouse: 2, Child: 3 };
  return rows.sort((a, b) => order[a.relation] - order[b.relation]);
}

// Rows with a name, as the server takes them.
export function familyRecord(rows) {
  return rows
    .filter((r) => r.name.trim())
    .map((r) => ({
      relation: r.relation,
      name: r.name.trim(),
      dob: isoToDmy(r.dob),
      aadhaar: r.aadhaar,
      mobile: r.mobile,
      residing: r.residing,
      address: r.residing === "Yes" ? "" : r.address.trim(),
      childNo: r.childNo
    }));
}

export const familyCount = (rows) => rows.filter((r) => r.name.trim()).length;

// Family step: who is in the family, their Aadhaar, and whom ESIC covers.
// savedDocs / pendingDocs: the form's documents, saved and waiting to upload.
export default function FamilyMembers({
  rows,
  onChange,
  esicApplicable,
  employeeId,
  savedDocs,
  onSavedDocsChange,
  pendingDocs,
  onPendingDocsChange
}) {
  const esic = esicApplicable === "Yes";
  const today = new Date().toISOString().slice(0, 10);

  const update = (index, key, value) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));

  return (
    <div className="ae-family">
      <p className="ae-family-rule">
        {esic
          ? `ESIC covers father and mother above ${FAMILY_PARENT_AGE} years, and wife / husband and children always.`
          : "ESIC applicable is not Yes for this employee (Salary structure section), so no family member is covered."}
      </p>
      <div className="ae-family-table" role="table">
        <div className="ae-family-row ae-family-head" role="row">
          <span role="columnheader">Relation</span>
          <span role="columnheader">Name</span>
          <span role="columnheader">Aadhaar no.</span>
          <span role="columnheader">Phone no.</span>
          <span role="columnheader">Aadhaar upload</span>
          <span role="columnheader">Date of birth</span>
          <span role="columnheader">Age</span>
          <span role="columnheader">Lives with employee</span>
          <span role="columnheader">ESIC cover</span>
          <span aria-hidden="true" />
        </div>
        {rows.map((row, i) => {
          const dob = isoToDmy(row.dob);
          const age = ageOn(dob);
          const hasName = Boolean(row.name.trim());
          const title = aadhaarTitle(row);
          const needsName = Boolean(row.aadhaar || row.mobile || row.dob || row.residing || pendingDocs.some((item) => item.title === title));
          const covered = familyEsicCovered({ ...row, dob }, esic);
          const parent = row.relation === "Father" || row.relation === "Mother";
          let cover = "—";
          if (hasName) cover = covered ? "Yes" : "No";
          const why =
            hasName && esic && parent && !covered
              ? age == null
                ? "Add date of birth"
                : `${FAMILY_PARENT_AGE} or under`
              : "";
          return (
            <div className="ae-family-row" role="row" key={title}>
              <span className="ae-family-rel" role="cell">
                {LABELS[row.relation]}
              </span>
              <label className="ae-fam-cell ae-fam-name" role="cell">
                <span className="detail-label ae-fam-label">Name</span>
              <input
                className="detail-input"
                aria-label={`${LABELS[row.relation]} name`}
                placeholder="Name (leave blank if none)"
                required={needsName}
                value={row.name}
                onChange={(e) => update(i, "name", e.target.value)}
              />
              </label>
              <label className="ae-fam-cell ae-fam-aad" role="cell">
                <span className="detail-label ae-fam-label">Aadhaar no.</span>
              <input
                className="detail-input"
                inputMode="numeric"
                maxLength={12}
                pattern="\d{12}"
                title="12 digits"
                aria-label={`${LABELS[row.relation]} Aadhaar no.`}
                placeholder="Aadhaar no."
                value={row.aadhaar}
                onChange={(e) => update(i, "aadhaar", e.target.value.replace(/\D/g, ""))}
              />
              </label>
              <label className="ae-fam-cell ae-fam-phone" role="cell">
                <span className="detail-label ae-fam-label">Phone no.</span>
              <input
                className="detail-input"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                pattern="\d{10}"
                title="10 digits"
                aria-label={`${LABELS[row.relation]} phone no.`}
                placeholder="Phone no."
                value={row.mobile}
                onChange={(e) => update(i, "mobile", e.target.value.replace(/\D/g, ""))}
              />
              </label>
              <div className="ae-fam-cell ae-fam-doc" role="cell">
                <span className="detail-label ae-fam-label">Aadhaar card</span>
              <RowUpload
                title={title}
                label="Upload Aadhaar"
                employeeId={employeeId}
                saved={savedDocs}
                onSavedChange={onSavedDocsChange}
                pending={pendingDocs}
                onPendingChange={onPendingDocsChange}
              />
              </div>
              <label className="ae-fam-cell ae-fam-dob" role="cell">
                <span className="detail-label ae-fam-label">Date of birth</span>
              <input
                className="detail-input"
                type="date"
                max={today}
                aria-label={`${LABELS[row.relation]} date of birth`}
                value={row.dob}
                onChange={(e) => update(i, "dob", e.target.value)}
              />
              </label>
              <span className="ae-fam-cell ae-fam-age" role="cell">
                <span className="detail-label ae-fam-label">Age</span>
                <span className="ae-family-age">{age == null ? "—" : age}</span>
              </span>
              <label className="ae-fam-cell ae-fam-live" role="cell">
                <span className="detail-label ae-fam-label">Lives with employee</span>
              <select
                className="detail-input"
                aria-label={`${LABELS[row.relation]} lives with employee`}
                value={row.residing}
                onChange={(e) => update(i, "residing", e.target.value)}
              >
                <option value="">Select…</option>
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
              </label>
              <span className="ae-fam-cell ae-fam-cover" role="cell">
                <span className="detail-label ae-fam-label">ESIC cover</span>
                <span className={`ae-family-cover${cover === "Yes" ? " is-yes" : ""}`}>{cover}</span>
                {why && <span className="ae-field-note">{why}</span>}
              </span>
              <span className="ae-fam-rm" role="cell">
                {row.relation === "Child" && (
                  <button
                    type="button"
                    className="btn ae-family-remove"
                    aria-label="Remove this child"
                    onClick={() => {
                      onChange(rows.filter((_, j) => j !== i));
                      onPendingDocsChange(pendingDocs.filter((item) => item.title !== title));
                    }}
                  >
                    Remove
                  </button>
                )}
              </span>
              {row.residing === "No" && (
                <input
                  className="detail-input ae-family-address"
                  role="cell"
                  aria-label={`${LABELS[row.relation]} address`}
                  placeholder={`${LABELS[row.relation]}'s address`}
                  value={row.address}
                  onChange={(e) => update(i, "address", e.target.value)}
                />
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="btn" onClick={() => onChange([...rows, blankRow("Child", nextChildNo(rows, savedDocs))])}>
        + Add child
      </button>
    </div>
  );
}

