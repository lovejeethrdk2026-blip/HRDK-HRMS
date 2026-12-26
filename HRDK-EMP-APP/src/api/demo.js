// Sample answers for EXPO_PUBLIC_DEMO=1, so the screens can be tried before
// the server has the /api/me routes. Same shapes as the real server (me.js).
// Any Employee ID works.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const employee = {
  employeeId: "10395",
  name: "RAMESH KUMAR",
  department: "OFFICE & MANAGEMENT DEPARTMENT",
  section: "INFORMATION TECH",
  designation: "CAD Designer",
  joiningDate: "12-06-2021",
  mobile: "98xxxxxx21",
  email: "",
  shift: { in: "09:30", out: "18:30" },
  reportingManager: "SURESH SONI",
  features: { tax: true } // the rest default to on (AuthContext ALL_ON)
};

// Income Tax (Me > Income Tax): a made-up year for the demo.
const taxSections = [
  { key: "hraRent", label: "Rent paid for the year (HRA exemption)", old: "10(13A)", new: "11 (Sch. II)", regime: "old", note: "Landlord PAN needed above ₹1 lakh rent a year." },
  { key: "s80C", label: "80C: PPF, LIC, ELSS, tuition fees, home loan principal, NSC, SSY, 5-year FD", old: "80C", new: "123", regime: "old", note: "Up to ₹1.5 lakh with your PF." },
  { key: "s80CCD1B", label: "80CCD(1B): own NPS, extra", old: "80CCD(1B)", new: "124", regime: "old", note: "Up to ₹50,000." },
  { key: "s80DSelf", label: "80D: health insurance, self / spouse / children", old: "80D", new: "126", regime: "old", note: "₹25,000; ₹50,000 if 60 or older." },
  { key: "s80DParents", label: "80D: health insurance, parents", old: "80D", new: "126", regime: "old", note: "₹25,000; ₹50,000 if a parent is 60 or older." },
  { key: "s24b", label: "Home loan interest, self-occupied house", old: "24(b)", new: "22", regime: "old", note: "Up to ₹2 lakh." }
];
let taxDeclaration = {
  regime: "",
  dob: "",
  metro: "",
  parentsSenior: false,
  landlordName: "",
  landlordPan: "",
  prevEmployer: { name: "", gross: 0, pt: 0, tds: 0 },
  otherIncome: 0,
  items: [
    { _id: "t1", section: "s80C", item: "LIC policy 4471", declared: 60000, proof: 60000, status: "Verified", note: "", proofName: "lic-receipt.pdf", counted: 60000 },
    { _id: "t2", section: "s80DSelf", item: "Mediclaim", declared: 18000, proof: 0, status: "Rejected", note: "Receipt is for last year", proofName: "mediclaim.jpg", counted: 0 }
  ]
};
const taxView = () => ({
  fy: "2026-27",
  tdsMonth: "2026-11",
  salaryUpTo: "2026-10",
  proofCutoffMonth: 1,
  afterCutoff: false,
  metroCities: ["Delhi", "Mumbai", "Kolkata", "Chennai"],
  landlordPanRent: 100000,
  sections: taxSections,
  noTax: false, // set true to see the short "no tax" screen
  noTaxUpTo: 1275000,
  locked: false,
  declaration: taxDeclaration,
  summary: { applied: taxDeclaration.regime || "new", chosen: taxDeclaration.regime, better: "new", saving: 41600, newTax: 54600, oldTax: 96200, taxable: 1235000, yearGross: 1310000, required: 54600, deducted: 31850, remaining: 22750, perMonth: 4550, monthsLeft: 5 },
  notes: [{ level: "info", text: "Regime not chosen: new regime (the default) used" }]
});

const types = [
  { code: "CL", name: "Casual Leave", yearlyDays: 12, paid: true },
  { code: "ML", name: "Medical Leave", yearlyDays: 7, paid: true },
  { code: "PL", name: "Privilege Leave", yearlyDays: 15, paid: true },
  { code: "LWP", name: "Leave Without Pay", yearlyDays: 0, paid: false }
];

let applications = [
  { _id: "a1", type: "CL", fromDate: "2026-10-06", toDate: "2026-10-07", halfDay: false, days: 2, reason: "Family function", status: "Approved", remarks: "", decidedBy: "suresh" },
  { _id: "a2", type: "ML", fromDate: "2026-11-03", toDate: "2026-11-03", halfDay: true, days: 0.5, reason: "Doctor visit", status: "Approved", remarks: "", decidedBy: "suresh" }
];

function balances() {
  const out = {};
  for (const t of types) {
    const used = applications.filter((a) => a.type === t.code && a.status === "Approved").reduce((s, a) => s + a.days, 0);
    const pending = applications.filter((a) => a.type === t.code && a.status === "Pending").reduce((s, a) => s + a.days, 0);
    out[t.code] = { quota: t.yearlyDays, adjust: 0, used, pending, left: t.yearlyDays ? t.yearlyDays - used - pending : null };
  }
  return out;
}

