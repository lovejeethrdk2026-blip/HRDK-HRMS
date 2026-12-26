import api from "../api/axios";
import logo from "../assets/logo.png";

// The company's Employee Joining Form (sections A to H, as on the paper form)
// filled in from an employee record, opened in a new window to print (Save as
// PDF works too). Every line can be typed on and every box ticked there before
// printing; that changes the paper only, nothing is saved. The two signature
// lines are for the pen. The first page has the passport size photo: the image
// uploaded under Documents > Photo, or an empty box to paste one in.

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
const rows = (list) => list.map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`).join("");
// At least `count` rows, so there is always room to write.
const atLeast = (list, count) => [...list, ...Array(Math.max(0, count - list.length)).fill({})];

// Runs in the form's window: tick boxes, Enter to the next line, Print.
const SCRIPT = `
const tick = (box) => {
  const on = box.getAttribute("aria-checked") !== "true";
  for (const other of box.parentNode.querySelectorAll(".box")) other.setAttribute("aria-checked", "false");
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

const addressText = (a) => [a?.line, a?.city, a?.district === a?.city ? "" : a?.district, a?.state, a?.pin].filter(Boolean).join(", ");

export function joiningFormHtml(e, { seeSalary = false } = {}) {
  const family = e.family || [];
  const member = (relation) => family.find((m) => m.relation === relation);
  const children = family.filter((m) => m.relation === "Child");
  const spouse = member("Spouse")?.name || "";
  const spouseLabel = { Male: "Wife", Female: "Husband" }[e.gender] || "Spouse";
  const father = member("Father")?.name || (e.gender === "Female" ? spouse : "");
  const contactList = [e.emergencyContact || {}, e.emergencyContact2 || {}];
  const q = e.qualification || {};
  const previous = e.previousJob || {};
  // Only those ESIC covers: the employee declares them for ESIC cover.
  const dependents = family.filter((m) => m.esicCovered);
  const ctc = seeSalary && e.yearlyCtc != null ? `₹ ${Number(e.yearlyCtc).toLocaleString("en-IN")}` : "";

  const page = (content, i) => `<section class="page${i === 1 || i === 2 ? " tight" : ""}"><div class="frame">
<table class="head${i === 0 ? " has-photo" : ""}"><tr><td rowspan="2" class="logo"><img src="${esc(new URL(logo, window.location.href).href)}" alt=""><div><i>Hari Ram</i> <b>Dilip Kumar</b></div></td><td class="co">HRDK JEWEL CRAFT LIMITED</td>${i === 0 ? `<td rowspan="2" class="photo"><div id="photo">Paste passport size photo</div></td>` : ""}</tr>
<tr><td class="title">EMPLOYEE JOINING FORM</td></tr></table>
${content}</div></section>`;

  const personal = `<h2>A. PERSONAL DETAILS</h2>
<table class="fields boxed"><thead><tr><th>Field</th><th>Information</th></tr></thead><tbody>${rows([
    ["Employee Name", line(e.name)],
    ["Father’s/ Husband’s Name", line(father)],
    ["Date of Birth (DD/MM/YYYY)", line(slash(e.dob), "short")],
    ["Gender", boxes(["Male", "Female", "Other"], e.gender)],
    ["Marital Status", boxes(["Single", "Married", "Widowed", "Divorced"], e.maritalStatus)],
    ["Spouse Name (if married)", line(spouse)],
    [
      "Children (Name, DOB)",
      atLeast(children, 2)
        .map((c, i) => `<div class="child">${i + 1}. ${line(c.name, "mid")} DOB: ${line(slash(c.dob), "short")}</div>`)
        .join("")
    ],
    ["Permanent Address", line(addressText(e.permanentSameAsCurrent === "Yes" ? e.address : e.permanentAddress))],
    ["Present Address", line(addressText(e.address))],
    ["Mobile No.", line(e.mobile, "mid")],
    ["Alternate Contact No.", line(e.alternateMobile, "mid")],
    ["Email ID", line(e.email)],
    ["Aadhar No.", line(e.aadhaarNo, "mid")],
    ["PAN No.", line(e.pan, "mid")],
    ["Bank Name", line(e.bank?.bankName, "mid")],
    ["Bank Account No.", line(e.bank?.accountNo, "mid")],
    ["IFSC Code", line(e.bank?.ifscCode, "mid")]
  ])}</tbody></table>`;

  const contacts = `<h2>B. EMERGENCY CONTACT DETAILS</h2>
<table class="grid boxed"><thead><tr><th style="width:27%">Name</th><th style="width:15%">Relationship</th><th style="width:16%">Mobile No.</th><th>Address</th></tr></thead><tbody>
${contactList.map((c) => `<tr>${[c.name, c.relation, c.phone, c.address].map((v) => `<td>${line(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>
<h2>C. QUALIFICATION DETAILS</h2>
<table class="grid boxed"><thead><tr><th style="width:36%">Highest Qualification</th><th style="width:22%">Yes/No</th><th>Degree Name</th></tr></thead><tbody>
${[
  ["10<sup>th</sup> Pass", q.tenth, q.tenthName],
  ["12<sup>th</sup> Pass", q.twelfth, q.twelfthName],
  ["Graduate", q.graduate, q.graduateName],
  ["Post Graduate", q.postGraduate, q.postGraduateName]
]
  .map(([label, passed, name]) => `<tr><td>${label} -</td><td>${boxes(["Yes", "No"], passed)}</td><td>${line(name)}</td></tr>`)
  .join("")}</tbody></table>
<h2>D. EMPLOYMENT DETAILS</h2>
<table class="fields boxed"><thead><tr><th>Field</th><th>Information</th></tr></thead><tbody>${rows([
    ["Fresher/ Experience", line(previous.experience, "mid")],
    ["Previous UAN Available", boxes(["Yes", "No"], previous.uanAvailable)],
    ["If Yes, mention UAN No.", line(previous.uanNo, "mid")],
    ["Previous PF No. (if any)", line(previous.pfNo, "mid")],
    ["Previous ESIC No", line(previous.esicNo, "mid")]
  ])}</tbody></table>`;

  const nominees = `<h2>E. PROVIDENT FUND (PF) NOMINEE DETAILS</h2>
<p>I, ${line(e.name, "mid")}, hereby nominate the following person(s) under the Employees’ Provident Fund Act, 1952. <b><i>(Total of % Share should be 100%)</i></b></p>
<table class="grid boxed small"><thead><tr><th style="width:18%">Nominee Name</th><th style="width:11%">Relationship</th><th style="width:11%">Date of Birth</th><th style="width:13%">Aadhar No.</th><th style="width:13%">Bank Name</th><th style="width:14%">Account No.</th><th style="width:13%">IFSC</th><th>% Share</th></tr></thead><tbody>
${atLeast(e.pfNominees || [], 2)
  .map(
    (n) =>
      `<tr>${[n.name, n.relation, slash(n.dob), n.aadhaar, n.bank?.bankName, n.bank?.accountNo, n.bank?.ifscCode, n.pfShare ? `${n.pfShare}%` : ""]
        .map((v) => `<td>${line(v)}</td>`)
        .join("")}</tr>`
  )
  .join("")}</tbody></table>`;

  const esic = `<h2>F. EMPLOYEE STATE INSURANCE (ESIC) DEPENDENT DETAILS</h2>
<p>I, ${line(e.name, "mid")}, hereby declare the following dependents for the purpose of ESIC coverage under the Employees’ State Insurance Act, 1948.</p>
<table class="grid boxed small"><thead><tr><th style="width:20%">Dependent Name</th><th style="width:11%">Relationship</th><th style="width:11%">Date of Birth</th><th style="width:12%">Aadhar No.</th><th>Address</th><th style="width:14%">Residing with Employee (Y/N)</th></tr></thead><tbody>
${atLeast(dependents, 4)
  .map(
    (m) =>
      `<tr>${[m.name, m.relation === "Spouse" ? spouseLabel : m.relation, slash(m.dob), m.aadhaar, m.residing === "Yes" ? addressText(e.address) : m.address]
        .map((v) => `<td>${line(v)}</td>`)
        .join("")}<td>${boxes(["Yes", "No"], m.residing)}</td></tr>`
  )
  .join("")}</tbody></table>`;

  const declaration = `<h2>G. DECLARATION BY EMPLOYEE</h2>
<p>I hereby declare that all the information furnished above is <b>true, complete, and correct</b> to the best of my knowledge and belief. I understand that any incorrect or false information may lead to disciplinary action or disqualification from statutory benefits. I authorize the company to use the above information for <b>PF, ESIC, and other statutory registrations</b>.</p>
<p><b>Document Submission Confirmation</b><br>I hereby confirm that I have submitted copies of my <b>Aadhar Card, PAN Card, Voter ID, Driving License, and Bank Details</b> to the HR Department for official records.</p>
<p>In case of any change in my personal or family details (such as address, contact information, marital status, dependents, or nominee details), it shall be my responsibility to inform the HR Department in writing and provide the revised information/documents for updating the company records and HR system.<br>
I also confirm that for the purpose of <b>PF and ESIC</b>, I have provided the <b>Aadhar, PAN, and Bank Details</b> of my <b>family members / dependents / nominees</b>, as mentioned above.</p>
<div class="sign"><p><b>Employee Signature:</b> ${penLine}</p><p><b>Employee Name:</b> ${line(e.name, "mid")}</p><p><b>Date:</b> ${line("", "mid")}</p><p><b>Place:</b> ${line("", "mid")}</p></div>`;

  const office = `<h2>H. FOR OFFICE USE ONLY</h2>
<table class="fields"><thead><tr><th>Field</th><th>Details</th></tr></thead><tbody>${rows([
    ["Employee Code (Matrix)", line(e.initialsNo, "mid")],
    ["Employee Code (Business Central)", line(e.employeeId, "mid")],
    ["Department", line([e.department, e.subDepartment].filter(Boolean).join(" / "), "mid")],
    ["Designation", line(e.designation, "mid")],
    ["Reporting Manager", line(e.reportingManager, "mid")],
    ["Date of Joining", line(slash(e.joiningDate), "mid")],
    ["CTC (Annual)", line(ctc, "mid")],
    ["PF Number", line(e.pfNo, "mid")],
    ["UAN Number", line(e.uanNo, "mid")],
    ["ESIC Number", line(e.esicNo, "mid")],
    ["Verified By HR", line("", "mid")],
    ["Date / Signature of HR", penLine],
    ["Remarks", line(e.remarks)]
  ])}</tbody></table>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Joining Form ${esc(e.employeeId)} ${esc(e.name)}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}body{margin:0;font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;font-size:11.5pt;color:#000}
.page{width:210mm;min-height:296mm;padding:8mm;break-after:page;display:flex}.page:last-of-type{break-after:auto}
.frame{flex:1;min-width:0;border:1px solid #555;padding:4mm}
table{width:100%;border-collapse:collapse}td,th{text-align:left;vertical-align:bottom}tr{break-inside:avoid}
.head td{border:2px solid #000;text-align:center;vertical-align:middle}.head .logo{width:28mm;padding:2mm}
/* Same width left and right of the headings, so they sit in the page's centre. */
.head .co,.head .title{padding-right:28mm}.has-photo .logo,.has-photo .photo{width:38mm}.head.has-photo .co,.head.has-photo .title{padding-left:0;padding-right:0}
.photo{padding:1mm}#photo{width:35mm;height:45mm;margin:0 auto;display:flex;align-items:center;justify-content:center;padding:3mm;font-size:8.5pt;color:#777}#photo.filled{padding:0}#photo img{display:block;width:100%;height:100%;object-fit:cover}
.logo img{display:block;width:20mm;height:20mm;margin:0 auto}.logo div{font-size:6.5pt;font-weight:700;white-space:nowrap}.logo i{font-style:normal;color:#1f6f94}.logo b{color:#d11}
.co{font-family:"Times New Roman",serif;font-size:17pt;font-weight:700;padding:1.5mm}.title{font-size:13pt;font-weight:700;padding:4mm}
h2{font-size:11.5pt;margin:7mm 8mm 3mm}p{margin:0 8mm 3mm;line-height:1.55}
.boxed{border:1px solid #444}.fields td,.fields th{padding:2.1mm 3mm}.fields td:first-child,.fields th:first-child{width:34%;vertical-align:top}
.grid td,.grid th{padding:3.2mm 2mm}.small{font-size:8.5pt}.small td{padding-top:5mm;overflow-wrap:anywhere}
.line{display:inline-block;width:88%;min-height:1.35em;border-bottom:1px solid #000;font-weight:600;vertical-align:bottom;overflow-wrap:anywhere;line-height:1.3}
.line.mid{width:62mm}.line.short{width:28mm}.grid .line{width:100%}
.line:empty::before{content:"\\200b"}.box{white-space:nowrap;margin-right:2mm;cursor:pointer}.box::before{content:"☐ "}.box[aria-checked=true]::before{content:"☑ "}.child+.child{margin-top:2.5mm}
.sign{margin-top:10mm}.sign p{margin-bottom:6mm}
/* Pages holding several sections (B to E, F and G): closer rows, so they fit one sheet. */
.tight h2{margin:3mm 8mm 1.5mm}.tight p{margin-bottom:2mm;line-height:1.4}.tight .title{padding:2.5mm}
.tight .fields td,.tight .fields th{padding:1.2mm 3mm}.tight .grid td,.tight .grid th{padding:1.3mm 2mm}.tight .small td{padding-top:2mm}
.tight .sign{margin:7mm 8mm 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6mm 4mm}.tight .sign p{margin:0;display:flex;align-items:flex-end;gap:1mm;white-space:nowrap}.tight .sign .line{flex:1;width:0;min-width:0;white-space:normal}
.bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:center;gap:16px;padding:10px;background:#163832;color:#fff;font-size:11pt}.bar button{padding:7px 22px;border:0;border-radius:6px;background:#fff;color:#163832;font:inherit;font-weight:700;cursor:pointer}.bar button:disabled{opacity:.5;cursor:default}
@media screen{.line[contenteditable]{background:#eef5ff;cursor:text}.line[contenteditable]:focus{outline:2px solid #2563eb}body{background:#e5e7e6}.page{background:#fff;margin:6mm auto;box-shadow:0 1px 6px #0003}}
@media print{.bar{display:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="bar"><span>Click any line to type, click a box to tick it. Typing here changes only this print, it is not saved in HRMS.</span><button type="button" id="print">Print</button></div>
${[personal, contacts + nominees, esic + declaration, office].map(page).join("\n")}
<script>${SCRIPT}</script>
</body></html>`;
}

// The employee's newest uploaded photo that is an image (a PDF can't go in the box).
const photoOf = (employee) => (employee.documents || []).filter((doc) => doc.title === "Photo" && /^image\//.test(doc.mimeType || "")).pop();

// Puts the uploaded photo in the box of the open form. Print waits for it. If
// it can't be read the box stays empty, to paste a photo in.
async function fillPhoto(win, employee) {
  const doc = photoOf(employee);
  if (!doc) return;
  const box = win.document.getElementById("photo");
  const print = win.document.getElementById("print");
  const emptyText = box.textContent;
  box.textContent = "Loading photo…";
  print.disabled = true;
  let url = "";
  try {
    const { data } = await api.get(`/employees/${encodeURIComponent(employee.employeeId)}/documents/${doc.id}`, { responseType: "blob" });
    url = URL.createObjectURL(new Blob([data], { type: doc.mimeType }));
    const img = win.document.createElement("img");
    img.alt = "";
    img.src = url;
    await img.decode();
    box.replaceChildren(img);
    box.classList.add("filled");
  } catch {
    box.textContent = emptyText;
    win.document.querySelector(".bar span").textContent += " The uploaded photo could not be loaded.";
  } finally {
    if (url) URL.revokeObjectURL(url);
    print.disabled = false;
  }
}

// Opens the filled form in a new window, to complete and print. false when the
// browser blocked the window.
export function printJoiningForm(employee, options) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(joiningFormHtml(employee, options));
  win.document.close();
  fillPhoto(win, employee);
  return true;
}
