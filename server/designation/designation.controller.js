import Designation from "./models/Designation.js";

// Designation page: the list of designations, added and deleted there and
// kept in models/Designation.js. Add / Edit Employee offers them as a
// dropdown. Like the Department page's list, names match ignoring case
// ("Executive" and "EXECUTIVE" are one) and keep the case they were typed in.

const byName = (a, b) => a.name.localeCompare(b.name);

// Trimmed, single-spaced, case kept as typed.
function cleanName(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
const sameName = (name) => new RegExp(`^\\s*${escapeRegExp(name)}\\s*$`, "i");

const MAX_NAME = 80;

// GET /api/designations -> { designations: [{ name }] }, A to Z.
async function listDesignations(req, res) {
  const docs = await Designation.find({}, { _id: 0, name: 1 }).lean();
  res.json({ designations: docs.map(({ name }) => ({ name })).sort(byName) });
}

// POST /api/designations { name } -> { name }, or { names: [...] } to add
// several at once (the page's "Add all" for designations employees already
// have) -> { added: [names], skipped: [names already there] }.
async function createDesignation(req, res) {
  if (Array.isArray(req.body?.names)) {
    const added = [];
    const skipped = [];
    const seen = new Set();
    for (const raw of req.body.names.slice(0, 500)) {
      const name = cleanName(raw);
      if (!name || name.length > MAX_NAME || seen.has(name.toUpperCase())) continue;
      seen.add(name.toUpperCase());
      if (await Designation.exists({ name: sameName(name) })) skipped.push(name);
      else {
        await Designation.create({ name });
        added.push(name);
      }
    }
    return res.status(201).json({ added, skipped });
  }

  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ message: "Designation name is required" });
  if (name.length > MAX_NAME) return res.status(400).json({ message: `Keep the designation under ${MAX_NAME} letters` });
  if (await Designation.exists({ name: sameName(name) })) {
    return res.status(409).json({ message: `Designation "${name}" already exists` });
  }
  const created = await Designation.create({ name });
  res.status(201).json({ name: created.name });
}

// DELETE /api/designations/:name -> 204. Employees keep their designation.
async function deleteDesignation(req, res) {
  const name = cleanName(req.params.name);
  const doc = await Designation.findOne({ name: sameName(name) });
  if (!doc) return res.status(404).json({ message: `Designation "${name}" not found` });
  await doc.deleteOne();
  res.status(204).end();
}

export { listDesignations, createDesignation, deleteDesignation };