// Company holidays (ADMIN Holidays page): this year's and next year's.
function holidays() {
  const y = new Date().getFullYear();
  return [
    [`${y}-01-26`, "Republic Day"],
    [`${y}-03-04`, "Holi"],
    [`${y}-08-15`, "Independence Day"],
    [`${y}-10-02`, "Gandhi Jayanti"],
    [`${y}-10-20`, "Dussehra"],
    [`${y}-11-09`, "Diwali"],
    [`${y}-11-10`, "Govardhan Puja"],
    [`${y}-12-25`, "Christmas"],
    [`${y + 1}-01-26`, "Republic Day"],
    [`${y + 1}-03-23`, "Holi"]
  ].map(([date, name]) => ({ date, name }));
}

function attendance(month) {
  const [y, m] = month.split("-").map(Number);
  const today = new Date();
  const days = [];
  const last = new Date(y, m, 0).getDate();
  const monthHolidays = holidays().filter((h) => h.date.startsWith(month));
  for (let d = 1; d <= last; d++) {
    const date = new Date(y, m - 1, d);
    if (date > today) break;
    const key = iso(date);
    const leave = applications.find((a) => a.status === "Approved" && a.fromDate <= key && a.toDate >= key);
    const holiday = monthHolidays.find((h) => h.date === key)?.name;
    if (holiday && !(leave && !leave.halfDay)) days.push({ date: key, status: "HO", holiday });
    else if (date.getDay() === 0) days.push({ date: key, status: "WO" });
    else if (leave && !leave.halfDay) days.push({ date: key, status: "L", leave: { type: leave.type, half: false } });
    else if (d % 11 === 0) days.push({ date: key, status: "A" });
    else {
      const late = d % 5 === 0;
      days.push({
        date: key,
        status: leave ? "H" : "P",
        in: late ? "09:52" : "09:27",
        out: leave ? "13:30" : d % 7 === 0 ? "17:10" : "18:36",
        worked: leave ? "4:03" : late ? "7:44" : "8:09",
        late: late ? "0:22" : "",
        earlyOut: d % 7 === 0 ? "1:20" : "",
        ...(leave && { leave: { type: leave.type, half: true } })
      });
    }
  }
  return { month, shift: employee.shift, days, holidays: monthHolidays };
}

const payslips = ["2026-10", "2026-09", "2026-08"].map((month) => ({ month, net: 28450, released: true }));

function payslip(month) {
  return {
    month,
    paidDays: 26,
    earnings: [
      { label: "Basic", amount: 15000 },
      { label: "HRA", amount: 7500 },
      { label: "Conveyance", amount: 1600 },
      { label: "Special Allowance", amount: 6350 }
    ],
    deductions: [
      { label: "PF", amount: 1800 },
      { label: "ESIC", amount: 0 },
      { label: "Professional Tax", amount: 200 }
    ],
    source: "bc365",
    salaryTypes: ["Salary"],
    totalEarnings: 30450,
    totalDeductions: 2000,
    net: 28450
  };
}

const documents = [
  { id: "d1", name: "Offer Letter", category: "Letters", uploadedAt: "2021-06-01" },
  { id: "d2", name: "Appointment Letter", category: "Letters", uploadedAt: "2021-06-12" },
  { id: "d3", name: "Increment Letter 2026", category: "Letters", uploadedAt: "2026-04-01" },
  { id: "d4", name: "Aadhaar Card", category: "ID proof", uploadedAt: "2021-06-12" }
];

// My profile (GET /me/profile/details, server/portal/profile.js), cut down: no
// documents to upload, nothing editable.
function profileDetails() {
  const field = (path, label, value) => ({ path, label, value, missing: !value, editable: false });
  return {
    sections: [
      {
        title: "Employee",
        fields: [
          field("employeeId", "Employee code", "EMP_00101"),
          field("initialsNo", "Matrix ID", employee.employeeId),
          field("name", "Name", employee.name),
          field("department", "Department", employee.department),
          field("subDepartment", "Sub department", employee.section),
          field("designation", "Designation", employee.designation.toUpperCase()),
          field("reportingManager", "Reporting manager", employee.reportingManager),
          field("joiningDate", "Date of joining", employee.joiningDate)
        ]
      }
    ],
    correction: { used: false, at: null },
    missingFields: [],
    missingDocuments: [],
    required: 0,
    documents: []
  };
}

