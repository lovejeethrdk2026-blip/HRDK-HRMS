import Role from "./models/Role.js";
import User from "../users/models/User.js";
import { ALL_KEYS, DEFAULT_ROLES, EMPLOYEE_SCOPES, PERMISSIONS } from "./permissions.js";
import { memo } from "../utils/memo.js";

// Adds Manager and Viewer the first time, so there is always something to edit.
async function makeDefaultRoles() {
  const have = await Role.find({ name: { $in: DEFAULT_ROLES.map((role) => role.name) } }, { name: 1 }).lean();
  const missing = DEFAULT_ROLES.filter((role) => !have.some((h) => h.name === role.name));
  for (const role of missing) await Role.create(role);
}

// Options the admin has hidden for admins (Roles & Permissions page).
async function adminHidden() {
  const doc = await Role.findOne({ name: "admin" }).lean();
  return doc?.hidden || [];
}

// What a role may do: { permissions, employeeScope }. Admin may do everything
// except the options hidden for admins.
// Asked on almost every request, so kept in memory (utils/memo.js) until a
// role or user is saved (area "users": /api/roles and /api/users saves).
export function accessFor(roleName) {
  return memo("users", `access:${roleName}`, 5 * 60 * 1000, () => readAccess(roleName), { keepOld: true });
}

async function readAccess(roleName) {
  if (roleName === "admin") {
    const hidden = await adminHidden();
    return { permissions: ALL_KEYS.filter((key) => !hidden.includes(key)), employeeScope: "all" };
  }
  const role = await Role.findOne({ name: roleName });
  if (!role) return { permissions: [], employeeScope: "department" };
  return { permissions: role.permissions, employeeScope: role.employeeScope };
}

// GET /api/roles - the permission list and every role, with how many users have it
export const listRoles = async (req, res) => {
  try {
    await makeDefaultRoles();
    // read together, not one after another
    const [roles, hidden, groups] = await Promise.all([
      Role.find({ name: { $ne: "admin" } }).sort({ createdAt: 1 }).lean(),
      adminHidden(),
      User.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }])
    ]);

    // users per role, e.g. { admin: 1, manager: 3 }
    const counts = {};
    for (const g of groups) counts[g._id] = g.count;

    res.json({
      permissions: PERMISSIONS,
      employeeScopes: EMPLOYEE_SCOPES,
      adminUsers: counts.admin || 0,
      adminPermissions: ALL_KEYS.filter((key) => !hidden.includes(key)),
      roles: roles.map((role) => ({ ...role, users: counts[role.name] || 0 }))
    });
  } catch (error) {
    (console.error(error), res.status(500).json({ message: "Something went wrong. Please try again." }));
  }
};

// POST /api/roles - create a role, e.g. { label: "Accounts" }. Starts with nothing allowed.
export const createRole = async (req, res) => {
  try {
    const label = String(req.body.label || "").trim();
    if (!label) {
      return res.status(400).json({ message: "Role name is required" });
    }

    // "Sales Executive" -> "sales-executive"
    const name = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!name || name === "admin") {
      return res.status(400).json({ message: "Pick another role name" });
    }
    if (await Role.findOne({ name })) {
      return res.status(400).json({ message: `Role "${label}" already exists` });
    }

    const role = await Role.create({ name, label });
    res.status(201).json({ ...role.toObject(), users: 0 });
  } catch (error) {
    (console.error(error), res.status(500).json({ message: "Something went wrong. Please try again." }));
  }
};

// PUT /api/roles/:name - save what a role may do: { permissions: [...], employeeScope }
export const updateRole = async (req, res) => {
  try {
    // Admin: { permissions } is what admins keep; the rest is stored as hidden.
    if (req.params.name === "admin") {
      const { permissions } = req.body;
      if (!Array.isArray(permissions)) return res.status(400).json({ message: "permissions must be a list" });
      const hidden = ALL_KEYS.filter((key) => !permissions.includes(key));
      await Role.updateOne(
        { name: "admin" },
        { $set: { hidden }, $setOnInsert: { label: "Admin", employeeScope: "all", permissions: [] } },
        { upsert: true }
      );
      return res.json({ name: "admin", permissions: ALL_KEYS.filter((key) => !hidden.includes(key)) });
    }

    const role = await Role.findOne({ name: req.params.name });
    if (!role) {
      return res.status(404).json({ message: "Role not found" });
    }

    const { permissions, employeeScope } = req.body;
    if (Array.isArray(permissions)) {
      role.permissions = permissions.filter((key) => ALL_KEYS.includes(key)); // only known keys
    }
    if (employeeScope) {
      role.employeeScope = employeeScope;
    }

    await role.save();
    res.json(role);
  } catch (error) {
    (console.error(error), res.status(500).json({ message: "Something went wrong. Please try again." }));
  }
};
