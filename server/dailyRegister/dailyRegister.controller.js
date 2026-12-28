import Attendance from "./models/Attendance.js";
import { runCosecSync, getSyncStatus } from "./cosecSync.js";
import Employee from "./models/Employee.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { registerScope } from "./registerScope.js";
import { applyNightShift, nightShiftIds } from "./nightShift.js";
import NightShiftStaff from "./models/NightShiftStaff.js";
import { employeeMaster, monthRecords } from "./attendanceCache.js";
import { headCounts } from "./headCountCache.js";
import { memo } from "../utils/memo.js";
import { cardCosecIds, employeeShifts, employeeWeeklyOffs } from "./employeeShifts.js";
import Holiday from "../holidays/models/Holiday.js";
import { deviceName } from "./devices.js";
import { approvedLeaveDays } from "../leave/leaveDays.js";

// "YYYY-MM-DD" -> "DD-MM-YYYY"
function toDisplayDate(isoDate) {
  const [y, m, d] = isoDate.split("-");
  return `${d}-${m}-${y}`;
}

// "DD-MM-YYYY" -> comparable number (YYYYMMDD), for sorting in JS instead of
// relying on the derived sortDate field (see note below).
function dateSortKey(displayDate) {
  const [d, m, y] = displayDate.split("-");
  return Number(`${y}${m}${d}`);
}

// YYYYMMDD number -> "DD-MM-YYYY", the inverse of dateSortKey.
function displayDateFromSortKey(sortKey) {
  const s = String(sortKey);
  return `${s.slice(6, 8)}-${s.slice(4, 6)}-${s.slice(0, 4)}`;
}

const PAIR_KEY = /^pair\d+$/;

// ?view=register (the Daily Register): each row cut down to employee ID, name,
// department, date and punch pairs -- no timestamps or whatever else COSEC
// left on the document. Department comes from the employee master copy.
async function toRegisterRows(records) {
  const [master, shifts, leave] = await Promise.all([employeeMaster(), employeeShifts(), approvedLeaveDays()]);

  return records.map((record) => {
    const employee = master.get(String(record.ID)) || {};
    // "Left" when the COSEC master flags the employee inactive or carries a
    // leaving date; "Active" otherwise (also when the master has no row).
    const left = employee.isActive === false || Boolean(employee.leavingDate);
    const row = {
      ID: record.ID,
      NAME: record.NAME,
      department: employee.department || "",
      // COSEC's "Section" (GOLD, SILKY, LASER, ...) is the sub-department.
      subDepartment: employee.section || "",
      status: left ? "Left" : "Active",
      leavingDate: employee.leavingDate || "",
      Date: record.Date
    };
    // Night shift rows run noon to noon (nightShift.js).
    if (record.nightShift) row.nightShift = true;
    // "device": IN/OUT from the ENTRY / EXIT machines; "guess": alternated
    // (no machine recorded). Punches at other machines, with their names.
    row.direction = record.direction || "guess";
    // ENTRY or EXIT machine not working that day (cosecSync.js gateDownDays).
    if (record.gateDown) row.gateDown = true;
    if (record.areaPunches?.length) {
      row.areaPunches = record.areaPunches.map((punch) => ({ time: punch.time, device: deviceName(punch.device) }));
    }
    // Add Employee > Employee shift { in, out } ("HH:mm"): the UI measures
    // late / early / full day against it (server utils/attendanceStats.js).
    const shift = shifts.get(String(record.ID));
    if (shift) row.shift = shift;
    // Approved leave that day (Leave page): { type: "CL", half: false }.
    const onLeave = leave.get(`${record.ID}|${record.Date}`);
    if (onLeave) row.leave = onLeave;
    for (const key of Object.keys(record)) {
      if (PAIR_KEY.test(key)) row[key] = record[key];
    }
    return row;
  });
}

// employeeId -> name from the COSEC master copy, for leave rows without punches.
// Kept 5 minutes in memory (utils/memo.js), like employeeMaster().
function employeeNames() {
  return memo(
    "cosec",
    "employeeNames",
    5 * 60 * 1000,
    async () => {
      const rows = await Employee.find({}, { _id: 0, employeeId: 1, name: 1 }).lean();
      return new Map(rows.map((row) => [String(row.employeeId), row.name || ""]));
    },
    { keepOld: true }
  );
}