const loanLimits ={ minAmount: 500, maxAmount: 500000, maxMonths: 36 };
let loans = [
  {
    _id: "l1",
    amount: 30000,
    months: 6,
    emi: 5000,
    reason: "House repair",
    status: "Approved",
    approvedAmount: 24000,
    approvedMonths: 6,
    approvedEmi: 4000,
    startMonth: "2026-08",
    remarks: "Up to 2 months' salary",
    createdAt: "2026-07-10T06:30:00.000Z",
    paidOn: "2026-07-20",
    state: {
      stage: "Running",
      amount: 24000,
      emi: 4000,
      paid: 12000,
      balance: 12000,
      emisPaid: 3,
      emisLeft: 3,
      nextMonth: "2026-12",
      lastMonth: "2027-02",
      schedule: [
        { type: "EMI", month: "2026-08", amount: 4000, status: "Paid", paymentId: "p1" },
        { type: "EMI", month: "2026-09", amount: 4000, status: "Paid", paymentId: "p2" },
        { type: "EMI", month: "2026-10", amount: 0, status: "Skipped", note: "Festival month" },
        { type: "EMI", month: "2026-11", amount: 4000, status: "Paid", paymentId: "p3" },
        { type: "EMI", month: "2026-12", amount: 4000, status: "Due" },
        { type: "EMI", month: "2027-01", amount: 4000, status: "Upcoming" },
        { type: "EMI", month: "2027-02", amount: 4000, status: "Upcoming" }
      ]
    }
  }
];

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export async function demoRequest(path, { method = "GET", body } = {}) {
  await wait(350);
  const [route, query = ""] = path.split("?");
  const params = Object.fromEntries(new URLSearchParams(query));

  if (route === "/me/auth/login") {
    if (!body?.employeeId) fail(400, "Enter your Employee ID");
    return { accessToken: "demo", refreshToken: "demo", employee: { ...employee, employeeId: body.employeeId } };
  }
  if (route === "/me/auth/logout") return { ok: true };
  if (route === "/me/profile") return employee;
  if (route === "/me/profile/details") return profileDetails();
  if (route === "/me/attendance") return attendance(params.month || iso(new Date()).slice(0, 7));
  if (route === "/me/holidays") return holidays();
  if (route === "/me/leave" && method === "GET") {
    return { fy: 2026, types, balances: balances(), applications: [...applications].sort((a, b) => b.fromDate.localeCompare(a.fromDate)) };
  }
  if (route === "/me/leave" && method === "POST") {
    const days = body.halfDay ? 0.5 : Math.round((new Date(body.toDate) - new Date(body.fromDate)) / 864e5) + 1;
    const app = { _id: `a${Date.now()}`, ...body, days, status: "Pending", remarks: "" };
    applications = [app, ...applications];
    return app;
  }
  const cancel = route.match(/^\/me\/leave\/(.+)\/cancel$/);
  if (cancel) {
    applications = applications.map((a) => (a._id === cancel[1] ? { ...a, status: "Cancelled" } : a));
    return { ok: true };
  }
  if (route === "/me/loans" && method === "GET") return { limits: loanLimits, requests: loans };
  if (route === "/me/loans" && method === "POST") {
    const amount = Number(body.amount);
    const months = Number(body.months);
    if (loans.some((l) => l.status === "Pending")) fail(409, "You already have a loan request waiting for approval. Cancel it first to send a new one.");
    const loan = { _id: `l${Date.now()}`, amount, months, emi: Math.ceil(amount / months), reason: body.reason, status: "Pending", remarks: "", createdAt: new Date().toISOString() };
    loans = [loan, ...loans];
    return loan;
  }
  const cancelLoan = route.match(/^\/me\/loans\/(.+)\/cancel$/);
  if (cancelLoan) {
    loans = loans.map((l) => (l._id === cancelLoan[1] ? { ...l, status: "Cancelled", remarks: "Cancelled by employee" } : l));
    return { ok: true };
  }
  if (route === "/me/tax" && method === "GET") return taxView();
  if (route === "/me/tax" && method === "PUT") {
    const old = Object.fromEntries(taxDeclaration.items.map((it) => [it._id, it]));
    const items = (body.items || []).map((it, i) => {
      const before = old[it._id];
      if (before?.status === "Verified") return before;
      return { proof: 0, status: "Declared", note: "", proofName: "", ...before, ...it, _id: it._id || `t${Date.now()}${i}`, counted: Number(it.declared) };
    });
    taxDeclaration = { ...taxDeclaration, ...body, items };
    return taxView();
  }
  if (route === "/me/payslips") return payslips;
  const slip = route.match(/^\/me\/payslips\/(\d{4}-\d{2})$/);
  if (slip) return payslip(slip[1]);
  if (route === "/me/documents") return documents;
  if (/^\/me\/documents\/.+\/link$/.test(route)) fail(501, "Documents open once the server is connected (demo mode).");
  fail(404, `Demo has no answer for ${method} ${route}`);
}
