import { XLSX, loadXlsx } from "./xlsx";

// F&F Settlement: the statement the employee signs (printed from a new
// window) and the same figures as an Excel sheet. `data` is what GET
// /api/fnf/:employeeId answers: { employee, exit, estimate, settlement,
// result: { facts, lines, totals, warnings } }.

const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const rupees = (n) => `₹ ${money.format(Math.round(Number(n) || 0))}`;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? "")) ? iso.split("-").reverse().join("-") : String(iso ?? ""));

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const twoDigits = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
const threeDigits = (n) =>
  [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : "", n % 100 ? twoDigits(n % 100) : ""].filter(Boolean).join(" ");

// 1234567 -> "Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven" (Indian system).
export function inWords(amount) {
  let n = Math.round(Math.abs(Number(amount) || 0));
  if (!n) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${inWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  return parts.join(" ");
}

export const statusOf = (data) => (data.estimate ? "Estimate" : data.settlement?.status || "Not saved");

// Opens the statement in a new window and the print dialog (Save as PDF works too).
export function printStatement(data) {
  const { employee: e, exit, result } = data;
  const { facts, lines, totals } = result;
  const status = statusOf(data);
  const earn = lines.filter((l) => l.side === "earning");
  const ded = lines.filter((l) => l.side === "deduction");
  const rows = (list) =>
    list
      .map(
        (l) =>
          `<tr><td>${esc(l.label)}<div class="d">${esc(l.detail)}${l.remark ? ` — ${esc(l.remark)}` : ""}</div></td><td class="n">${rupees(l.amount)}</td></tr>`
      )
      .join("");
  const info = [
    ["Employee", `${e.salutation ? `${e.salutation} ` : ""}${e.name}`],
    ["Employee code", `${e.employeeId}${e.cosecId && e.cosecId !== e.employeeId ? ` (ID ${e.cosecId})` : ""}`],
    ["Department", e.department],
    ["Designation", e.designation],
    ["Date of joining", e.joiningDate],
    ["Service counted from", dmy(facts.serviceFrom)],
    ["Last working day", exit.lastWorkingDay],
    ["Service", facts.serviceText],
    ["Exit type", exit.exitType],
    ["Resignation date", exit.resignationDate || "–"],
    ["Notice served", exit.noticeServed || "–"],
    ["PAN / UAN", [e.pan, e.uanNo].filter(Boolean).join(" / ") || "–"],
    ["Bank", [e.bank?.bankName, e.bank?.accountNo, e.bank?.ifscCode].filter(Boolean).join(", ") || "–"],
    ["Pay by", dmy(facts.payBy)]
  ];
  const s = data.settlement;
  const net = totals.net;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>F&amp;F ${esc(e.name)} ${esc(exit.lastWorkingDay)}</title>
<style>
*{box-sizing:border-box}body{font-family:"Segoe UI",Arial,sans-serif;color:#111;margin:24px;font-size:12.5px}
h1{font-size:18px;margin:0}h2{font-size:13px;margin:18px 0 6px;text-transform:uppercase;letter-spacing:.05em;color:#333}
.top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #163832;padding-bottom:8px}
.co{font-size:20px;font-weight:700;color:#163832}.co small{display:block;font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#235347}
.tag{font-size:11px;font-weight:700;padding:3px 8px;border:1px solid #9a7431;color:#9a7431;border-radius:4px}
.info{display:grid;grid-template-columns:1fr 1fr;gap:2px 24px;margin-top:12px}.info div{display:flex;gap:8px;padding:3px 0;border-bottom:1px dotted #ccc}
.info b{min-width:150px;font-weight:600;color:#444}
table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid #ddd;vertical-align:top;text-align:left}
th{background:#f1f3f2;font-size:11px;text-transform:uppercase;letter-spacing:.04em}.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.d{font-size:10.5px;color:#666;margin-top:2px}.tot td{font-weight:700;background:#f7f7f7}
.net{margin-top:14px;padding:10px 12px;border:2px solid #163832;display:flex;justify-content:space-between;font-size:15px;font-weight:700}
.words{margin-top:4px;font-size:12px;color:#333}
.decl{margin-top:22px;font-size:11.5px;line-height:1.5;color:#333}
.sign{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:46px}.sign div{border-top:1px solid #333;padding-top:4px;font-size:11px;color:#444}
.note{margin-top:10px;font-size:11px;color:#8a6420}
@media print{body{margin:10mm}button{display:none}}
</style></head><body>
<div class="top"><div><div class="co">HRDK<small>Jewel Craft</small></div><h1>Full and Final Settlement</h1></div>
<span class="tag">${esc(status.toUpperCase())}${s?.approvedBy ? ` · approved by ${esc(s.approvedBy)}` : ""}${s?.paidOn ? ` · paid ${esc(s.paidOn)} (${esc(s.paymentRef)})` : ""}</span></div>
${data.estimate ? '<p class="note">Estimate only, for a last working day that has not happened. Not a settlement.</p>' : ""}
<div class="info">${info.map(([k, v]) => `<div><b>${esc(k)}</b><span>${esc(v || "–")}</span></div>`).join("")}</div>
<h2>Earnings</h2><table><thead><tr><th>Item</th><th class="n">Amount</th></tr></thead><tbody>${rows(earn)}<tr class="tot"><td>Total earnings</td><td class="n">${rupees(totals.earnings)}</td></tr></tbody></table>
<h2>Deductions</h2><table><thead><tr><th>Item</th><th class="n">Amount</th></tr></thead><tbody>${rows(ded)}<tr class="tot"><td>Total deductions</td><td class="n">${rupees(totals.deductions)}</td></tr></tbody></table>
<div class="net"><span>${net >= 0 ? "Net payable to the employee" : "Net recoverable from the employee"}</span><span>${rupees(Math.abs(net))}</span></div>
<div class="words">Rupees ${esc(inWords(net))} only</div>
${s?.notes ? `<p class="decl"><b>Notes:</b> ${esc(s.notes)}</p>` : ""}
<p class="decl">I have received the above amount in full and final settlement of all my dues from the company, and I have no further claim on the company of any kind.</p>
<div class="sign"><div>Prepared by (HR)</div><div>Approved by</div><div>Employee signature and date</div></div>
<script>window.onload=function(){window.print()}</script>
</body></html>`;
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

// Downloads the settlement as an Excel sheet.
export async function exportFnfExcel(data) {
  await loadXlsx();
  const { employee: e, exit, result } = data;
  const { facts, lines, totals } = result;
  const aoa = [
    ["Full and Final Settlement", statusOf(data)],
    [],
    ["Employee", e.name],
    ["Employee code", e.employeeId],
    ["COSEC ID", e.cosecId],
    ["Department", e.department],
    ["Designation", e.designation],
    ["Date of joining", e.joiningDate],
    ["Last working day", exit.lastWorkingDay],
    ["Exit type", exit.exitType],
    ["Resignation date", exit.resignationDate],
    ["Notice served", exit.noticeServed],
    ["Service", facts.serviceText],
    ["Monthly gross", facts.monthlyGross],
    ["Monthly basic", facts.monthlyBasic],
    ["Pay by", dmy(facts.payBy)],
    [],
    ["Side", "Item", "Worked out", "Amount", "Changed", "Remark", "How worked out"]
  ];
  for (const l of lines) {
    aoa.push([l.side === "earning" ? "Earning" : "Deduction", l.label, l.auto, l.amount, l.edited ? "Yes" : "", l.remark, l.detail]);
  }
  aoa.push([], ["", "Total earnings", "", totals.earnings], ["", "Total deductions", "", totals.deductions], ["", "Net payable", "", totals.net], ["", `Rupees ${inWords(totals.net)} only`]);
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet["!cols"] = [14, 32, 12, 12, 9, 30, 80].map((wch) => ({ wch }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "F&F");
  const safe = `${e.employeeId}-${exit.lastWorkingDay}`.replace(/[^A-Za-z0-9_-]/g, "_");
  XLSX.writeFile(workbook, `fnf-${safe}.xlsx`);
}
