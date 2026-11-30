import express from "express";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { cancelRequest, decideRequest, listRequests } from "./loan.controller.js";

// ADMIN Employee Loan page: loan requests employees sent from the app.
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

export default router;