const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Today in India as a YYYYMMDD number (dateSortKey's form).
function todaySortKey() {
  const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
}

// Attendance Register (?absent=1): besides the rows with punches, an empty row
// for every employee on the COSEC master that `wanted` lets through (those
// with an HRMS employee card) on every day counted -- the picked
// day, or the month up to today -- so the page can list who was absent. An
// employee who left (inactive) gets rows only up to their leaving date, or
// only days with punches when no leaving date is known.
// Every row is then marked with the kind of day: holidayName (company
// holiday, Holidays page) and weeklyOff (the master's Weekly off, Sunday when
// blank), so a day off is not taken for an absence.
async function withAbsentDays(records, { m, y, day, wanted }) {
  const [master, names] = await Promise.all([employeeMaster(), employeeNames()]);
  const today = todaySortKey();
  const daysInMonth = new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
  const days = (
    day ? [day] : Array.from({ length: daysInMonth }, (_, i) => `${String(i + 1).padStart(2, "0")}-${m}-${y}`)
  ).filter((d) => dateSortKey(d) <= today);
  const have = new Set(records.map((r) => `${r.ID}|${r.Date}`));
  const rows = [...records];
  for (const [id, employee] of master) {
    const left = employee.isActive === false || Boolean(employee.leavingDate);
    // leavingDate is "DD-MM-YYYY" like Date; unreadable = no day.
    const leftOn = left && employee.leavingDate ? dateSortKey(String(employee.leavingDate)) : 0;
    const lastDay = left ? (Number.isFinite(leftOn) ? leftOn : 0) : Infinity;
    for (const d of days) {
      if (dateSortKey(d) > lastDay) continue;
      if (!have.has(`${id}|${d}`) && wanted(id, d)) rows.push({ ID: id, NAME: names.get(id) || "", Date: d });
    }
  }
  rows.sort((a, b) => {
    if (a.ID !== b.ID) return a.ID < b.ID ? -1 : 1;
    return dateSortKey(a.Date) - dateSortKey(b.Date);
  });
  return rows;
}

async function markDayKinds(rows, { m, y }) {
  const [weeklyOffs, holidays] = await Promise.all([
    employeeWeeklyOffs(),
    // Kept in memory (utils/memo.js) until a Holidays page save.
    memo("holidays", `month:${y}-${m}`, 10 * 60 * 1000, () =>
      Holiday.find({ date: { $regex: `^${y}-${m}-` } }, { _id: 0, date: 1, name: 1 }).lean()
    )
  ]);
  const holidayOn = new Map(holidays.map((h) => [toDisplayDate(h.date), h.name]));
  for (const row of rows) {
    const [d, mm, yy] = row.Date.split("-").map(Number);
    const dayName = WEEK_DAYS[new Date(Date.UTC(yy, mm - 1, d)).getUTCDay()];
    if ((weeklyOffs.get(String(row.ID)) || "Sunday") === dayName) row.weeklyOff = true;
    const holiday = holidayOn.get(row.Date);
    if (holiday) row.holidayName = holiday;
  }
  return rows;
}

async function getAttendance(req, res) {
  const { employeeId, date, month } = req.query; // date: YYYY-MM-DD, month: YYYY-MM

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  // The Daily Register asks for a whole month in one go (~6000 slim rows):
  // eleven 500-row pages, one after another, took 10+ seconds.
  const maxLimit = req.query.view === "register" ? 10000 : 500;
  const limit = Math.min(maxLimit, parseInt(req.query.limit, 10) || 100);

  // only the user's own Daily Register department (registerScope.js)
  const scope = await registerScope(req);

  // The Daily Register (a month, or one day) comes from the in-memory month
  // cache (attendanceCache.js) instead of a fresh read from Atlas.
  if (req.query.view === "register" && (month || date)) {
    const [y, m] = (month || date).split("-"); // "YYYY-MM" or "YYYY-MM-DD"
    // A year still being typed in the date box (0020) would list every
    // employee as absent for a month of year 20.
    if (!/^\d{4}$/.test(y) || Number(y) < 2000 || !(Number(m) >= 1 && Number(m) <= 12)) {
      return res.status(400).json({ message: "Pick a date from the year 2000 on." });
    }
    const day = month ? null : toDisplayDate(date);
    const ids = scope ? new Set(scope.ids) : null;
    // Attendance Register (?absent=1): only employees on the HRMS employee
    // master (Employees page), not everyone on the COSEC machines. The Daily
    // Register (punch log) still shows every punch.
    const cards = req.query.absent === "1" ? await cardCosecIds() : null;
    const wanted = (id, rowDate) =>
      (!day || rowDate === day) &&
      (!employeeId || String(id) === String(employeeId)) &&
      (!ids || ids.has(String(id))) &&
      (!cards || cards.has(String(id)));
    const records = (await monthRecords(m, y)).filter((r) => wanted(r.ID, r.Date));
    // An employee on approved leave who did not punch gets a row too, so the
    // register shows the leave instead of leaving them out.
    const have = new Set(records.map((r) => `${r.ID}|${r.Date}`));
    const names = await employeeNames();
    for (const key of (await approvedLeaveDays()).keys()) {
      const [id, rowDate] = key.split("|");
      if (rowDate.slice(3) !== `${m}-${y}` || have.has(key) || !wanted(id, rowDate)) continue;
      records.push({ ID: id, NAME: names.get(id) || "", Date: rowDate });
    }
    records.sort((a, b) => {
      if (a.ID !== b.ID) return a.ID < b.ID ? -1 : 1;
      return dateSortKey(a.Date) - dateSortKey(b.Date);
    });
    // Attendance Register: absent employees too, all in one response (night
    // shift rows are moved to their start day first, so no day is doubled).
    if (req.query.absent === "1") {
      const rows = await withAbsentDays(await applyNightShift(records), { m, y, day, wanted });
      const registerRows = await markDayKinds(await toRegisterRows(rows), { m, y });
      return res.json({ records: registerRows, page: 1, limit: registerRows.length, total: registerRows.length, totalPages: 1 });
    }
    const pageRows = records.slice((page - 1) * limit, page * limit);
    return res.json({
      records: await toRegisterRows(await applyNightShift(pageRows)),
      page,
      limit,
      total: records.length,
      totalPages: Math.ceil(records.length / limit)
    });
  }

  const match = {};
  if (employeeId) match.ID = String(employeeId);
  if (scope) match.ID = { $in: employeeId ? scope.ids.filter((id) => id === String(employeeId)) : scope.ids };
  if (date) match.Date = toDisplayDate(date);

  if (month) {
    const [y, m] = month.split("-"); // already "YYYY-MM", zero-padded
    // Date is stored as "DD-MM-YYYY" -- match the month/year segments as a
    // string pattern directly, instead of comparing the derived sortDate
    // field. sortDate keeps getting wiped by something outside this app
    // (still unresolved), so filtering on it made this silently return
    // zero results whenever that happened; this match never depends on it.
    match.Date = { $regex: `^\\d{2}-${m}-${y}$` };
  }

  // The register view never shows the bookkeeping fields, so they are not fetched.
  const projection =
    req.query.view === "register" ? { sortDate: 0, _id: 0, __v: 0, createdAt: 0, updatedAt: 0 } : { sortDate: 0 };
  // A register page is a whole month and is sorted below anyway. Sorting it in
  // MongoDB too walks the {ID, sortDate} index over every document of every
  // month (35000+ fetches instead of one plain scan), so only paged reads sort.
  const find = Attendance.find(match, projection);
  if (req.query.view !== "register") find.sort({ ID: 1, sortDate: -1 });
  const [records, total] = await Promise.all([
    find
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Attendance.countDocuments(match)
  ]);

  // Re-sort this page's rows in JS by the real Date string, ascending
  // (oldest first) -- the DB-level sort above uses sortDate, which keeps
  // getting wiped by something outside this app (still unresolved), so it
  // can't be trusted for ordering. Safe to do here since a page is capped
  // at `limit` rows (default 100, max 500, 10000 for view=register).
  records.sort((a, b) => {
    if (a.ID !== b.ID) return a.ID < b.ID ? -1 : 1;
    return dateSortKey(a.Date) - dateSortKey(b.Date);
  });

  res.json({
    records: req.query.view === "register" ? await toRegisterRows(await applyNightShift(records)) : records,
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit)
  });
}

