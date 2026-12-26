import { escapeHtml as esc, letterhead, openPrintWindow, slash } from "./loanNoc";

// Two printed papers of a loan, opened in a new window to complete and print
// (layout of the office's Staff Loan Manager Excel):
//   Advance Letter  Hindi: page 1 the employee's request, page 2 the
//                   declaration for the two security cheques.
//   Loan Form       English, one A4 page, from the saved loan form.
// details: { loan, form, employee, previous } of GET /loans/requests/:id/details.
// Blue text can be corrected before printing; nothing typed there is saved.

// Hindi 0 to 99, for the amount in words.
const HINDI =
  "शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सरसठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे".split(" ");
const HINDI_MONTHS = ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"];

// 30000 -> "तीस हज़ार रुपये मात्र" (whole rupees, below 1 crore)
export function hindiRupees(amount) {
  const n = Math.floor(Number(amount) || 0);
  if (n <= 0) return "";
  const parts = [
    [Math.floor(n / 100000), "लाख"],
    [Math.floor((n % 100000) / 1000), "हज़ार"],
    [Math.floor((n % 1000) / 100), "सौ"],
    [n % 100, ""]
  ];
  return `${parts
    .filter(([count]) => count)
    .map(([count, unit]) => `${HINDI[count]} ${unit}`.trim())
    .join(" ")} रुपये मात्र`;
}

