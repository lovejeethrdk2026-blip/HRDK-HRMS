// The attendance figures (lunch, total working, outside, late, early out,
// missed punches ...) live once, in server/utils/attendanceStats.js, so the
// employee app's API and this admin app work them out with the same rules.
// "@attendanceStats" points there (vite.config.js); this file only passes it on
// so the pages keep importing "../utils/attendanceStats".
export * from "@attendanceStats";
