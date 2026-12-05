import express from "express";
import { authorize, isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { getEstimate, getRules, getWorking, putDeclaration, putPrevEmployer, putRules } from "./tax.controller.js";
import { cacheGet } from "../utils/memo.js";

// Income Tax menu: TDS Working, Declarations (tax.view / tax.edit) and Tax
// Rules (anyone with tax.view may read them; only admins change them).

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

router.get("/rules", allowed("tax.view"), getRules);
router.put("/rules/:fy", authorize("admin"), putRules);
router.get("/working", allowed("tax.view"), cacheGet(["tax", "employees", "fnf", "payroll"], 2 * 60 * 1000), getWorking);
// Add Employee's TDS check: whoever may add employees (or see tax).
router.get("/estimate", allowed("employees.add", "tax.view"), getEstimate);
router.put("/prev-employer", allowed("employees.add", "tax.edit"), putPrevEmployer);
router.put("/declarations/:fy/:employeeId", allowed("tax.edit"), putDeclaration);

export default router;
