import express from "express";
import { createDesignation, deleteDesignation, listDesignations } from "./designation.controller.js";
import { isLoggedIn } from "../middleware/auth.js";
import { accessFor } from "../roles/roles.controller.js";
import { cacheGet } from "../utils/memo.js";

const MIN = 60 * 1000;

// Only a signed-in user whose role has this permission (admins always do).
const allowed = (permission) => async (req, res, next) => {
  try {
    const { permissions } = await accessFor(req.session.role);
    if (permissions.includes(permission)) return next();
    res.status(403).json({ message: "You are not allowed to do this" });
  } catch (error) {
    next(error);
  }
};

const router = express.Router();

// HRMS sign-in needed (this server is on the internet).
router.use(isLoggedIn);

// Designation page and the Add / Edit Employee dropdown. Cached with the
// departments (live area "departments", so a save here refreshes both).
router.get("/", cacheGet("departments", 5 * MIN), listDesignations);
// "+ Add Designation" dialog, and "Add all" for designations employees already have.
router.post("/", allowed("departments.edit"), createDesignation);
// Delete button on a designation.
router.delete("/:name", allowed("departments.edit"), deleteDesignation);

export default router;