// Each employee's newest day as of the last read from MongoDB (at most every
// PAST_TTL_MS; utils/memo.js, area "pastDays": the attendance watcher drops it
// when a day before this month changes, see headCountCache.js):
// Map(ID -> { key: YYYYMMDD, doc }).
const PAST_TTL_MS = 15 * 60 * 1000;
export function storedLatestDays() {
  return memo("pastDays", "latestDays", PAST_TTL_MS, readLatestDays, { keepOld: true });
}

async function readLatestDays() {
  // Find each employee's max Date (as YYYYMMDD) via $group/$max -- a single
  // streaming pass over the collection, not a $sort stage, so it never hits
  // the Atlas M0 32MB in-memory-sort limit. This replaces sorting/grouping
  // by the derived sortDate field, which keeps getting wiped by something
  // outside this app (still unresolved) and was silently picking a stale
  // (or no) "latest" doc per employee.
  const maxDates = await Attendance.aggregate([
    // The external COSEC program writes its own differently-shaped documents
    // into this same collection (refId/financialYear, no Date), so skip
    // anything that isn't one of this app's day records.
    { $match: { Date: { $type: "string" } } },
    {
      $addFields: {
        _dateNum: {
          $toInt: {
            $concat: [
              { $substrCP: ["$Date", 6, 4] },
              { $substrCP: ["$Date", 3, 2] },
              { $substrCP: ["$Date", 0, 2] }
            ]
          }
        }
      }
    },
    { $group: { _id: "$ID", maxDateNum: { $max: "$_dateNum" } } }
  ]);
  // Each employee's full latest-day document via the unique {ID, Date}
  // index -- targeted equality lookups, not a collection scan.
  const conditions = maxDates.map((row) => ({ ID: row._id, Date: displayDateFromSortKey(row.maxDateNum) }));
  const docs = conditions.length ? await Attendance.find({ $or: conditions }, { sortDate: 0 }).lean() : [];
  return new Map(docs.map((doc) => [String(doc.ID), { key: dateSortKey(doc.Date), doc }]));
}

