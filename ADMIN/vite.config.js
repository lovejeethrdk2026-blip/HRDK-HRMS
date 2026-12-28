import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The salary formulas live once, in the server's utils folder; the Add
// Employee preview imports them from there as "@salary".
const salaryFormulas = fileURLToPath(new URL("../server/utils/salaryFormulas.js", import.meta.url));
// salaryFormulas.js imports the Pay Formulas engine next to it.
const payFormula = fileURLToPath(new URL("../server/utils/payFormula.js", import.meta.url));
// The attendance figures (Daily Register, its Excel export) also live once in
// the server's utils folder; the server's employee app API uses the same file.
const attendanceStats = fileURLToPath(new URL("../server/utils/attendanceStats.js", import.meta.url));
// How a loan is paid back month by month: the server's own calculation, used
// by Change EMI to show the new last month before saving.
const loanCalc = fileURLToPath(new URL("../server/loan/loanCalc.js", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@salary": salaryFormulas, "@attendanceStats": attendanceStats, "@loanCalc": loanCalc }
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3030",
      // Live refresh socket (server/live/live.js)
      "/socket.io": { target: "http://localhost:3030", ws: true }
    },
    // Let the dev server serve those files from outside ADMIN.
    fs: { allow: [".", salaryFormulas, payFormula, attendanceStats, loanCalc] }
  }
});
