import logo from "../assets/logo.png";

// NOC (No Dues & Cheque Return Certificate) of a fully paid back loan: one A4
// sheet on the company letterhead, English above, Hindi below, one signature
// block for both; opened in a new window to print (Save as PDF works too). The
// agreement date and security cheques come from the loan form
// (details of GET /loans/requests/:id/details); a loan without one gets blanks to type.
// A value typed in one language is filled in in the other. Nothing typed is saved.
// Unticking "Cheque returned" takes the cheque wording out of both languages.

export const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const esc = escapeHtml;
export const slash = (iso) => (iso ? iso.split("-").reverse().join("/") : ""); // "2026-12-26" -> "26/12/2026"

const HINDI_SALUTATION = { "Mr.": "श्री", "Mrs.": "श्रीमती", "Ms.": "सुश्री" };
const MODES = {
  Salary: ["Salary Deduction", "वेतन कटौती (Salary Deduction)"],
  Bank: ["Bank Transfer", "बैंक ट्रांसफर (Bank Transfer)"],
  Cash: ["Cash", "नकद (Cash)"],
  Cheque: ["Cheque", "चेक (Cheque)"]
};

export const letterhead = () => `<header><div><div class="co">HRDK JEWEL CRAFT LIMITED</div>
<p>Registered Office: E-229, Marudhara Industrial Area, 2<sup>nd</sup> Phase-Basni Jodhpur-342005, Rajasthan<br>CIN: U36911RJ2013PLC042852 | GSTIN: 08AADCH1950L1ZG<br><u>hr@hrdk.in</u> 7852084656</p></div>
<div class="logo"><img src="${esc(new URL(logo, window.location.href).href)}" alt=""><div><i>Hari Ram</i> <b>Dilip Kumar</b></div></div></header>`;

