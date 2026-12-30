// EPF Form No. 11 (Declaration Form) — Employees' Provident Funds Scheme, 1952
// (Paragraph 34 & 57) and Employees' Pension Scheme, 1995 (Paragraph 24) — with
// this employee's details filled in from the HRMS record, opened in a new window
// to print (Save as PDF works too). Every line can be typed on and every box
// ticked there before printing; that changes the paper only, nothing is saved.
// The signature lines are for the pen.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slash = (dmy) => String(dmy ?? "").replace(/-/g, "/"); // "15-08-1995" -> "15/08/1995"

// A value on its line, to type on; the line alone when there is none.
const line = (value, size = "") => `<span class="line ${size}" contenteditable="plaintext-only" spellcheck="false">${esc(value)}</span>`;
const penLine = `<span class="line mid"></span>`;
// Tick boxes of one question: ticking one clears the others (SCRIPT below).
const boxes = (labels, value) =>
  `<span class="boxes">${labels
    .map((label) => `<span class="box" role="checkbox" tabindex="0" aria-checked="${label === value}">${esc(label)}</span>`)
    .join(" ")}</span>`;
// One tick box that stands on its own (the employer's options at the foot).
const tickBox = `<span class="box lone" role="checkbox" tabindex="0" aria-checked="false"></span>`;

// Runs in the form's window: tick boxes, Enter to the next line, Print.
const SCRIPT = `
const tick = (box) => {
  const on = box.getAttribute("aria-checked") !== "true";
  if (!box.classList.contains("lone")) for (const other of box.parentNode.querySelectorAll(".box")) other.setAttribute("aria-checked", "false");
  box.setAttribute("aria-checked", String(on));
};
document.addEventListener("click", (e) => {
  if (e.target.classList.contains("box")) tick(e.target);
});
document.addEventListener("keydown", (e) => {
  const box = e.target.classList.contains("box");
  if (box && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    tick(e.target);
  } else if (e.key === "Enter" && e.target.classList.contains("line")) {
    e.preventDefault();
    const stops = [...document.querySelectorAll(".line[contenteditable], .box")];
    stops[stops.indexOf(e.target) + 1]?.focus();
  }
});
document.getElementById("print").onclick = () => window.print();
`;

// Form 11 asks for Married / Unmarried / Widow / Widower / Divorcee; HRMS keeps
// Single / Married / Widowed / Divorced, and widow or widower goes by gender.
const maritalOf = (e) =>
  ({
    Married: "Married",
    Single: "Unmarried",
    Divorced: "Divorcee",
    Widowed: e.gender === "Male" ? "Widower" : "Widow"
  })[e.maritalStatus] || "";

// Was the employee in EPF/EPS before? Yes when the old job left a UAN, a PF
// number or an ESIC number behind; blank when nothing is on record to say.
const earlierMember = (e) => {
  const previous = e.previousJob || {};
  if (previous.uanAvailable === "Yes" || previous.uanNo || previous.pfNo) return "Yes";
  if (previous.uanAvailable === "No" || previous.experience === "Fresher") return "No";
  return "";
};

const passportOf = (e) => (e.otherId?.type === "Passport" ? e.otherId.number : "");

