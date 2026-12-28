import express from "express";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import {
  addExtraPayment,
  cancelRequest,
  decideRequest,
  listRequests,
  loanDetails,
  loanRegister,
  monthEmis,
  payOut,
  recordEmis,
  removePayment,
  saveCheques,
  saveForm,
  skipMonth,
  changeEmi,
  undoEmiChange,
  undoPayOut,
  undoSkip
} from "./loan.controller.js";

// ADMIN Employee Loan page: loan requests employees sent from the app, the
// loans given, and the EMIs paid back each month.
// (The employee's own side is /api/me/loans, portal/me.route.js.)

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

router.get("/requests", allowed("loans.view"), listRequests);
router.post("/requests/:id/decision", allowed("loans.approve"), decideRequest);
router.post("/requests/:id/cancel", allowed("loans.approve"), cancelRequest);
router.get("/requests/:id/details", allowed("loans.approve"), loanDetails);
router.put("/requests/:id/form", allowed("loans.approve"), saveForm);
router.post("/requests/:id/cheques", allowed("loans.approve"), saveCheques);
router.get("/register", allowed("loans.approve"), loanRegister);
router.post("/requests/:id/payout", allowed("loans.approve"), payOut);
router.delete("/requests/:id/payout", allowed("loans.approve"), undoPayOut);
router.post("/requests/:id/payments", allowed("loans.approve"), addExtraPayment);
router.delete("/requests/:id/payments/:paymentId", allowed("loans.approve"), removePayment);
router.post("/requests/:id/skips", allowed("loans.approve"), skipMonth);
router.delete("/requests/:id/skips/:month", allowed("loans.approve"), undoSkip);
router.post("/requests/:id/emi-changes", allowed("loans.approve"), changeEmi);
router.delete("/requests/:id/emi-changes/:month", allowed("loans.approve"), undoEmiChange);
router.get("/emis", allowed("loans.view"), monthEmis);
router.post("/emis", allowed("loans.approve"), recordEmis);

export default router;