const num = (n) => (n === null || n === undefined || n === "" ? "" : Number(n).toLocaleString("en-IN"));
const f = (value) => `<span class="f" contenteditable="plaintext-only" spellcheck="false">${esc(value)}</span>`;
// Day of a timestamp in India, "YYYY-MM-DD".
const dayOf = (at) => (at ? new Date(new Date(at).getTime() + 5.5 * 3600000).toISOString().slice(0, 10) : "");
// The 31 March coming up: the last day of the financial year.
const yearEnd = (today) => `${Number(today.slice(0, 4)) + (today.slice(5) > "03-31" ? 1 : 0)}-03-31`;
const hindiDay = (iso) => `${Number(iso.slice(8))} ${HINDI_MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

// What was approved once HR approved, else what was asked.
function termsOf(loan) {
  const approved = loan.status === "Approved";
  return {
    amount: approved ? loan.approvedAmount : loan.amount,
    months: approved ? loan.approvedMonths : loan.months,
    emi: approved ? loan.approvedEmi : loan.emi
  };
}

const PAGE_CSS = `
h2::before{content:none}
.grid{width:100%;border-collapse:collapse;margin:2mm 0;font-size:10.5pt}
.grid th,.grid td{border:1px solid #777;padding:1.3mm 2.5mm;text-align:left;vertical-align:top;font-weight:400}
.grid th{width:21%;background:#f1f3f5;font-weight:700}.grid td{width:29%}.grid.even th,.grid.even td{width:25%}
.title{margin:4mm 0 3mm;text-align:center;font-size:14pt}
.body p{margin:0 0 3mm;font-size:11.5pt;line-height:1.7}.body h2,h2.sec{margin:4mm 0 1mm;font-size:11.5pt}
.signs{display:flex;justify-content:space-between;gap:6mm;margin-top:18mm;font-size:10pt}.signs span{flex:1;border-top:1px solid #000;padding-top:1.5mm;text-align:center}
.one{width:60mm;margin:12mm 0 0;border-top:1px solid #000;padding-top:1.5mm;font-size:10pt;text-align:center}
.note{font-weight:700}`;

const paper = (title, pages) =>
  openPrintWindow({
    title,
    css: PAGE_CSS,
    hint: "Blue text can be corrected before printing. Changes here are not saved in HRMS.",
    pages: pages.map((page) => `${letterhead()}${page}`)
  });

const rows = (list) => list.map(([a, b, c, d]) => (c === undefined ? `<tr><th>${a}</th><td colspan="3">${f(b)}</td></tr>` : `<tr><th>${a}</th><td>${f(b)}</td><th>${c}</th><td>${f(d)}</td></tr>`)).join("");

export function printAdvanceLetter({ loan, form, employee, previous }, today) {
  const { amount, months, emi } = termsOf(loan);
  const asked = form?.loanDate || dayOf(loan.createdAt);
  const old = form ? form.previousLoan : previous;
  const oldTable = `<table class="grid even"><tr><th>Issued Date</th><th>Amount Transferred</th><th>Total Installment Paid</th><th>Total Balance</th></tr>
<tr><td>${f(slash(old?.date))}</td><td>${f(num(old?.amount))}</td><td>${f(old ? num(old.amount - old.balance) : "")}</td><td>${f(num(old?.balance))}</td></tr></table>`;
  const chequeTable = (cheque, holder) =>
    `<table class="grid"><tr><th>चेक नंबर</th><td>${f(cheque?.number)}</td><th>बैंक</th><td>${f(cheque?.bank)}</td></tr><tr><th>खाता धारक का नाम</th><td colspan="3">${f(holder)}</td></tr></table>`;
  const oldHeading = "पिछले ऋण और पुनर्भुगतान का विवरण";

  const request = `<h1 class="title">कर्मचारी द्वारा आवश्यक अग्रिम धन के लिए प्रपत्र</h1>
<table class="grid">${rows([
    ["नाम", loan.name, "डिपार्टमेंट", loan.department],
    ["कर्मचारी संख्या", loan.code || loan.employeeId, "दिनांक", slash(asked)],
    ["संपर्क नंबर", employee.mobile, "DOJ", employee.joiningDate.replace(/-/g, "/")]
  ])}</table>
<div class="body"><p>माननीय,</p>
<p>सविनय निवेदन है कि मैं आपकी फैक्ट्री के ${f(loan.department)} डिपार्टमेंट में काम करता/करती हूँ। मैं आपसे अनुरोध करता/करती हूँ कि कुछ व्यक्तिगत कारणों से मुझे <b>${f(num(amount))}</b> रुपये (शब्दों में: ${f(hindiRupees(amount))}) की आवश्यकता है। कृपया मुझे यह राशि प्रदान करें।</p>
<p>कारण: ${f(loan.reason)}</p>
<p>मैं इस अग्रिम राशि का पुनर्भुगतान <b>${f(months)}</b> माह में करूँगा/करूँगी। आपसे अनुरोध है कि इस राशि को मेरे मासिक वेतन में से <b>${f(num(emi))}</b> रुपये प्रति माह काट लें।</p>
<h2>${oldHeading}</h2>${oldTable}
<p class="note">नोट: वेतन वृद्धि प्राप्त करने के लिए ऋण राशि को ${f(hindiDay(yearEnd(today)))} तक चुकाकर शून्य करना आवश्यक है।</p>
<p>धन्यवाद।</p></div>
<div class="signs"><span>कर्मचारी हस्ताक्षर</span><span>डिपार्टमेंट मैनेजर हस्ताक्षर</span><span>निदेशक हस्ताक्षर</span><span>कैशियर</span></div>`;

  const declaration = `<h1 class="title">घोषणा</h1>
<h2 class="sec">${oldHeading}</h2>${oldTable}
<div class="body"><p><b>विषय: लोन के लिए सिक्योरिटी चेक जमा करना।</b></p>
<p>यह मेरे, ${f(loan.name)} को लोन दिनांक ${f(slash(form?.loanDate))} के तहत मंज़ूर किए गए <b>${f(num(amount))}</b> रुपये के लोन के संदर्भ में है। कंपनी की शर्तों के अनुसार, मैं इसके साथ एक पोस्ट-डेटेड कंपनी के पक्ष में ब्लैंक चेक जमा कर रहा/रही हूँ:</p>
${chequeTable(form?.employeeCheque, loan.name)}
<h2>नियम और शर्तें:</h2>
<p>1. यह चेक पूरी तरह से ऊपर बताए गए लोन की सिक्योरिटी के तौर पर जारी किया गया है।<br>2. कंपनी को यह चेक पेश करने का अधिकार तभी होगा, जब मैं तय की गई EMI चुकाने में नाकाम रहूँ।<br>3. लोन का पूरा भुगतान हो जाने पर यह चेक मुझे तुरंत लौटा दिया जाना चाहिए।<br>4. इस चेक का किसी अन्य उद्देश्य के लिए दुरुपयोग नहीं किया जाना चाहिए।</p></div>
<div class="signs"><span>कर्मचारी हस्ताक्षर</span><span>HRDK JEWEL CRAFT LIMITED</span></div>
<div class="body"><h2>गारंटर का सिक्योरिटी चेक</h2>
<p>मैं, ${f(form?.guarantor?.name)}, उपरोक्त लोन के गारंटर के रूप में, कंपनी के पक्ष में एक ब्लैंक चेक जमा कर रहा/रही हूँ और ऊपर लिखी सभी शर्तें मुझे मान्य हैं:</p>
${chequeTable(form?.guarantorCheque, form?.guarantor?.name)}</div>
<div class="one">गारंटर हस्ताक्षर</div>`;

  return paper(`Advance Letter ${loan.loanNo || ""} ${loan.name}`, [request, declaration]);
}

export function printLoanForm({ loan, form, employee, previous }) {
  const { amount, months, emi } = termsOf(loan);
  const old = form ? form.previousLoan : previous;
  const section = (title, list) => `<h2 class="sec">${title}</h2><table class="grid">${rows(list)}</table>`;
  const page = `<h1 class="title">EMPLOYEE LOAN FORM</h1>
<table class="grid">${rows([["Loan No", loan.loanNo, "Application Date", slash(form?.loanDate || dayOf(loan.createdAt))]])}</table>
${section("1. Employee details", [
    ["Employee Name", loan.name, "Employee ID", loan.code || loan.employeeId],
    ["Designation", employee.designation, "Department", loan.department],
    ["Mobile", employee.mobile, "Date of Joining", employee.joiningDate.replace(/-/g, "/")],
    ["Monthly Salary (Rs.)", num(form?.monthlySalary ?? employee.monthlySalary)],
    ["Address", employee.address]
  ])}
${section("2. Bank details (salary account)", [
    ["Bank Name", employee.bankName, "Account No.", employee.accountNo],
    ["IFSC Code", employee.ifscCode, "Branch", form?.bankBranch]
  ])}
${section("3. Previous loan details", [
    ["Loan Date", slash(old?.date), "Loan Amount (Rs.)", num(old?.amount)],
    ["Balance (Rs.)", num(old?.balance), "EMIs Paid / Left", old ? `${old.emisPaid} / ${old.emisLeft}` : ""],
    ["Status", old ? (old.balance > 0 ? "Outstanding" : "Closed") : "None"]
  ])}
${section("4. New loan", [
    ["Loan Amount (Rs.)", num(amount), "Tenure (EMIs)", months],
    ["Interest % p.a.", "0", "Monthly EMI (Rs.)", num(emi)],
    ["Reason for Loan", loan.reason]
  ])}
${section("5. Guarantor details", [
    ["Guarantor Name", form?.guarantor?.name, "Relation / Designation", form?.guarantor?.relation],
    ["Mobile", form?.guarantor?.mobile, "ID (Aadhaar / PAN / Emp ID)", form?.guarantor?.idNo],
    ["Address", form?.guarantor?.address]
  ])}
${section("6. Blank cheques received as security", [
    ["Employee Cheque: Bank", form?.employeeCheque?.bank, "Employee Cheque No.", form?.employeeCheque?.number],
    ["Guarantor Cheque: Bank", form?.guarantorCheque?.bank, "Guarantor Cheque No.", form?.guarantorCheque?.number]
  ])}
<h2 class="sec">Declaration</h2>
<p>I declare that the information given above is true and correct. I request the company to sanction the loan and authorise recovery of the EMI from my monthly salary. I have handed over one signed blank cheque of my own and one of my guarantor as security, and I agree that the company may present them in case of default. The guarantor accepts joint responsibility for repayment if I fail to repay.</p>
<div class="signs form"><span>Applicant Signature</span><span>Guarantor Signature</span><span>Accounts / HR</span><span>Approved By</span></div>
<p style="margin-top:3mm">Date: ____________</p>`;
  return paper(`Loan Form ${loan.loanNo || ""} ${loan.name}`, [
    `<style>.grid{margin:.5mm 0;font-size:9.5pt}.grid th,.grid td{padding:.7mm 2mm}h2.sec{margin:2mm 0 .5mm;font-size:10.5pt}.title{margin:2mm 0;font-size:13pt}.signs{margin-top:13mm}</style>${page}`
  ]);
}