const BASE_CSS = `@page{size:A4;margin:0}
*{box-sizing:border-box}body{margin:0;font-family:Calibri,Carlito,"Nirmala UI",Mangal,"Noto Sans Devanagari",Arial,sans-serif;font-size:10.5pt;line-height:1.35;color:#000}
.page{width:210mm;min-height:296mm;padding:8mm 15mm}[lang]{counter-reset:part}
header{display:flex;justify-content:space-between;align-items:center;padding-bottom:2mm;border-bottom:1.5px solid #333}
header p{margin:0;font-size:9pt;font-weight:700;line-height:1.35;text-align:left}header u{color:#1a3fc4}sup{line-height:0}
.co{font-size:18pt;line-height:1.25;color:#2f5597}
.logo{text-align:center;font-size:6.5pt;line-height:1.2;white-space:nowrap}.logo img{display:block;width:19mm;height:19mm;margin:0 auto}.logo i{font-style:normal;font-weight:700;color:#1f6f94}.logo b{color:#d11}
h1{margin:0 0 2mm;text-align:center;font-size:11.5pt;line-height:1.35}
h2{margin:2mm 0 .5mm;font-size:10.5pt}h2::before{counter-increment:part;content:counter(part) ". "}
p{margin:0 0 1mm;text-align:justify}p.date{margin:2mm 0 1mm;text-align:right}
table{border-collapse:collapse;width:100%;margin-top:1mm;font-size:9.5pt}th,td{border:1px solid #777;padding:.5mm 2mm;text-align:left;width:19%}th:nth-child(2){width:24%}
[lang=hi]{margin-top:3mm;padding-top:3mm;border-top:1px dashed #888}
.f{overflow-wrap:anywhere}.f:empty{display:inline-block;min-width:26mm;border-bottom:1px solid #000;line-height:1.1}.f:empty::before{content:"\\200b"}td .f:empty{min-width:90%}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:12mm;margin-top:5mm;break-inside:avoid}.pen{display:block;height:14mm}
.no-cheque .chq{display:none}
.bar{position:sticky;top:0;z-index:1;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 20px;padding:10px;background:#163832;color:#fff;font-size:11pt}.bar label{display:flex;gap:6px;align-items:center;font-weight:700;cursor:pointer}
.bar button{padding:7px 22px;border:0;border-radius:6px;background:#fff;color:#163832;font:inherit;font-weight:700;cursor:pointer}
@media screen{.f{background:#eef5ff;cursor:text}.f:empty{background:#fff3c4}.f:focus{outline:2px solid #2563eb}body{background:#e5e7e6}.page{background:#fff;margin:6mm auto;box-shadow:0 1px 6px #0003}}
@media print{.bar{display:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

// Runs in the letter's window: same field in both languages, cheque tick, Print.
const SCRIPT = `
document.addEventListener("input", (e) => {
  const key = e.target.dataset?.f;
  if (!key) return;
  for (const other of document.querySelectorAll('[data-f="' + key + '"]')) if (other !== e.target) other.textContent = e.target.textContent;
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !e.target.dataset?.f) return;
  e.preventDefault();
  const stops = [...document.querySelectorAll("[data-f]")].filter((el) => el.offsetParent);
  stops[stops.indexOf(e.target) + 1]?.focus();
});
document.getElementById("cheque").onchange = (e) => document.body.classList.toggle("no-cheque", !e.target.checked);
document.getElementById("print").onclick = () => window.print();
`;

function loanNocHtml({ loan, form, employee }, today) {
  const payments = loan.payments || [];
  const settledOn = payments.map((p) => p.date).sort().pop() || "";
  const modes = [...new Set(payments.map((p) => p.mode))].map((m) => MODES[m]).filter(Boolean);
  const amount = Number(loan.state.amount).toLocaleString("en-IN");
  const values = {
    salEn: employee.salutation || "Mr./Ms.",
    salHi: HINDI_SALUTATION[employee.salutation] || "श्री/श्रीमती",
    name: loan.name,
    code: loan.code || loan.employeeId,
    designation: employee.designation,
    department: loan.department,
    amount,
    agreementDate: slash(form?.loanDate),
    settledOn: slash(settledOn),
    modeEn: modes.map((m) => m[0]).join(" and "),
    modeHi: modes.map((m) => m[1]).join(" और "),
    chequeNo: form?.employeeCheque?.number || "",
    chequeBank: form?.employeeCheque?.bank || "",
    chequeDate: "",
    chequeAmount: amount,
    guarantorNo: form?.guarantorCheque?.number || "",
    guarantorBank: form?.guarantorCheque?.bank || "",
    guarantorName: form?.guarantor?.name || "",
    date: slash(today)
  };
  const f = (key) => `<span class="f" data-f="${key}" contenteditable="plaintext-only" spellcheck="false">${esc(values[key])}</span>`;

  const cheque = (cols) =>
    `<table><tr>${cols.map(([label]) => `<th>${label}</th>`).join("")}</tr><tr>${cols.map(([, value]) => `<td>${value}</td>`).join("")}</tr></table>`;
  const sign = `<div class="sign">
<div><b>For / कृते HRDK JEWEL CRAFT LIMITED</b><span class="pen"></span>Authorised Signatory / अधिकृत हस्ताक्षरकर्ता<br>Date / दिनांक: ${f("date")}</div>
<div><b>Acknowledged &amp; Received By / स्वीकारकर्ता:</b><span class="pen"></span>${f("name")}<br>Date / दिनांक: ${f("date")}</div></div>`;

  const english = `<h1>TO WHOMSOEVER IT MAY CONCERN / NO DUES <span class="chq">&amp; CHEQUE RETURN </span>CERTIFICATE</h1>
<p>This is to certify that ${f("salEn")} <b>${f("name")}</b>, Employee Code: ${f("code")}, Designation: ${f("designation")}, Department: ${f("department")}, availed an employee loan/advance of <b>Rs. ${f("amount")}/-</b> under the Loan Agreement dated ${f("agreementDate")}.</p>
<h2>Loan Settlement Status</h2>
<p>All principal and other dues relating to the above loan have been fully repaid and settled as of ${f("settledOn")} via ${f("modeEn")}. There are no pending dues against this loan account as on the date of this letter.</p>
<div class="chq"><h2>Return of Deposited Cheque(s)</h2>
<p>The following cheque(s), previously deposited with/held by the Company as security or for repayment against the above loan, are hereby returned in original. <b>Cheque of the Employee:</b></p>
${cheque([
  ["Cheque No.", f("chequeNo")],
  ["Bank &amp; Branch", f("chequeBank")],
  ["Cheque Date", f("chequeDate")],
  ["Amount", `Rs. ${f("chequeAmount")}/-`],
  ["Status on Return", "Original &amp; Unpresented"]
])}${values.guarantorNo ? `<p><b>Cheque of the Guarantor</b> (${f("guarantorName")}): No. ${f("guarantorNo")}, ${f("guarantorBank")}, Original &amp; Unpresented.</p>` : ""}</div>
<h2>Acknowledgement &amp; Release</h2>
<p>Subject to the realization of any final settlement entry already credited, the Company has no further claim under the aforesaid loan agreement<span class="chq">, and the employee confirms receipt of the above-mentioned cheque(s) in good condition</span>.</p>`;

  const hindi = `<h1>संबंधित व्यक्ति/संस्था के लिए / नो ड्यूज़ (कोई बकाया नहीं) <span class="chq">और चेक वापसी </span>प्रमाण पत्र</h1>
