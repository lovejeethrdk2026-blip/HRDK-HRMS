import express from "express";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import {
  applyLeave,
  cancelLeave,
  createType,
  decideLeave,
  listApplications,
  listBalances,
  listEmployees,
  listQuotas,
  listTypes,
  setAdjustment,
  setAdjustments,
  setQuotas,
  updateType
} from "./leave.controller.js";
import { cacheGet } from "../utils/memo.js";

const MIN = 60 * 1000;

// Signed-in users whose role has one of these permissions (admins always do).
const allowed =
  (...keys) =>
  async (req, res, next) => {
    try {
      const { permissions } = await accessFor(req.session.role);
      if (keys.some((key) => permissions.includes(key))) return next();
      res.status(403).json({ message: "You are not allowed to do this" });
    } catch (error) {
      next(error);
    }
  };

const router = express.Router();
router.use(isLoggedIn);

// Leave types (Leave > Leave Types). The Attendance Register reads them too
// (its mark buttons and day salary).
router.get("/types", allowed("leave.view", "attendance.view"), cacheGet("leave", 2 * MIN), listTypes);
router.post("/types", allowed("leave.manage"), createType);
router.put("/types/:code", allowed("leave.manage"), updateType);

// Employees leave can be applied for (COSEC master, user's departments).
router.get("/employees", allowed("leave.view"), listEmployees);

// Applications: apply, then approve / reject; cancel a pending or approved one.
router.get("/applications", allowed("leave.view"), listApplications);
router.post("/applications", allowed("leave.apply"), applyLeave);
router.post("/applications/:id/decision", allowed("leave.approve"), decideLeave);
router.post("/applications/:id/cancel", allowed("leave.approve"), cancelLeave);

// Balances per financial year, and a per-employee adjustment (carry forward etc.).
// The Attendance Register reads them too (days left on its leave mark buttons).
router.get("/balances", allowed("leave.view", "attendance.view"), cacheGet(["leave", "marks", "fnf"], 2 * MIN), listBalances);
router.put("/adjustments", allowed("leave.manage"), setAdjustment);
router.put("/adjustments/bulk", allowed("leave.manage"), setAdjustments);

// Each employee's own days a year (Leave > Employee Leave Setup); the
// Attendance Register reads them to switch off leave an employee doesn't get.
router.get("/quotas", allowed("leave.view", "attendance.view"), listQuotas);
router.put("/quotas", allowed("leave.manage"), setQuotas);

export default router;
