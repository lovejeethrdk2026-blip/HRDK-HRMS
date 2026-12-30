// Gratuity Nomination Form (Form F) — bilingual, as prescribed under Rule 6(1)
// of the Payment of Gratuity (Central) Rules, 1972 — with this employee's
// details filled in from the HRMS record, opened in a new window to print (Save
// as PDF works too). Every line can be typed on before printing; that changes
// the paper only, nothing is saved. The signature line is for the pen.
//
// The nominee rows start from the PF nominees on the record: the same family
// members, with their share. The employee may change any of it on the sheet.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slash = (dmy) => String(dmy ?? "").replace(/-/g, "/"); // "15-08-1995" -> "15/08/1995"

// A value on its line, to type on; the line alone when there is none.
const line = (value, size = "") => `<span class="line ${size}" contenteditable="plaintext-only" spellcheck="false">${esc(value)}</span>`;
const penLine = `<span class="line short"></span>`;
// At least `count` rows, so there is always room to write.
const atLeast = (list, count) => [...list, ...Array(Math.max(0, count - list.length)).fill({})];

// Runs in the form's window: Enter to the next line, Print.
const SCRIPT = `
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.classList.contains("line")) {
    e.preventDefault();
    const stops = [...document.querySelectorAll(".line[contenteditable]")];
    stops[stops.indexOf(e.target) + 1]?.focus();
  }
});
document.getElementById("print").onclick = () => window.print();
`;

// Years completed on today's date, from a "DD-MM-YYYY" date of birth.
const ageOf = (dob) => {
  const [d, m, y] = String(dob ?? "").split("-").map(Number);
  if (!d || !m || !y) return "";
  const today = new Date();
  let age = today.getFullYear() - y;
  const had = today.getMonth() + 1 > m || (today.getMonth() + 1 === m && today.getDate() >= d);
  if (!had) age -= 1;
  return age >= 0 ? String(age) : "";
};

const addressText = (a) => [a?.line, a?.city, a?.district === a?.city ? "" : a?.district, a?.state, a?.pin].filter(Boolean).join(", ");