// One row per employee: their most recent day's document (with all its pairs).
// The Daily Register's Latest view asks every 30 seconds, so the answer is put
// together from memory: this month from the month cache (attendanceCache.js,
// kept current by the watcher) over each employee's newest older day
// (storedLatestDays). No MongoDB read in the usual case.
async function getLatestAttendance(req, res) {
  const scope = await registerScope(req);
  const now = new Date(Date.now() + 5.5 * 60 * 60 * 1000); // India
  const [stored, thisMonth] = await Promise.all([
    storedLatestDays(),
    monthRecords(String(now.getUTCMonth() + 1).padStart(2, "0"), String(now.getUTCFullYear()))
  ]);
  const latest = new Map(stored);
  for (const doc of thisMonth) {
    const key = dateSortKey(doc.Date);
    const have = latest.get(String(doc.ID));
    if (!have || key >= have.key) latest.set(String(doc.ID), { key, doc });
  }
  const ids = scope ? new Set(scope.ids) : null;
  const records = [...latest.entries()]
    .filter(([id]) => !ids || ids.has(id))
    .map(([, { doc }]) => doc)
    .sort((a, b) => (a.ID < b.ID ? -1 : a.ID > b.ID ? 1 : 0));

  res.json(
    req.query.view === "register" ? await toRegisterRows(await applyNightShift(records, { latest: true })) : records
  );
}

// GET /api/attendance/range  (admin) -> { firstDate, lastDate, days } over this
// app's day records ("DD-MM-YYYY"), so the UI can open on a day that actually
// has data instead of on today, and can say what it does have when a filter
// matches nothing.
async function getAttendanceRange(req, res) {
  const [row] = await Attendance.aggregate([
    { $match: { Date: { $type: "string" } } },
    {
      $addFields: {
        _dateNum: {
          $toInt: {
            $concat: [
              { $substrCP: ["$Date", 6, 4] },
              { $substrCP: ["$Date", 3, 2] },
              { $substrCP: ["$Date", 0, 2] }
            ]
          }
        }
      }
    },
    {
      $group: {
        _id: null,
        min: { $min: "$_dateNum" },
        max: { $max: "$_dateNum" },
        days: { $addToSet: "$Date" }
      }
    }
  ]);

  if (!row) return res.json({ firstDate: "", lastDate: "", days: 0 });

  res.json({
    firstDate: displayDateFromSortKey(row.min),
    lastDate: displayDateFromSortKey(row.max),
    days: row.days.length
  });
}

// GET /api/attendance/headcount?fy=2026  (admin) -> { fy, counts: { "DD-MM-YYYY": n } }
// Head count per day over one financial year (01-04-fy .. 31-03-fy+1): how
// many employees have at least one IN or OUT punch that day. Days nobody
// punched are simply absent from counts.
async function getHeadCount(req, res) {
  const fy = parseInt(req.query.fy, 10);
  if (!fy || fy < 2000 || fy > 2100) {
    return res.status(400).json({ message: "fy must be a year, e.g. 2026" });
  }

  const scope = await registerScope(req);
  // From memory, kept current by the attendance watcher (headCountCache.js).
  const counts = await headCounts(fy, scope ? scope.ids : null);
  res.json({ fy, counts });
}

