import "dotenv/config";

import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";

import connectDB from "./config/db.js";
import sessionMiddleware from "./config/session.js";
import compression from "compression";
import { startAttendanceWatcher } from "./dailyRegister/attendanceWatcher.js";
import { warmAttendanceCache } from "./dailyRegister/attendanceCache.js";
import { warmHeadCounts } from "./dailyRegister/headCountCache.js";
import { storedLatestDays } from "./dailyRegister/dailyRegister.controller.js";
import { startCosecSync } from "./dailyRegister/cosecSync.js";
import { startPaySheetApp } from "./paySheet/paySheetApp.js";
import dailyRegisterRoutes from "./dailyRegister/dailyRegister.route.js";
import attendanceMarkRoutes from "./attendanceMarks/attendanceMarks.route.js";
import payComponentRoutes from "./payComponents/payComponents.route.js";
import salaryRoutes from "./salary/salary.route.js";
import departmentRoutes from "./department/department.route.js";
import designationRoutes from "./designation/designation.route.js";
import employeeRoutes from "./employee/employee.route.js";
import paySheetRoutes from "./paySheet/paySheet.route.js";
import { startPaySheetWarmup } from "./paySheet/paySheet.controller.js";
import { startBoilerReturnWarmup } from "./paySheet/boilerReturn.controller.js";
import userRoutes from "./users/users.route.js";
import roleRoutes from "./roles/roles.route.js";
import driveRoutes from "./drive/drive.route.js";
import leaveRoutes from "./leave/leave.route.js";
import loanRoutes from "./loan/loan.route.js";
import fnfRoutes from "./fnf/fnf.route.js";
import holidayRoutes from "./holidays/holidays.route.js";
import payrollSettingsRoutes from "./payrollSettings/payrollSettings.route.js";
import appSettingsRoutes from "./appSettings/appSettings.route.js";
import meRoutes from "./portal/me.route.js";
import chatRoutes from "./chat/chat.route.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";
import { trackLastSeen } from "./middleware/lastSeen.js";
import { liveSaves, startLive } from "./live/live.js";
import { checkOrigin, cleanInput, loginGuard, securityHeaders } from "./middleware/security.js";

const app = express();
// Render sits in front as an https proxy: real visitor IP (login limits) and
// https (Secure cookie) come from its X-Forwarded-* headers.
if (process.env.RENDER === "true") app.set("trust proxy", 1);
app.disable("x-powered-by"); // do not tell attackers which server this is
app.use(securityHeaders);

// The employee app's API (/api/me) uses login keys, not cookies, so any origin
// may call it (the app's web preview runs on its own port). Everything else
// only from the admin site.
// CLIENT_ORIGIN may list several sites, comma-separated (e.g. local dev and the
// Render admin site). Named sites may send the login cookie (credentials).
const adminOrigins = (process.env.CLIENT_ORIGIN || "")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);
// No CLIENT_ORIGIN on Render = no other site may call the admin API (safe
// default); locally any site may, for development.
const adminCors = adminOrigins.length
  ? cors({ origin: adminOrigins, credentials: true })
  : cors({ origin: process.env.RENDER === "true" ? false : "*" });