export function gratuityFormHtml(e) {
  const address = addressText(e.address);
  const nominees = atLeast(e.pfNominees || [], 3);

  // One numbered question: English label, the line, the Hindi label under it.
  const field = (no, english, hindi, value) =>
    `<div class="field"><div class="ask"><span class="no">${no}.</span><span class="en">${english}</span>${line(value)}</div><div class="hi">${hindi}</div></div>`;

  const page1 = `<div class="titles">
<div class="t1">Gratuity Nomination Form (form f) – Bilingual</div>
<div class="t2">Nomination for Gratuity</div>
<div class="t2 hi big">ग्रेच्युटी हेतु नामांकन प्रपत्र</div>
</div>
<p class="rule"><i>(To be filled by the Employee at the time of joining. As prescribed under Rule 6(1) of the Payment of Gratuity (Central) Rules, 1972)</i></p>
<p class="rule hi"><i>(कर्मचारी द्वारा नियुक्ति के समय भरा जाने वाला प्रपत्र भुगतान ग्रेच्युटी (केंद्रीय) नियम, 1972 के नियम 6(1) के अंतर्गत)</i></p>
<div class="fields">
${field(1, "Name of Employee:", "कर्मचारी का नाम", e.name)}
${field(2, "Employee ID :", "कर्मचारी आईडी", e.employeeId)}
${field(3, "Department / Section:", "विभाग / अनुभाग", [e.department, e.subDepartment].filter(Boolean).join(" / "))}
${field(4, "Designation:", "पदनाम", e.designation)}
${field(5, "Date of Appointment (DD/MM/YYYY):", "नियुक्ति की तिथि (दिन/माह/वर्ष)", slash(e.joiningDate))}
${field(6, "Address of Employee:", "कर्मचारी का पता:", address)}
</div>
<h2>NOMINATION DETAILS</h2>
<h2 class="hi big">नामांकन विवरण</h2>
<p>I hereby nominate the person(s) mentioned below, who is/are member(s) of my family, to receive the gratuity payable in the event of my death during my service tenure.</p>
<p class="hi">मैं नीचे उल्लिखित व्यक्ति/व्यक्तियों को, जो मेरे परिवार के सदस्य हैं, मेरी सेवा अवधि के दौरान मेरी मृत्यु की स्थिति में देय ग्रेच्युटी प्राप्त करने हेतु नामित करता/करती हूँ।</p>`;

  const page2 = `<table class="grid"><thead><tr>
<th style="width:21%">NAME OF NOMINEE</th><th style="width:22%">RELATIONSHIP WITH EMPLOYEE</th><th style="width:7%">AGE</th><th>ADDRESS</th><th style="width:16%">GRATUITY SHARE (IN %)</th>
</tr></thead><tbody>
${nominees
  .map(
    (n) =>
      `<tr>${[n.name, n.relation, ageOf(n.dob), n.name ? (n.sameAddress === false ? n.address : address) : "", n.pfShare ? `${n.pfShare}%` : ""]
        .map((v) => `<td>${line(v)}</td>`)
        .join("")}</tr>`
  )
  .join("")}
</tbody></table>
<p class="note"><i>(Total share should be 100%)</i></p>
<p class="note hi"><i>(कुल हिस्सा 100% होना चाहिए)</i></p>
<h3>7. Contingency Nomination (If nominee predeceases the employee)</h3>
<h3 class="hi big">आकस्मिक नामांकन (यदि नामिनी की मृत्यु कर्मचारी से पूर्व हो जाए)</h3>
<div class="fields">
<div class="field"><div class="ask"><span class="en wide">Name of Alternate Nominee(s):</span>${line("")}</div><div class="hi plain">वैकल्पिक नामिनी का नाम</div></div>
<div class="field"><div class="ask"><span class="en wide">Relationship:</span>${line("")}</div><div class="hi plain">संबंध</div></div>
</div>
<h2>DECLARATION</h2>
<h2 class="hi big">घोषणा</h2>
<p>I hereby declare that the nominee(s) mentioned above is/are member(s) of my family as defined under the Payment of Gratuity Act, 1972. I also understand that this nomination supersedes any previous nomination made by me.</p>
<p class="hi">मैं यह घोषणा करता/करती हूँ कि उपरोक्त नामित व्यक्ति भुगतान ग्रेच्युटी अधिनियम, 1972 के अंतर्गत परिभाषित मेरे परिवार के सदस्य हैं। मैं यह भी समझता/समझती हूँ कि यह नामांकन मेरे द्वारा किए गए किसी भी पूर्व नामांकन को निरस्त करता है।</p>
<div class="close">
<div class="field"><div class="ask"><span class="en short-label">Place:</span>${line("", "short")}</div><div class="hi plain">स्थान</div></div>
<div class="field"><div class="ask"><span class="en short-label">Date:</span>${line("", "short")}</div><div class="hi plain">दिनांक</div></div>
<div class="field"><div class="ask"><span class="en short-label">Signature:</span>${penLine}</div><div class="hi plain">कर्मचारी के हस्ताक्षर</div></div>
<div class="field"><div class="ask"><span class="en">Name of Employee:</span>${line(e.name, "mid")}</div><div class="hi plain">कर्मचारी का नाम</div></div>
</div>`;

  const page = (content) => `<section class="page"><div class="frame">${content}</div></section>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Gratuity Form F ${esc(e.employeeId)} ${esc(e.name)}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}body{margin:0;font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;font-size:11pt;color:#000}
.hi{font-family:"Nirmala UI","Noto Sans Devanagari",Calibri,Arial,sans-serif}
.page{width:210mm;min-height:296mm;padding:10mm;break-after:page;display:flex}.page:last-of-type{break-after:auto}
.frame{flex:1;min-width:0;border:0.8pt solid #000;padding:9mm 8mm}
.titles{text-align:center}.t1{font-weight:700;font-size:12.5pt;margin-bottom:4mm}.t2{font-weight:700;font-size:11.5pt}.big{font-size:13pt}
.rule{margin:0 0 1mm;font-size:10pt;line-height:1.45}.titles+.rule{margin-top:6mm}
.fields{margin:8mm 0 0}.field{margin-bottom:5mm}
.ask{display:flex;align-items:flex-end;gap:1.5mm;white-space:nowrap}
.no{width:5mm}.en{white-space:nowrap}.en.wide{min-width:0}.en.short-label{width:22mm}
.field .hi{margin-left:6mm}.field .hi.plain{margin-left:0}
.line{flex:1;min-width:0;display:inline-block;min-height:1.3em;border-bottom:0.8pt solid #000;font-weight:600;text-indent:0;line-height:1.3;white-space:normal;overflow-wrap:anywhere}
.line.short{flex:0 0 46mm}.line.mid{flex:0 0 70mm}
.line:empty::before{content:"\\200b"}
h2{font-size:11pt;margin:7mm 0 1mm;font-weight:700}h2+h2{margin-top:0}
h3{font-size:11pt;margin:7mm 0 1mm;font-weight:700}h3+h3{margin-top:0}
p{margin:0 0 2mm;line-height:1.5}
table{width:100%;border-collapse:collapse}.grid td,.grid th{border:0.8pt solid #000;padding:2.5mm 2mm;text-align:left;vertical-align:top;font-size:10pt}
.grid th{font-weight:400}.grid td{height:12mm}.grid .line{border-bottom:0;width:100%;display:block}
.note{margin:4mm 0 0;font-size:10pt}
.close{margin-top:6mm}.close .field{margin-bottom:4mm}
.bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:center;gap:16px;padding:10px;background:#163832;color:#fff;font-size:11pt}.bar button{padding:7px 22px;border:0;border-radius:6px;background:#fff;color:#163832;font:inherit;font-weight:700;cursor:pointer}
@media screen{.line[contenteditable]{background:#eef5ff;cursor:text}.line[contenteditable]:focus{outline:2px solid #2563eb}body{background:#e5e7e6}.page{background:#fff;margin:6mm auto;box-shadow:0 1px 6px #0003}}
@media print{.bar{display:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="bar"><span>Click any line to type. Typing here changes only this print, it is not saved in HRMS.</span><button type="button" id="print">Print</button></div>
${page(page1)}
${page(page2)}
<script>${SCRIPT}</script>
</body></html>`;
}

// Opens the filled Form F in a new window, to complete and print. false when
// the browser blocked the window.
export function printGratuityForm(employee) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(gratuityFormHtml(employee));
  win.document.close();
  return true;
}