export function form11Html(e) {
  const family = e.family || [];
  const member = (relation) => family.find((m) => m.relation === relation)?.name || "";
  const spouse = member("Spouse");
  const father = member("Father");
  // Line 2 of the form is the father's name OR the spouse's name, one of the two.
  const parentName = father || spouse;
  const parentTick = father ? "Father’s Name" : spouse ? "Spouse’s Name" : "";
  const previous = e.previousJob || {};
  const wasMember = earlierMember(e);
  const bank = e.bank || {};
  const bankLine = [bank.accountNo, bank.ifscCode].filter(Boolean).join("  /  ");

  // One numbered row: the number cell, the question, the answer.
  const row = (no, label, value, options = {}) =>
    `<tr>${no === "" ? "" : `<td class="no"${options.rowspan ? ` rowspan="${options.rowspan}"` : ""}>${no}</td>`}<td class="q${options.tall ? " tall" : ""}">${label}</td><td class="a">${value}</td></tr>`;
  // A heading that runs across the question and answer cells.
  const band = (no, label, options = {}) =>
    `<tr><td class="no"${options.rowspan ? ` rowspan="${options.rowspan}"` : ""}>${no}</td><td class="q band" colspan="2">${label}</td></tr>`;

  const table = `<table class="form">
${row(1, "Name of the member", line(e.name), { tall: true })}
${row(2, `${boxes(["Father’s Name", "Spouse’s Name"], parentTick)}<div class="note">(Please tick whichever is applicable)</div>`, line(parentName), { tall: true })}
${row(3, "Date of Birth: ( DD / MM / YYYY )", line(slash(e.dob)))}
${row(4, "Gender: (Male/Female/Transgender)", boxes(["Male", "Female", "Transgender"], e.gender === "Other" ? "" : e.gender))}
${row(5, "Marital Status: (Married/Unmarried/Widow/Widower/Divorcee)", boxes(["Married", "Unmarried", "Widow", "Widower", "Divorcee"], maritalOf(e)))}
${row(6, "(a)&nbsp; Email ID:", line(e.email), { rowspan: 2 })}
${row("", "(b)&nbsp; Mobile No.:", line(e.mobile))}
${row(7, "Whether earlier a member of Employees’ Provident Fund Scheme, 1952", boxes(["Yes", "No"], wasMember), { tall: true })}
${row(8, "Whether earlier a member of Employees’ Pension Scheme, 1995", boxes(["Yes", "No"], wasMember), { tall: true })}
${band(9, "<b>Previous employment details: [if Yes to <span class=\"mark\">7 AND/OR 8 above</span>]</b>", { rowspan: 6 })}
${row("", "a)&nbsp; Universal Account Number:", line(previous.uanNo))}
${row("", "b)&nbsp; Previous PF Account Number:", line(previous.pfNo))}
${row("", "c)&nbsp; Date of exit from previous employment: (DD/MM/YYYY)", line(""))}
${row("", "d)&nbsp; Scheme Certificate No. (if issued)", line(""))}
${row("", "e)&nbsp; Pension Payment Order (PPO) No. (if issued)", line(""))}
${row(10, "a)&nbsp; International Worker:", boxes(["Yes", "No"], "No"), { rowspan: 4 })}
${row("", "b)&nbsp; If yes, state country of origin (India/Name of other country)", line(""))}
${row("", "c)&nbsp; Passport No.", line(passportOf(e)))}
${row("", "d)&nbsp; Validity of passport [(DD/MM/YYYY) <b>to</b> (DD/MM/YYYY)]", line(""))}
${band(11, "<b>KYC Details:</b> (attach self attested copies of following KYCs)", { rowspan: 4 })}
${row("", "a)&nbsp; Bank Account No. &amp; IFS Code", line(bankLine))}
${row("", "b)&nbsp; AADHAR Number", line(e.aadhaarNo))}
${row("", "c)&nbsp; Permanent Account Number (PAN), if available", line(e.pan))}
</table>`;

  const undertaking = `<h2>Undertaking</h2>
<ol class="under">
<li>Certified that the particulars are true to the best of my knowledge.</li>
<li>I authorize EPFO to use my Aadhar for verification/authentication/eKYC purpose for service delivery.</li>
<li>Kindly transfer the funds and service details, if applicable, from the previous PF account as declared above to the present P.F. Account.
(The transfer would be possible only if the identified KYC detail approved by previous employer has been verified by present employer using his Digital Signature Certificate)</li>
<li>In case of changes in above details, the same will be intimated to employer at the earliest.</li>
</ol>
<div class="sign-row"><div><p>Date: ${line("", "short")}</p><p>Place: ${line("", "short")}</p></div><div class="right"><p>${penLine}<br><b>Signature of Member</b></p></div></div>`;

  const employer = `<h2>Declaration by Present Employer</h2>
<p class="para"><span class="ltr">A.</span>The member Mr./Ms./Mrs. ${line(e.name, "mid")} has joined on ${line(slash(e.joiningDate), "short")} and has been allotted PF Number ${line(e.pfNo, "mid")}</p>
<p class="para"><span class="ltr">B.</span>In case the person was earlier not a member of EPF Scheme, 1952 and EPS, 1995:</p>
<ul class="bullets">
<li><b>(Post allotment of UAN)</b> The UAN allotted for the member is ${line(e.uanNo, "mid")}</li>
<li><b>Please Tick the Appropriate Option:</b><br>The KYC details of the above member in the UAN database
<div class="opts">
<div>${tickBox} Have not been uploaded</div>
<div>${tickBox} Have been uploaded but not approved</div>
<div>${tickBox} Have been uploaded and approved with DSC</div>
</div></li>
</ul>
<p class="para"><span class="ltr">C.</span>In case the person was earlier a member of EPF Scheme, 1952 and EPS, 1995:</p>
<ul class="bullets">
<li>The above PF Account number/UAN of the member as mentioned in (A) above has been tagged with his/her UAN/Previous Member ID as declared by member.</li>
<li><b>Please Tick the Appropriate Option:-</b>
<div class="opts">
<div>${tickBox} The KYC details of the above member in the UAN database have been approved with Digital Signature Certificate and transfer request has been generated on portal.</div>
<div>${tickBox} As the DSC of establishment are not registered with EPFO, the member has been informed to file physical claim (Form-13) for transfer of funds from his previous establishment.</div>
</div></li>
</ul>
<div class="sign-row"><div><p>Date: ${line("", "short")}</p></div><div class="right"><p>${penLine}<br><b>Signature of Employer with Seal of Establishment</b></p></div></div>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Form 11 ${esc(e.employeeId)} ${esc(e.name)}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}body{margin:0;font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;font-size:9.5pt;color:#000}
.page{width:210mm;min-height:296mm;padding:9mm 10mm;break-after:page;display:flex}.page:last-of-type{break-after:auto}
.frame{flex:1;min-width:0}
.form-title{text-align:right;font-weight:700;font-size:11pt}.form-title i{display:block;font-weight:400;font-size:8pt}
.head{text-align:center;margin:1mm 0 2.5mm}.head .org{font-weight:700;font-size:10.5pt}.head .scheme{font-size:8pt}.head .appl{font-weight:700;font-size:8.5pt;margin-top:1.5mm}
table{width:100%;border-collapse:collapse}
.form td{border:0.6pt solid #000;vertical-align:middle;padding:1.6mm 2mm}
.form .no{width:7%;text-align:center;vertical-align:top;padding-top:2mm}
.form .q{width:51%}.form .a{width:42%}
.form .q.tall{padding-top:3mm;padding-bottom:3mm}
.form .band{font-weight:700}.mark{background:#cfe2f3}.note{margin-top:1.5mm;font-size:8.5pt}
.line{display:inline-block;width:100%;min-height:1.3em;border-bottom:0;font-weight:600;overflow-wrap:anywhere;line-height:1.3;text-indent:0}
.line.mid{width:58mm;border-bottom:0.6pt dotted #000;margin:0 1mm}.line.short{width:30mm;border-bottom:0.6pt dotted #000;margin:0 1mm}
.line:empty::before{content:"\\200b"}
.box{white-space:nowrap;margin-right:2.5mm;cursor:pointer}.box::before{content:"\\2610 "}.box[aria-checked=true]::before{content:"\\2611 "}
.box.lone{margin-right:1.5mm}
h2{text-align:center;text-transform:uppercase;font-size:9.5pt;letter-spacing:.3pt;margin:3.5mm 0 1.5mm;text-decoration:underline}
ol.under{margin:0;padding-left:7mm;line-height:1.45}ol.under li{margin-bottom:0.8mm}
.para{position:relative;margin:1.5mm 0 1mm 0;padding-left:7mm;line-height:1.7}.ltr{position:absolute;left:0;top:0;width:7mm}
ul.bullets{margin:0;padding-left:12mm;line-height:1.45}ul.bullets li{margin-bottom:1mm}
.opts{margin:1mm 0 0 4mm}.opts div{margin-bottom:0.6mm}
.sign-row{display:flex;justify-content:space-between;align-items:flex-end;margin-top:4mm;gap:10mm}
.sign-row p{margin:0 0 2mm}.sign-row .right{text-align:center}
.bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:center;gap:16px;padding:10px;background:#163832;color:#fff;font-size:11pt}.bar button{padding:7px 22px;border:0;border-radius:6px;background:#fff;color:#163832;font:inherit;font-weight:700;cursor:pointer}
@media screen{.line[contenteditable]{background:#eef5ff;cursor:text}.line[contenteditable]:focus{outline:2px solid #2563eb}body{background:#e5e7e6}.page{background:#fff;margin:6mm auto;box-shadow:0 1px 6px #0003}}
@media print{.bar{display:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="bar"><span>Click any line to type, click a box to tick it. Typing here changes only this print, it is not saved in HRMS.</span><button type="button" id="print">Print</button></div>
<section class="page"><div class="frame">
<div class="form-title">New Form No.-11 – Declaration Form<i>(To be retained by the employer for future reference)</i></div>
<div class="head">
<div class="org">EMPLOYEES’ PROVIDENT FUND ORGANISATION</div>
<div class="scheme">Employees’ Provident Funds Scheme, 1952 (Paragraph 34 &amp; 57) &amp;</div>
<div class="scheme">Employees’ Pension Scheme, 1995 (Paragraph 24)</div>
<div class="appl">(Declaration by a person taking up employment in any establishment on which EPF Scheme, 1952 and /or EPS, 1995 is applicable)</div>
</div>
${table}
${undertaking}
${employer}
</div></section>
<script>${SCRIPT}</script>
</body></html>`;
}

// Opens the filled Form 11 in a new window, to complete and print. false when
// the browser blocked the window.
export function printForm11(employee) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(form11Html(employee));
  win.document.close();
  return true;
}