<p>यह प्रमाणित किया जाता है कि ${f("salHi")} <b>${f("name")}</b>, कर्मचारी कोड: ${f("code")}, पद: ${f("designation")}, विभाग: ${f("department")}, ने ${f("agreementDate")} के ऋण समझौते (Loan Agreement) के तहत <b>₹ ${f("amount")}/-</b> का कर्मचारी ऋण/अग्रिम (loan/advance) लिया था।</p>
<h2>ऋण निपटान की स्थिति</h2>
<p>उपर्युक्त ऋण से संबंधित मूलधन और अन्य सभी बकाया राशियों का पूर्ण भुगतान ${f("settledOn")} तक ${f("modeHi")} के माध्यम से कर दिया गया है। इस पत्र की तिथि तक, इस ऋण खाते पर कोई भी बकाया राशि शेष नहीं है।</p>
<div class="chq"><h2>जमा किए गए चेक की वापसी</h2>
<p>कंपनी के पास सुरक्षा के तौर पर या उपर्युक्त ऋण के पुनर्भुगतान के लिए पहले से जमा/रखे गए निम्नलिखित चेक को मूल रूप में वापस किया जा रहा है। <b>कर्मचारी का चेक:</b></p>
${cheque([
  ["चेक नंबर", f("chequeNo")],
  ["बैंक और शाखा", f("chequeBank")],
  ["चेक की तारीख", f("chequeDate")],
  ["राशि", `₹ ${f("chequeAmount")}/-`],
  ["वापसी की स्थिति", "मूल प्रति और अप्रस्तुत (Unpresented)"]
])}${values.guarantorNo ? `<p><b>गारंटर का चेक</b> (${f("guarantorName")}): नंबर ${f("guarantorNo")}, ${f("guarantorBank")}, मूल प्रति और अप्रस्तुत।</p>` : ""}</div>
<h2>स्वीकृति और दायित्व मुक्ति</h2>
<p>किसी भी अंतिम निपटान प्रविष्टि (settlement entry) के प्राप्त होने की शर्त के अधीन, कंपनी का उपर्युक्त ऋण समझौते के तहत अब कोई दावा नहीं है<span class="chq">, और कर्मचारी पुष्टि करते हैं कि उन्हें उपर्युक्त चेक सही स्थिति में प्राप्त हो गया है</span>।</p>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Loan NOC ${esc(values.code)} ${esc(loan.name)}</title>
<style>
${BASE_CSS}</style></head><body><div class="bar"><span>Fill the yellow blanks; both languages change together. Not saved in HRMS.</span><label><input type="checkbox" id="cheque" checked> Cheque returned</label><button type="button" id="print">Print</button></div>
<section class="page">${letterhead()}
<p class="date"><b>Date / दिनांक: ${f("date")}</b></p>
<div lang="en">${english}</div>
<div lang="hi">${hindi}</div>
${sign}</section>
<script>${SCRIPT}</script>
</body></html>`;
}

// Opens the NOC in a new window, to complete and print. false when the browser
// blocked the window.
export function printLoanNoc(details, today) {
  return openHtml(loanNocHtml(details, today));
}

function openHtml(html) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

// Other loan papers (loanPrint.js) in the same look: one A4 sheet per page.
// false when the browser blocked the window.
export function openPrintWindow({ title, css = "", hint, pages }) {
  return openHtml(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${BASE_CSS}${css}.page+.page{break-before:page}</style></head><body><div class="bar"><span>${esc(hint)}</span><button type="button" onclick="window.print()">Print</button></div>
${pages.map((page) => `<section class="page">${page}</section>`).join("\n")}
</body></html>`);
}