// GET /api/attendance/departments -> { departments: ["WAX", ...] }, the COSEC
// departments in the employee master copy (Users page: Daily Register department).
// Also { sections: { "MACHINE CHAIN": ["LASER", "SILKY", ...] } }: COSEC Section
// is the sub department.
async function getRegisterDepartments(req, res) {
  const pairs = await Employee.aggregate([
    { $match: { department: { $nin: ["", null] } } },
    { $group: { _id: { department: "$department", section: "$section" } } }
  ]);
  const sections = {};
  for (const { _id } of pairs) {
    const list = (sections[_id.department] ??= []);
    if (_id.section) list.push(String(_id.section));
  }
  for (const list of Object.values(sections)) list.sort((a, b) => a.localeCompare(b));
  res.json({ departments: Object.keys(sections).sort((a, b) => a.localeCompare(b)), sections });
}

// GET /api/attendance/night-shift -> { employees: [{ employeeId, name, department,
// section, nightShift }] }, everyone in the user's register scope, for the
// Night Shift Staff dialog.
async function getNightShiftStaff(req, res) {
  const scope = await registerScope(req);
  const employees = await Employee.find(
    scope ? { employeeId: { $in: scope.ids } } : {},
    { _id: 0, employeeId: 1, name: 1, department: 1, section: 1 }
  ).lean();
  const night = await nightShiftIds();
  res.json({
    employees: employees
      .map((e) => ({
        employeeId: String(e.employeeId),
        name: e.name || "",
        department: e.department || "",
        section: e.section || "",
        nightShift: night.has(String(e.employeeId))
      }))
      .sort((a, b) => a.employeeId.localeCompare(b.employeeId, undefined, { numeric: true }))
  });
}

// PUT /api/attendance/night-shift/:employeeId  { nightShift: true|false }
async function setNightShift(req, res) {
  const employeeId = String(req.params.employeeId);
  const scope = await registerScope(req);
  if (scope && !scope.ids.includes(employeeId)) {
    return res.status(403).json({ message: "This employee is outside your department" });
  }
  if (!(await Employee.exists({ employeeId }))) {
    return res.status(404).json({ message: `No employee ${employeeId}` });
  }
  if (req.body?.nightShift) {
    await NightShiftStaff.updateOne({ employeeId }, { $set: { employeeId } }, { upsert: true });
  } else {
    await NightShiftStaff.deleteOne({ employeeId });
  }
  res.json({ employeeId, nightShift: Boolean(req.body?.nightShift) });
}

// GET /api/attendance/sync  (admin) -> last COSEC sync run + settings
async function syncStatus(req, res) {
  res.json(await getSyncStatus());
}

// POST /api/attendance/sync  (admin) -> run the COSEC punch sync now
async function syncNow(req, res) {
  const result = await runCosecSync("manual");
  if (result.skipped) {
    return res.status(409).json({ message: result.message });
  }
  res.json(result);
}

// Each handler is wrapped so a rejected promise reaches the error handler.
const getAttendanceHandler = asyncHandler(getAttendance);
const getLatestAttendanceHandler = asyncHandler(getLatestAttendance);
const getAttendanceRangeHandler = asyncHandler(getAttendanceRange);
const getHeadCountHandler = asyncHandler(getHeadCount);
const getRegisterDepartmentsHandler = asyncHandler(getRegisterDepartments);
const getNightShiftStaffHandler = asyncHandler(getNightShiftStaff);
const setNightShiftHandler = asyncHandler(setNightShift);
const syncStatusHandler = asyncHandler(syncStatus);
const syncNowHandler = asyncHandler(syncNow);

export {
  getAttendanceHandler as getAttendance,
  getLatestAttendanceHandler as getLatestAttendance,
  getAttendanceRangeHandler as getAttendanceRange,
  getHeadCountHandler as getHeadCount,
  getRegisterDepartmentsHandler as getRegisterDepartments,
  getNightShiftStaffHandler as getNightShiftStaff,
  setNightShiftHandler as setNightShift,
  syncStatusHandler as syncStatus,
  syncNowHandler as syncNow
};
