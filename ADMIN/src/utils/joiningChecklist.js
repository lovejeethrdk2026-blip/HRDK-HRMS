// Employee Joining Checklist — the paper HR ticks off at onboarding, with this
// employee's details filled in from the HRMS record and, for each kind of
// paper, the date its file was uploaded under Documents. Opened in a new window
// to print (Save as PDF works too). Every line and cell can be typed on before
// printing; that changes the paper only, nothing is saved. The signature
// columns and the four sign-off lines are for the pen.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slash = (dmy) => String(dmy ?? "").replace(/-/g, "/"); // "15-08-1995" -> "15/08/1995"

// A value on its line, to type on; the line alone when there is none.
const line = (value, size = "") => `<span class="line ${size}" contenteditable="plaintext-only" spellcheck="false">${esc(value)}</span>`;
// A cell to type in.
const cell = (value = "") => `<span class="cell" contenteditable="plaintext-only" spellcheck="false">${esc(value)}</span>`;

// Runs in the form's window: Enter to the next line, Print.
const SCRIPT = `
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.target.classList.contains("line") || e.target.classList.contains("cell"))) {
    e.preventDefault();
    const stops = [...document.querySelectorAll("[contenteditable]")];
    stops[stops.indexOf(e.target) + 1]?.focus();
  }
});
document.getElementById("print").onclick = () => window.print();
`;

// "2026-04-12T..." -> "12/04/2026", in IST.
const dayText = (at) => {
  if (!at) return "";
  const date = new Date(new Date(at).getTime() + 5.5 * 3600000);
  if (Number.isNaN(date.getTime())) return "";
  return [date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCFullYear()]
    .map((part, i) => (i < 2 ? String(part).padStart(2, "0") : part))
    .join("/");
};

// Each checklist row, and which Documents titles count as that paper. The
// numbering (… 12, 14, 13) is the one on the company's printed checklist.
const ROWS = [
  { no: 1, what: "Aadhar card copy", titles: ["Aadhaar card"] },
  { no: 2, what: "Pan card copy", titles: ["PAN card"] },
  { no: 3, what: "Any one from Driving License, Voter ID or Ration card", titles: ["Driving licence", "Voter ID", "Ration card"] },
  { no: 4, what: "3 Passport size photograph", titles: ["Photo"] },
  {
    no: 5,
    what: "Qualification Certificates",
    titles: ["10th marksheet", "12th marksheet", "UG degree", "UG marksheet", "PG degree", "PG marksheet", "Educational certificate"]
  },
  { no: 6, what: "Work Certificates/ experience Letter", titles: ["Experience letter", "Offer letter"] },
  { no: 7, what: "Bank Statement/ Cancel Cheque Copy", titles: ["Bank passbook / cheque"] },
  { no: 8, what: "ESI N PF Registration Documents – Family details, Nomination details", family: true },
  { no: 9, what: "Joining Form" },
  { no: 10, what: "Emergency Contact Details" },
  { no: 11, what: "Form 11", titles: ["Previous UAN", "Previous PF", "Previous ESIC"] },
  { no: 12, what: "Gratuity Forms" },
  { no: 14, what: "CTC- Salary (Approved or Unapproved)" },
  { no: 13, what: "Status (Trainee or Fix Employee)", status: true }
];

// A family member's paper: "Father Aadhaar card", "Child 2 Aadhaar card".
const isFamilyTitle = (title) => /^(Father|Mother|Spouse|Child \d+) /.test(title || "");