const appCors = cors({ origin: true });
app.use((req, res, next) => (req.path.startsWith("/api/me/") ? appCors : adminCors)(req, res, next));
// gzip: a month of the Daily Register or a year of Pay Sheet is 1-2 MB of
// JSON, about a tenth of that compressed -- matters once deployed.
app.use(compression());
// Save salary sends every employee's salary of a month in one go.
app.use("/api/salary", express.json({ limit: "2mb" }));
// Update details sends the filled rows of up to 1000 employees.
app.use("/api/employees/bulk-details", express.json({ limit: "2mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(cleanInput); // no MongoDB operators ("$...") from outside
app.use(checkOrigin(adminOrigins)); // admin saves only from the admin site (CSRF)
app.use(sessionMiddleware);
// Users page green dot: when each logged-in user was last active.
app.use(trackLastSeen);
// Saves tell open admin pages to reload (live/live.js, Socket.IO).
app.use(liveSaves);

// Wrong logins: 5 per user name / 20 per IP in 15 minutes, then a 15-minute pause.
// The app login also pauses one employee after 5 (portal/appPasswords.js).
app.post("/api/users/login", loginGuard({ name: "admin", userOf: (req) => req.body?.username, perUser: 5, perIp: 20 }));
app.post("/api/users/setup", loginGuard({ name: "setup", perIp: 10 }));
app.post("/api/me/auth/login", loginGuard({ name: "app", userOf: (req) => req.body?.employeeId, perUser: 10, perIp: 30 }));
app.post("/api/me/auth/refresh", loginGuard({ name: "refresh", perIp: 30 }));
app.use("/api/users", userRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/attendance", dailyRegisterRoutes);
// Attendance Register: saved marks (P, H/D, A, leave) and closed months.
app.use("/api/attendance-marks", attendanceMarkRoutes);
app.use("/api/pay-components", payComponentRoutes); // Add-on / Less-on page + Monthly Salary
app.use("/api/salary", salaryRoutes); // Monthly Salary: Save salary, Paid / Failed
app.use("/api/employees", employeeRoutes);
app.use("/api/departments", departmentRoutes);
app.use("/api/designations", designationRoutes); // Designation page + Add Employee dropdown
app.use("/api/paysheets", paySheetRoutes);
// Google Drive for employee documents (Users page).
app.use("/api/drive", driveRoutes);
app.use("/api/leave", leaveRoutes);
app.use("/api/loans", loanRoutes); // Employee Loan page: loan requests from the app
app.use("/api/fnf", fnfRoutes); // F&F Settlement: full and final settlement of employees who left
// Company holidays: Diwali, Holi, 15 August ... (Holidays page).
app.use("/api/holidays", holidayRoutes);
// PF / ESIC / PT rates and switches for the salary formulas (HR only to change).
app.use("/api/payroll-settings", payrollSettingsRoutes);
app.use("/api/app-settings", appSettingsRoutes);
app.use("/api/me", meRoutes);
app.use("/api/chat", chatRoutes);

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// The built admin app (ADMIN/dist, from `npm run build` in ADMIN), so the
// whole HRMS opens fast from this one port. File names under /assets carry a
// content hash, so browsers may keep them for a year; index.html is always
// re-checked so a new build shows up on the next load.
const adminDist = fileURLToPath(new URL("../ADMIN/dist", import.meta.url));
if (existsSync(path.join(adminDist, "index.html"))) {
  app.use(
    "/assets",
    express.static(path.join(adminDist, "assets"), { immutable: true, maxAge: "365d", fallthrough: false })
  );
  app.use(express.static(adminDist, { index: "index.html", setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") }));
}

// Must come after every route: unknown URLs, then every error passed to next().
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

// Independent of MongoDB: the Pay Sheet pages read BC365 through that app.
startPaySheetApp();

connectDB()
  .then(() => {
    startAttendanceWatcher();
    // This month's Daily Register read ahead into memory.
    warmAttendanceCache();
    // ...and the Dashboard's head count for this financial year.
    warmHeadCounts();
    // ...and each employee's newest day (Daily Register > Latest).
    storedLatestDays().catch((error) => console.error("Latest view warm-up failed:", error.message));
    // Raw COSEC punches -> this app's per-day attendance records.
    startCosecSync();
    // Current year's Pay Sheets fetched ahead, so the pages open at once.
    startPaySheetWarmup();
    // ...and this year's Boiler Return built from them, saved for Render.
    startBoilerReturnWarmup();

    // One HTTP server for the API and the live-refresh socket (live/live.js).
    const server = http.createServer(app);
    startLive(server, adminOrigins);
    server.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("MongoDB connection error:", error);
  });
