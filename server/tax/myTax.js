import EmployeeProfile from "../employee/models/EmployeeProfile.js";
import { removeDocumentFile, storeDocument } from "../employee/employeeDocuments.js";
import { TaxDeclaration } from "./models/TaxDeclaration.js";
import { SECTIONS, SECTION_KEYS, fyOf } from "./taxRules.js";
import { amountIn, cleanDeclarationFields, computeWorking, fail, handle, textIn } from "./tax.controller.js";

// Employee app > Me > Income Tax (/api/me/tax, req.employeeId from the login
// key): the employee sees their own tax and TDS for the year, picks the
// regime, declares investments and rent (Form 12BB) and uploads a proof for
// each. HR checks the proofs on ADMIN Income Tax > Tax Declarations.
//
// What the employee may change: their details and every item HR has not
// verified, until HR locks the declaration. A verified item stays as HR left
// it. Proof files are saved as the employee's documents (Google Drive folder,
// as Add Employee > Documents does).

const MAX_APP_ITEMS = 50;

async function profileOf(id) {
  return EmployeeProfile.findOne({ $or: [{ initialsNo: id }, { employeeId: id }] });
}

// What the app shows: the declaration, the tax and TDS worked out exactly as
// on the TDS Working page, and the notes meant for the employee.
async function myTaxView(employeeId) {
  const fy = fyOf();
  const data = await computeWorking({ fy, only: new Set([employeeId]) });
  const row = data.rows[0] || null;
  const d = row?.declaration;
  return {
    fy,
    tdsMonth: data.tdsMonth,
    salaryUpTo: data.upto,
    proofCutoffMonth: data.rules.proofCutoffMonth,
    afterCutoff: data.afterCutoff,
    metroCities: data.rules.metroCities,
    landlordPanRent: data.rules.limits.landlordPanRent,
    sections: SECTIONS.map(({ key, label, old, new: neu, regime, note }) => ({ key, label, old, new: neu, regime, note })),
    // No tax this year and no TDS cut: the app shows a short screen.
    noTax: Boolean(row?.noTax),
    noTaxUpTo: data.noTaxUpTo,
    locked: Boolean(d?.locked),
    declaration: d
      ? {
          regime: d.regime,
          dob: d.dob,
          metro: d.metro,
          parentsSenior: d.parentsSenior,
          landlordName: d.landlordName,
          landlordPan: d.landlordPan,
          prevEmployer: d.prevEmployer,
          otherIncome: d.otherIncome,
          items: d.items.map(({ _id, section, item, declared, proof, status, note, proofName, submittedAt, counted }) => ({
            _id,
            section,
            item,
            declared,
            proof,
            status,
            note: status === "Rejected" ? note : "", // HR's other notes are for HR
            proofName,
            submittedAt,
            counted
          }))
        }
      : null,
    summary: row
      ? {
          applied: row.applied,
          chosen: d.regime,
          better: row.better,
          saving: row.saving,
          newTax: row.tax.new.total,
          oldTax: row.tax.old.total,
          taxable: row.tax[row.applied].taxable,
          yearGross: row.salary.annual.gross,
          required: row.tds.required,
          deducted: row.tds.paid + row.tds.prevTds,
          remaining: row.tds.remaining,
          perMonth: row.tds.perMonth,
          monthsLeft: row.tds.monthsLeft
        }
      : null,
    notes: (row?.flags || []).filter((f) => !f.hr).map((f) => ({ level: f.level, text: f.text.replace(" (ask the employee)", "") }))
  };
}

// GET /api/me/tax
export const getMyTax = handle(async (req, res) => {
  res.json(await myTaxView(req.employeeId));
});

async function openDeclaration(employeeId, fy) {
  const decl = await TaxDeclaration.findOne({ fy, employeeId });
  if (decl?.locked) fail(409, "HR has locked your tax declaration. To change it, ask HR.");
  return decl;
}

