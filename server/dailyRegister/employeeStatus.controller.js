import Employee from "./models/Employee.js";
import EmployeeStatus from "./models/EmployeeStatus.js";
import User from "../users/models/User.js";
import { accessFor } from "../roles/roles.controller.js";
import { registerScope } from "./registerScope.js";
import { ourStatuses } from "./employeeStatus.js";
import { clearEmployeeMaster } from "./attendanceCache.js";
import { forgetArea } from "../utils/memo.js";
import { asyncHandler } from "../utils/asyncHandler.js";

// Daily Register > COSEC Employees: every employee on the COSEC master, with
// COSEC's active flag / leaving date and HR's own Active / Left over it
// (models/EmployeeStatus.js, employeeStatus.js).
//   GET /api/attendance/employee-status   the list
//   PUT /api/attendance/employee-status   { ids, status: "Active" | "Left" | "", leftOn, remark }
//       status "" drops HR's status: the employee follows COSEC again.
// A user with Daily Register departments (Users page) sees and sets only those
// employees (registerScope.js). Saving needs "attendance.status".

const DMY = /^(\d{2})-(\d{2})-(\d{4})$/;

// "31-02-2026" is not a day; years before 2000 are typing mistakes.
function realDay(value) {
  const match = DMY.exec(String(value || ""));
  if (!match) return false;
  const [d, m, y] = match.slice(1).map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
}

export const listEmployeeStatus = asyncHandler(async (req, res) => {
  const scope = await registerScope(req);
  const [rows, statuses] = await Promise.all([
    Employee.find(scope ? { employeeId: { $in: scope.ids } } : {}, {
      _id: 0,
      employeeId: 1,
      name: 1,
      department: 1,
      section: 1,
      isActive: 1,
      leavingDate: 1
    }).lean(),
    ourStatuses()
  ]);
  const employees = rows
    .map((row) => {
      const id = String(row.employeeId);
      const ours = statuses.get(id);
      const cosecLeft = row.isActive === false || Boolean(row.leavingDate);
      return {
        employeeId: id,
        name: row.name || "",
        department: row.department || "",
        section: row.section || "",
        // What the COSEC master says; known false = no active flag sent.
        cosec: {
          status: cosecLeft ? "Left" : "Active",
          known: typeof row.isActive === "boolean" || Boolean(row.leavingDate),
          leavingDate: row.leavingDate || ""
        },
        ours: ours
          ? { status: ours.status, leftOn: ours.leftOn || "", remark: ours.remark || "", by: ours.by || "", at: ours.updatedAt || null }
          : null,
        // What the app goes by: HR's status, else COSEC's.
        status: ours ? ours.status : cosecLeft ? "Left" : "Active",
        leftOn: ours ? (ours.status === "Left" ? ours.leftOn || "" : "") : row.leavingDate || ""
      };
    })
    .sort((a, b) => a.employeeId.localeCompare(b.employeeId, undefined, { numeric: true }));
  res.json({ employees });
});

export const saveEmployeeStatus = asyncHandler(async (req, res) => {
  const { permissions } = await accessFor(req.session.role);
  if (!permissions.includes("attendance.status")) {
    return res.status(403).json({ message: "You are not allowed to set employees Active / Left" });
  }

  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map((id) => String(id).trim()).filter(Boolean))];
  const status = String(req.body?.status ?? "");
  const leftOn = String(req.body?.leftOn ?? "").trim();
  const remark = String(req.body?.remark ?? "").trim().slice(0, 300);
  if (!ids.length || ids.length > 2000) return res.status(400).json({ message: "Pick 1 to 2000 employees" });
  if (!["Active", "Left", ""].includes(status)) return res.status(400).json({ message: "Status must be Active or Left" });
  if (status === "Left" && !realDay(leftOn)) {
    return res.status(400).json({ message: "Left on must be a real day (DD-MM-YYYY, year 2000 on)" });
  }

  const scope = await registerScope(req);
  const outside = scope ? ids.filter((id) => !scope.ids.includes(id)) : [];
  if (outside.length) return res.status(403).json({ message: `Outside your departments: ${outside.slice(0, 5).join(", ")}` });
  const known = new Set((await Employee.find({ employeeId: { $in: ids } }, { _id: 0, employeeId: 1 }).lean()).map((r) => String(r.employeeId)));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) return res.status(404).json({ message: `Not on the COSEC master: ${missing.slice(0, 5).join(", ")}` });

  if (status === "") {
    await EmployeeStatus.deleteMany({ employeeId: { $in: ids } });
  } else {
    const by = (await User.findById(req.session.userId, { username: 1 }).lean())?.username || "";
    await EmployeeStatus.bulkWrite(
      ids.map((employeeId) => ({
        updateOne: {
          filter: { employeeId },
          update: { $set: { employeeId, status, leftOn: status === "Left" ? leftOn : "", remark, by } },
          upsert: true
        }
      })),
      { ordered: false }
    );
  }
  // Read again on next use: HR's statuses, then the master built from them.
  forgetArea("attendance");
  clearEmployeeMaster();
  res.json({ saved: ids.length, status, leftOn: status === "Left" ? leftOn : "" });
});
