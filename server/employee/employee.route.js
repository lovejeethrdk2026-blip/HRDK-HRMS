import express from "express";
import {
  createEmployee,
  exitEmployee,
  listEmployees,
  rejoinEmployee,
  reviseSalary,
  bulkReviseSalary,
  undoSalaryRevision,
  bulkUndoSalaryRevision,
  bulkTransferDepartment,
  bulkTransferState,
  transferDepartment,
  transferEmployee,
  undoExit,
  updateEmployee
} from "./employee.controller.js";
import { updateDetails } from "./bulkDetails.js";
import { todaysBirthdays } from "./birthdays.js";
import { getSalarySheet } from "./salarySheet.js";
import { MAX_DOCUMENT_BYTES, deleteDocument, getDocument, setDocumentLock, uploadDocument } from "./employeeDocuments.js";
import { isLoggedIn } from "../middleware/auth.js";
import {
  appPasswordStatus,
  generateAppPasswords,
  listAppLogins,
  listAppPhones,
  logOutAppPhone,
  setAppAccess,
  setAppPassword
} from "../portal/appPasswords.js";
import { monthPayHistory } from "../portal/monthPay.js";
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

// Everything here needs an HRMS sign-in: employee records hold Aadhaar, PAN,
// bank and salary, and this server is on the internet (Render).
router.use(isLoggedIn);

// Employees page.
router.get("/", cacheGet(["employees", "fnf", "loans"], 2 * MIN), listEmployees);
// Dashboard > Today's birthdays.
router.get("/birthdays", todaysBirthdays);
// App logins page: every employee's app password state, and new first
// passwords for many at once.
router.get("/app-logins", allowed("employees.add"), listAppLogins);
router.post("/app-logins/generate", allowed("employees.add"), express.json(), generateAppPasswords);
router.post("/app-logins/access", allowed("employees.add"), express.json(), setAppAccess);
// App logins page: phones logged in to the app, and logging one out.
router.get("/app-logins/phones", allowed("employees.add"), listAppPhones);
router.delete("/app-logins/phones/:id", allowed("employees.add"), logOutAppPhone);
// Employees page > Download salary sheet: pay by Daily Register days, ?month=YYYY-MM.
router.get("/salary-sheet", getSalarySheet);
// Add Employee page.
router.post("/", createEmployee);
// Edit button on an Employees card.
router.put("/:employeeId", updateEmployee);
// Transfer button on an Employees card: move to another state.
router.post("/:employeeId/transfer", transferEmployee);
// Department transfer button on an Employees card.
router.post("/:employeeId/department-transfer", transferDepartment);
// Salary revision button on an Employees card: a new CTC with no transfer.
router.post("/:employeeId/salary-revision", reviseSalary);
// Employees > Bulk increment: raise many employees' CTC by a % or an amount.
// Before "/:employeeId/..." routes would not clash, but kept here with the
// other salary routes. Signed in, with "Salary revision and transfers".
router.post("/bulk-salary-revision", isLoggedIn, allowed("employees.transfer"), bulkReviseSalary);
// Bulk increment > Undo: take one saved bulk increment back. Body { batch }.
router.post("/bulk-salary-revision/undo", isLoggedIn, allowed("employees.transfer"), bulkUndoSalaryRevision);
// Undo on the newest Salary revision of an Employees card.
router.post("/:employeeId/undo-salary-revision", allowed("employees.transfer"), undoSalaryRevision);
// Employees > Department change: move many employees to one department at once.
router.post("/bulk-department-transfer", isLoggedIn, allowed("employees.transfer"), bulkTransferDepartment);
// Employees > State change: move many employees to one state at once.
router.post("/bulk-state-transfer", isLoggedIn, allowed("employees.transfer"), bulkTransferState);
// Employees > Update details: some details of many employees at once.
router.post("/bulk-details", allowed("employees.add"), updateDetails);
// Exit button on an Employees card: they left (record kept, histories closed).
router.post("/:employeeId/exit", exitEmployee);
// Rejoin button on a left employee's card: same code, histories open again.
router.post("/:employeeId/rejoin", rejoinEmployee);
// Undo exit button: an exit entered by mistake.
router.post("/:employeeId/undo-exit", undoExit);
// Add Employee > Documents: PDF / JPG / PNG / Excel files, one per request as the raw body.
// Login required: these are Aadhaar / PAN / bank papers.
router.post(
  "/:employeeId/documents",
  isLoggedIn,
  express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES }),
  uploadDocument
);
router.get("/:employeeId/documents/:documentId", isLoggedIn, getDocument);
router.delete("/:employeeId/documents/:documentId", isLoggedIn, deleteDocument);
// Employees panel > Payroll history: HRMS's own month pay (not BC365).
router.get("/:employeeId/month-pay", allowed("employees.salary"), monthPayHistory);
// Employee app login: see / set the password HR gives (Employees panel).
router.get("/:employeeId/app-password", allowed("employees.add"), appPasswordStatus);
router.put("/:employeeId/app-password", allowed("employees.add"), express.json(), setAppPassword);
// Unlock / lock one document for the employee app (upload it again once).
router.put("/:employeeId/documents-lock", isLoggedIn, express.json(), setDocumentLock);

export default router;
