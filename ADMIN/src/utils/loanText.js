// How the Employee Loan screens write money, dates, months and statuses.
const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const rupees = (n) => `₹ ${money.format(Number(n) || 0)}`;
export const when = (d) => (d ? new Date(d).toLocaleDateString("en-GB").replace(/\//g, "-") : "–");
// "2026-12-05" -> "05-12-2026"
export const dayText = (iso) => (iso ? iso.split("-").reverse().join("-") : "–");
export const monthText = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : "–");
export const errorText = (err) => err.response?.data?.message || err.message;

export const STAGE_PILL = { "To pay": "pill-warn", Running: "pill-accent", Closed: "pill-good" };
export const EMI_PILL = {
  Paid: "pill-good",
  "Part paid": "pill-warn",
  Skipped: "pill-muted",
  "Not recorded": "pill-left",
  Due: "pill-accent",
  Upcoming: "pill-muted"
};
