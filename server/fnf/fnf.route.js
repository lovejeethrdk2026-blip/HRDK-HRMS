import express from "express";
import { authorize, isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import {
  approve,
  deleteDraft,
  getRules,
  getSettlement,
  listSettlements,
  markPaid,
  putRules,
  saveDraft,
  sendBack
} from "./fnf.controller.js";
import { cacheGet } from "../utils/memo.js";

const MIN = 60 * 1000;

// Payroll > F&F Settlement: full and final settlement of employees who left.
// fnf.view sees (salaries shown), fnf.edit prepares drafts, fnf.approve
// approves, sends back and marks paid. F&F Rules: read with fnf.view, only
// admins change them.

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

router.get("/rules", allowed("fnf.view"), cacheGet(["fnf", "leave"], 2 * MIN), getRules);
router.put("/rules", authorize("admin"), putRules);

router.get("/", allowed("fnf.view"), listSettlements);
router.get("/:employeeId", allowed("fnf.view"), getSettlement);
router.put("/:employeeId", allowed("fnf.edit"), saveDraft);
router.delete("/:employeeId", allowed("fnf.edit"), deleteDraft);
router.post("/:employeeId/approve", allowed("fnf.approve"), approve);
router.post("/:employeeId/send-back", allowed("fnf.approve"), sendBack);
router.post("/:employeeId/paid", allowed("fnf.approve"), markPaid);

export default router;