export function joiningChecklistHtml(e) {
  const documents = e.documents || [];
  // The newest file of this row's kind: its upload date, and which kind it was
  // when the row takes any one of several papers.
  const receipt = (row) => {
    const matches = documents.filter((doc) => (row.family ? isFamilyTitle(doc.title) : (row.titles || []).includes(doc.title)));
    if (!matches.length) return row.status ? e.employmentType || "" : "";
    const newest = matches.reduce((a, b) => (new Date(b.uploadedAt || 0) > new Date(a.uploadedAt || 0) ? b : a));
    const date = dayText(newest.uploadedAt);
    const kinds = [...new Set(matches.map((doc) => (row.family ? doc.title : doc.title)))];
    const detail = kinds.length > 1 ? `${kinds.length} files` : kinds[0];
    return [date, detail].filter(Boolean).join(" – ");
  };

  const head = `<table class="head"><tbody>
${[
  ["Employee Name:", e.name],
  ["Date of Onboarding:", slash(e.joiningDate)],
  ["Department:", [e.department, e.subDepartment].filter(Boolean).join(" / ")],
  ["Manager:", e.reportingManager]
]
  .map(([label, value]) => `<tr><th>${label}</th><td>${cell(value)}</td></tr>`)
  .join("")}
</tbody></table>`;

  const list = `<table class="grid"><thead><tr>
<th style="width:7%">S. No.</th><th>Particulars</th><th style="width:21%">Date of Receipt &amp; Detail</th><th style="width:17%">Signature of Receiver</th>
</tr></thead><tbody>
${ROWS.map((row) => `<tr><td class="no">${row.no}</td><td>${row.what}</td><td>${cell(receipt(row))}</td><td>${cell()}</td></tr>`).join("")}
</tbody></table>`;

  const signoff = `<div class="signoff">
${[["Signed by Employee):"], ["Verified By (Manager):"], ["Verified By (HR):"], ["Verified (Accountant):"]]
  .map(
    ([label]) =>
      `<p><b>${label}</b> ${line("", "short")} <b>Date:</b> ${line("", "short")} <b>No. of Documents:</b> ${line("", "short")}</p>`
  )
  .join("")}
</div>
<p class="note hi"><i>जॉइनिंग के समय आवश्यक दस्तावेज जमा नहीं किए जाते हैं और इस फॉर्म का अंतिम अनुमोदन (Final Approval) नहीं होता है तो कर्मचारी की उपस्थिति दर्ज नहीं की जाएगी। सभी लंबित दस्तावेज जमा होने और ज्वाइनिंग की तारीख स्वीकृत होने के बाद ही कर्मचारी के वेतन की गणना की जाएगी।</i></p>
<div class="pageno">1</div>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Joining Checklist ${esc(e.employeeId)} ${esc(e.name)}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}body{margin:0;font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;font-size:11pt;color:#000}
.hi{font-family:"Nirmala UI","Noto Sans Devanagari",Calibri,Arial,sans-serif}
.page{width:210mm;min-height:296mm;padding:10mm;break-after:page;display:flex}.page:last-of-type{break-after:auto}
.frame{flex:1;min-width:0;border:0.8pt solid #000;padding:10mm 9mm;position:relative}
h1{text-align:center;font-size:12pt;font-weight:700;margin:4mm 0 7mm;letter-spacing:.2pt}
h2{text-align:center;font-size:12pt;font-weight:700;margin:1.5mm 0 2mm}
table{width:100%;border-collapse:collapse}
.head{width:88%;margin:0 auto}
.head th,.head td{border:0.9pt solid #000;padding:2.2mm 3mm;text-align:left;font-size:11pt}
.head th{width:38%;font-weight:700}
.grid{width:88%;margin:0 auto}
.grid th,.grid td{border:0.9pt solid #000;padding:1.3mm 2.5mm;text-align:left;vertical-align:top;font-size:10pt}
.grid thead th{font-weight:700}
.grid .no{text-align:center;width:7%}
.cell{display:block;min-height:1.25em;overflow-wrap:anywhere;font-weight:600}
.cell:empty::before,.line:empty::before{content:"\\200b"}
.signoff{margin:7mm 0 0 2%;font-size:10pt}.signoff p{margin:0 0 6mm;line-height:1.4;white-space:nowrap}
.line{display:inline-block;min-height:1.25em;border-bottom:0.9pt solid #000;font-weight:600;text-indent:0;vertical-align:bottom}
.line.short{width:27mm}
.note{margin:10mm 6% 0;line-height:1.75;font-size:11pt}
.pageno{position:absolute;right:9mm;bottom:6mm;font-size:10pt}
.bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:center;gap:16px;padding:10px;background:#163832;color:#fff;font-size:11pt}.bar button{padding:7px 22px;border:0;border-radius:6px;background:#fff;color:#163832;font:inherit;font-weight:700;cursor:pointer}
@media screen{[contenteditable]{background:#eef5ff;cursor:text}[contenteditable]:focus{outline:2px solid #2563eb}body{background:#e5e7e6}.page{background:#fff;margin:6mm auto;box-shadow:0 1px 6px #0003}}
@media print{.bar{display:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="bar"><span>Click any cell or line to type. Typing here changes only this print, it is not saved in HRMS.</span><button type="button" id="print">Print</button></div>
<section class="page"><div class="frame">
<h1>EMPLOYEE JOINING CHECKLIST</h1>
${head}
<h2>Documents Status:</h2>
${list}
${signoff}
</div></section>
<script>${SCRIPT}</script>
</body></html>`;
}

// Opens the filled checklist in a new window, to complete and print. false when
// the browser blocked the window.
export function printJoiningChecklist(employee) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(joiningChecklistHtml(employee));
  win.document.close();
  return true;
}