// PUT /api/me/tax { regime, dob, metro, parentsSenior, landlordName, landlordPan,
//   prevEmployer: { name, gross, pt, tds }, otherIncome, items: [{ _id?, section, item, declared }] }
// Items not sent are removed (with their proof file), except verified ones.
export const putMyTax = handle(async (req, res) => {
  const employeeId = req.employeeId;
  const fy = fyOf();
  const body = req.body || {};
  const fields = cleanDeclarationFields(body);
  const sent = Array.isArray(body.items) ? body.items : [];
  if (sent.length > MAX_APP_ITEMS) fail(400, `At most ${MAX_APP_ITEMS} items`);

  const decl = await openDeclaration(employeeId, fy);
  const old = new Map((decl?.items || []).map((it) => [String(it._id), it]));
  const kept = new Set();
  const items = [];
  sent.forEach((it, i) => {
    if (!SECTION_KEYS.includes(it?.section)) fail(400, `Item ${i + 1}: pick what it is for`);
    const declared = amountIn(it.declared, `Item ${i + 1} amount`);
    if (!declared) fail(400, `Item ${i + 1}: enter the amount`);
    const item = textIn(it.item, `Item ${i + 1} details`, 200);
    const before = it._id ? old.get(String(it._id)) : null;
    if (!before) {
      items.push({ section: it.section, item, declared, proof: 0, status: "Declared", note: "", by: "app" });
      return;
    }
    kept.add(String(before._id));
    if (before.status === "Verified") {
      items.push(before.toObject()); // HR's check stands
      return;
    }
    const changed = before.section !== it.section || before.item !== item || before.declared !== declared;
    const status = before.status === "Rejected" && changed ? "Declared" : before.status;
    items.push({
      ...before.toObject(),
      section: it.section,
      item,
      declared,
      proof: before.status === "Submitted" ? declared : before.proof,
      status,
      note: status === before.status ? before.note : ""
    });
  });

  // Removed by the employee: verified items stay; others go, proof file too.
  const gone = (decl?.items || []).filter((it) => !kept.has(String(it._id)));
  for (const it of gone.filter((x) => x.status === "Verified")) items.push(it.toObject());
  const goneFiles = gone.filter((x) => x.status !== "Verified" && x.proofFile).map((x) => x.proofFile);
  if (goneFiles.length) {
    const p = await profileOf(employeeId);
    if (p) {
      for (const id of goneFiles) {
        const doc = p.documents.find((x) => x.id === id);
        if (doc) await removeDocumentFile(p, doc).catch((error) => console.error("Tax proof delete:", error.message));
      }
      p.documents = p.documents.filter((x) => !goneFiles.includes(x.id));
      await p.save();
    }
  }

  const p = await EmployeeProfile.findOne({ $or: [{ initialsNo: employeeId }, { employeeId }] }, { employeeId: 1, name: 1 }).lean();
  await TaxDeclaration.findOneAndUpdate(
    { fy, employeeId },
    {
      $set: { ...fields, items, code: p?.employeeId || decl?.code || "", name: p?.name || decl?.name || "", updatedBy: "employee app", appUpdatedAt: new Date() },
      $setOnInsert: { fy, employeeId }
    },
    { upsert: true, new: true, runValidators: true }
  );
  res.json(await myTaxView(employeeId));
});

// POST /api/me/tax/items/:itemId/proof?fileName=..  (raw PDF / JPG / PNG body)
// The proof for one item: saved with the employee's documents, the item becomes
// "Submitted" for HR to check. A new proof replaces the item's old one.
export const uploadMyProof = handle(async (req, res) => {
  const employeeId = req.employeeId;
  const fy = fyOf();
  const decl = await openDeclaration(employeeId, fy);
  const item = decl?.items.id(String(req.params.itemId || ""));
  if (!item) fail(404, "Save the investment first, then add its proof");
  if (item.status === "Verified") fail(409, "HR has already verified this one");
  const p = await profileOf(employeeId);
  if (!p) fail(404, "HR has not created your full profile yet. Ask HR.");

  const section = SECTIONS.find((s) => s.key === item.section);
  req.query.title = `Tax proof ${fy} ${section?.old || item.section} ${item.item}`.slice(0, 60);
  const { document, error } = await storeDocument(p, req);
  if (error) fail(400, error);
  if (item.proofFile) {
    const older = p.documents.find((x) => x.id === item.proofFile);
    if (older) {
      await removeDocumentFile(p, older).catch((e) => console.error("Old tax proof delete:", e.message));
      p.documents = p.documents.filter((x) => x.id !== older.id);
    }
  }
  await p.save();

  item.proofFile = document.id;
  item.proofName = document.originalName;
  item.status = "Submitted";
  item.proof = item.proof || item.declared;
  item.submittedAt = new Date();
  item.note = "";
  decl.appUpdatedAt = new Date();
  decl.updatedBy = "employee app";
  await decl.save();
  res.status(201).json(await myTaxView(employeeId));
});
