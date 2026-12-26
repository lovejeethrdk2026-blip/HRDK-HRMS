import { useRef, useState } from "react";
import api, { API_URL } from "../api/axios";
import { useConfirm } from "./ConfirmDialog";
import DocumentViewer from "./DocumentViewer";

// Add Employee > Documents: the employee's PDF / JPG / PNG files. Picked files
// wait in `pending` until the form is saved (a new employee has no record to
// attach them to before that); AddEmployee then sends them with
// uploadDocuments(). Saved files (when editing) open, download or delete
// straight away. Server side: server/employee/employeeDocuments.js.

// Upload slots, shown in these groups.
export const DOCUMENT_GROUPS = [
  {
    heading: "Personal documents",
    titles: [
      "Aadhaar card",
      "PAN card",
      "Voter ID",
      "Driving licence",
      "Ration card",
      "Bank passbook / cheque",
      "Photo",
      "10th marksheet",
      "12th marksheet",
      "UG degree",
      "UG marksheet",
      "PG degree",
      "PG marksheet",
      "Educational certificate",
      "Resume",
      "Offer letter",
      "Experience letter",
      "Previous UAN",
      "Previous PF",
      "Previous ESIC",
      "Other"
    ]
  }
];

export const DOCUMENT_TITLES = DOCUMENT_GROUPS.flatMap((group) => group.titles);

// A family member's paper: "Father Aadhaar card", "Child 2 Aadhaar card". The
// Aadhaar ones are uploaded in the Family section (RowUpload below), not here;
// the employee app also has PAN card and photo of the parents.
const isFamilyTitle = (title) => /^(Father|Mother|Spouse|Child \d+) /.test(title || "");

// DOCUMENT_GROUPS, plus a "Family documents" group of the family papers in docs.
export function documentGroupsOf(docs) {
  const titles = [...new Set(docs.map((doc) => doc.title).filter(isFamilyTitle))].sort();
  return titles.length ? [...DOCUMENT_GROUPS, { heading: "Family documents", titles }] : DOCUMENT_GROUPS;
}

// Papers every employee must have before the form saves (AddEmployee checks
// missingKyc). Empty: no document is required. Add titles here to require them.
export const KYC_TITLES = [];

// KYC titles with no file among the saved and picked documents.
export const missingKyc = (saved, pending) =>
  KYC_TITLES.filter((title) => ![...saved, ...pending].some((doc) => doc.title === title));

const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const EXCEL_EXTS = [".xlsx", ".xls"];
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.xlsx,.xls,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel";

// ".xlsx" / ".xls" / "" from a file name.
const extOfName = (name) => (/\.[^.]+$/.exec(String(name || "").toLowerCase()) || [""])[0];
const isExcel = (name) => EXCEL_EXTS.includes(extOfName(name));

// PDF / JPG / PNG by type, Excel by name (Windows often gives an Excel file no
// type, or a different one). The server checks the content as well.
const allowedFile = (file) => ALLOWED_TYPES.includes(file.type) || isExcel(file.name);

// Picked files as pending uploads under a title: { added, problem }.
function pickFiles(title, files) {
  const bad = [];
  const added = [];
  for (const file of files) {
    if (!allowedFile(file)) bad.push(`${file.name} is not a PDF, JPG, PNG or Excel file`);
    else if (file.size > MAX_BYTES) bad.push(`${file.name} is over 10 MB`);
    else added.push({ key: `${Date.now()}-${Math.random()}`, title, file });
  }
  return { added, problem: bad.join(". ") };
}

const sizeText = (bytes) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

// Same as folderNameOf / titleWords in server/drive/googleDrive.js.
const words = (text) => String(text || "").split(/[^A-Za-z0-9]+/).filter(Boolean);
const upperWords = (text) => words(text).map((word) => word.toUpperCase()).join("_"); // "RISHIKA_SONI"
const titleWords = (text) => words(text).map((word) => word[0].toUpperCase() + word.slice(1)).join("_"); // "Bank_Passbook_Cheque"

// What the server will call the file: 10001_RISHIKA_SONI_Aadhaar_Card.pdf.
const savedName = (code, name, title, file) => {
  const ext = isExcel(file.name)
    ? extOfName(file.name)
    : file.type === "application/pdf" ? ".pdf" : file.type === "image/png" ? ".png" : ".jpg";
  return [code || "Code", upperWords(name) || "NAME", titleWords(title) || "Document"].join("_") + ext;
};


const fileUrl = (employeeId, doc, download) =>
  `${API_URL}/employees/${encodeURIComponent(employeeId)}/documents/${doc.id}${download ? "?download=1" : ""}`;

// Sends each pending file; returns { uploaded: [document], failed: ["name: why"] }.
export async function uploadDocuments(employeeId, pending) {
  const uploaded = [];
  const failed = [];
  for (const { title, file } of pending) {
    try {
      const { data } = await api.post(`/employees/${encodeURIComponent(employeeId)}/documents`, file, {
        params: { title, fileName: file.name },
        headers: { "Content-Type": file.type || "application/octet-stream" }
      });
      uploaded.push(data);
    } catch (err) {
      failed.push(`${file.name}: ${err.response?.data?.message || err.message}`);
    }
  }
  return { uploaded, failed };
}

// Joins every document (saved and picked) into one PDF, in DOCUMENT_TITLES
// order, family papers last: PDFs are copied page by page, JPG / PNG go on their own A4 page with
// the document name on top. An Excel file can't be put in a PDF: it gets a
// page naming it, to open on its own. A file that cannot be read gets a page
// saying so.
// Builds that one PDF and saves it as 10001_RISHIKA_SONI_Documents.pdf. Also
// used by the Documents box on the Employees panel (pages/Employees.jsx).
export async function downloadDocumentsPdf(employeeId, employeeCode, employeeName, saved, pending = []) {
  const bytes = await buildCombinedPdf(employeeId, saved, pending);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = [employeeCode || "Code", upperWords(employeeName) || "NAME", "Documents"].join("_") + ".pdf";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function buildCombinedPdf(employeeId, saved, pending) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const order = (title) => (isFamilyTitle(title) ? DOCUMENT_TITLES.length : DOCUMENT_TITLES.indexOf(slotOf(title)));
  const items = [
    ...saved.map((doc) => ({
      title: doc.title,
      name: doc.fileName,
      type: doc.mimeType,
      read: async () =>
        (
          await api.get(`/employees/${encodeURIComponent(employeeId)}/documents/${doc.id}`, {
            responseType: "arraybuffer"
          })
        ).data
    })),
    ...pending.map((item) => ({
      title: item.title,
      name: item.file.name,
      type: item.file.type,
      read: () => item.file.arrayBuffer()
    }))
  ].sort((a, b) => order(a.title) - order(b.title));

  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.HelveticaBold);
  const A4 = [595.28, 841.89];
  const MARGIN = 18; // small edge so every document uses nearly the full page width
  const HEAD = 22; // room for the document name at the top
  const clean = (text) => text.replace(/[^ -~]/g, "?");
  const notePage = (text) => {
    const page = out.addPage(A4);
    page.drawText(clean(text), { x: MARGIN, y: A4[1] - MARGIN - 14, size: 13, font, color: rgb(0.7, 0.1, 0.1) });
  };
  // New A4 page with the name on top; draws `thing` (image or embedded page)
  // as wide as the page allows, keeping its shape.
  const placeOnA4 = (thing, w0, h0, label, isPage) => {
    const page = out.addPage(A4);
    page.drawText(clean(label), { x: MARGIN, y: A4[1] - MARGIN - 10, size: 10, font });
    const boxW = A4[0] - MARGIN * 2;
    const boxH = A4[1] - MARGIN * 2 - HEAD;
    const scale = Math.min(boxW / w0, boxH / h0);
    const w = w0 * scale;
    const h = h0 * scale;
    const at = { x: (A4[0] - w) / 2, y: MARGIN + (boxH - h), width: w, height: h };
    if (isPage) page.drawPage(thing, at);
    else page.drawImage(thing, at);
  };

  for (const item of items) {
    const label = `${item.title} - ${item.name}`;
    if (isExcel(item.name)) {
      const page = out.addPage(A4);
      page.drawText(clean(`${label}`), { x: MARGIN, y: A4[1] - MARGIN - 14, size: 13, font });
      page.drawText("Excel file: not shown in this PDF. Open or download it from the Documents list.", {
        x: MARGIN,
        y: A4[1] - MARGIN - 36,
        size: 10,
        font,
        color: rgb(0.35, 0.35, 0.35)
      });
      continue;
    }
    try {
      const bytes = await item.read();
      if (item.type === "application/pdf") {
        const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const count = src.getPageCount();
        for (let i = 0; i < count; i += 1) {
          const pageLabel = count > 1 ? `${label} (page ${i + 1} of ${count})` : label;
          // pdf-lib only fails an embed when the file is saved, so try it on a
          // scratch file first; a page that will not embed is copied as it is.
          let fits = true;
          try {
            const probe = await PDFDocument.create();
            const [test] = await probe.embedPdf(src, [i]);
            await test.embed();
          } catch {
            fits = false;
          }
          if (fits) {
            const [embedded] = await out.embedPdf(src, [i]);
            placeOnA4(embedded, embedded.width, embedded.height, pageLabel, true);
          } else {
            const [copied] = await out.copyPages(src, [i]);
            out.addPage(copied);
          }
        }
      } else {
        const img = item.type === "image/png" ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        placeOnA4(img, img.width, img.height, label);
      }
    } catch {
      notePage(`Could not add ${label}`);
    }
  }
  return out.save();
}

// Which slot a document shows under: its own title, or "Other" for titles not
// in DOCUMENT_TITLES (older uploads).
const slotOf = (title) => (DOCUMENT_TITLES.includes(title) ? title : "Other");

// Upload of one document next to its number: a family member's Aadhaar (Family
// section), the ID proofs (Personal information), marksheets, the bank passbook. title is what the file is
// saved under ("Father Aadhaar card"), label the button's text. Picked files
// wait in pending like the Documents section's.
export function RowUpload({ title, label = "Upload", employeeId, saved, onSavedChange, pending, onPendingChange }) {
  const [problem, setProblem] = useState("");
  const [deleting, setDeleting] = useState("");
  const [viewing, setViewing] = useState(null);
  const confirm = useConfirm();
  const inputId = `ae-family-doc-${titleWords(title)}`;

  function add(e) {
    const { added, problem: bad } = pickFiles(title, Array.from(e.target.files || []));
    setProblem(bad);
    if (added.length) onPendingChange([...pending, ...added]);
    e.target.value = "";
  }

  async function remove(doc) {
    const ok = await confirm({
      title: `Delete ${doc.title}?`,
      message: `${doc.fileName} will be deleted (from Google Drive it goes to the bin for 30 days).`,
      confirmLabel: "Delete",
      danger: true
    });
    if (!ok) return;
    setDeleting(doc.id);
    setProblem("");
    try {
      await api.delete(`/employees/${encodeURIComponent(employeeId)}/documents/${doc.id}`);
      onSavedChange(saved.filter((d) => d.id !== doc.id));
    } catch (err) {
      setProblem(err.response?.data?.message || err.message);
    } finally {
      setDeleting("");
    }
  }

  return (
    <div className="ae-family-doc">
      <input id={inputId} className="ae-slot-input" type="file" multiple accept={ACCEPT} aria-label={`Upload ${title}`} onChange={add} />
      <label htmlFor={inputId} className="btn ae-slot-btn">
        {label}
      </label>
      {saved
        .filter((doc) => doc.title === title)
        .map((doc) => (
          <span key={doc.id} className="ae-family-file">
            <button type="button" className="ae-family-file-name" title={`View ${doc.fileName}`} onClick={() => setViewing(doc)}>
              {doc.fileName}
            </button>
            <button type="button" className="ae-family-file-x" aria-label={`Delete ${doc.fileName}`} disabled={deleting === doc.id} onClick={() => remove(doc)}>
              ×
            </button>
          </span>
        ))}
      {pending
        .filter((item) => item.title === title)
        .map((item) => (
          <span key={item.key} className="ae-family-file is-pending" title="Uploads when the form is saved">
            <span className="ae-family-file-name">{item.file.name}</span>
            <button
              type="button"
              className="ae-family-file-x"
              aria-label={`Remove ${item.file.name}`}
              onClick={() => onPendingChange(pending.filter((p) => p.key !== item.key))}
            >
              ×
            </button>
          </span>
        ))}
      {problem && (
        <span className="ae-docs-problem" role="alert">
          {problem}
        </span>
      )}
      <DocumentViewer employeeId={employeeId} doc={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

// elsewhere: the titles uploaded in their own section (Family, ID proofs in
// Personal information, passbook in Bank details, marksheets in Qualification), left out here. Lock all and the one PDF still cover them.
export default function EmployeeDocuments({
  elsewhere = [],
  employeeId,
  employeeCode,
  employeeName,
  saved,
  onSavedChange,
  pending,
  onPendingChange,
  appLocked = [],
  onAppLockedChange
}) {
  const [problem, setProblem] = useState("");
  const [deleting, setDeleting] = useState("");
  const [locking, setLocking] = useState("");
  const [viewing, setViewing] = useState(null); // the document open in the View popup
  const confirm = useConfirm();

  // Employee app: the employee may change a document (a new file replaces the
  // old one) until HR locks it here; Unlock opens it again.
  // titles: one title, or an array for Lock all / Unlock all.
  async function setAppLock(titles, locked) {
    setLocking(Array.isArray(titles) ? "*" : titles);
    setProblem("");
    try {
      const { data } = await api.put(`/employees/${encodeURIComponent(employeeId)}/documents-lock`, {
        titles: [].concat(titles),
        locked
      });
      onAppLockedChange?.(data.appLockedDocs || []);
    } catch (err) {
      setProblem(err.response?.data?.message || err.message);
    } finally {
      setLocking("");
    }
  }
  const inputRefs = useRef({});
  const [combining, setCombining] = useState(false);
  const total = saved.length + pending.length;
  // Document titles that have a file, for Lock all / Unlock all.
  const savedTitles = [...new Set(saved.map((doc) => doc.title))];
  const allLocked = savedTitles.length > 0 && savedTitles.every((title) => appLocked.includes(title));

  async function downloadAll() {
    setCombining(true);
    setProblem("");
    try {
      await downloadDocumentsPdf(employeeId, employeeCode, employeeName, saved, pending);
    } catch (err) {
      setProblem(`Could not make the PDF: ${err.message}`);
    } finally {
      setCombining(false);
    }
  }

  function addFiles(title, files) {
    const { added, problem: bad } = pickFiles(title, files);
    setProblem(bad);
    if (added.length) onPendingChange([...pending, ...added]);
    if (inputRefs.current[title]) inputRefs.current[title].value = "";
  }

  async function remove(doc) {
    const ok = await confirm({
      title: `Delete ${doc.title}?`,
      message: `${doc.fileName} will be deleted (from Google Drive it goes to the bin for 30 days). While the document is not locked, the employee can also change it from the app.`,
      confirmLabel: "Delete",
      danger: true
    });
    if (!ok) return;
    setDeleting(doc.id);
    setProblem("");
    try {
      await api.delete(`/employees/${encodeURIComponent(employeeId)}/documents/${doc.id}`);
      onSavedChange(saved.filter((d) => d.id !== doc.id));
    } catch (err) {
      setProblem(err.response?.data?.message || err.message);
    } finally {
      setDeleting("");
    }
  }

  const docRow = (doc) => (
    <li key={doc.id} className="ae-doc">
      <span className="ae-doc-badge">{doc.mimeType === "application/pdf" ? "PDF" : "IMG"}</span>
      <span className="ae-doc-text">
        <span className="ae-doc-meta">
          {doc.fileName} · {sizeText(doc.size)}
        </span>
      </span>
      <button type="button" className="btn" onClick={() => setViewing(doc)}>
        View
      </button>
      <a className="btn" href={fileUrl(employeeId, doc, true)}>
        Download
      </a>
      <button type="button" className="btn" disabled={deleting === doc.id} onClick={() => remove(doc)}>
        {deleting === doc.id ? "Deleting…" : "Delete"}
      </button>
    </li>
  );

  const pendingRow = (item) => (
    <li key={item.key} className="ae-doc is-pending">
      <span className="ae-doc-badge">{item.file.type === "application/pdf" ? "PDF" : "IMG"}</span>
      <span className="ae-doc-text">
        <span className="ae-doc-meta" title={item.file.name}>
          {item.file.name} · {sizeText(item.file.size)} · saves as{" "}
          {savedName(employeeCode, employeeName, item.title, item.file)}
        </span>
      </span>
      <button type="button" className="btn" onClick={() => onPendingChange(pending.filter((p) => p.key !== item.key))}>
        Remove
      </button>
    </li>
  );

  return (
    <div className="ae-docs">
      <div className="ae-docs-top">
        <p className="ae-docs-hint">PDF, JPG, PNG or Excel (.xlsx, .xls), up to 10 MB each.</p>
        {employeeId && savedTitles.length > 0 && (
          <button
            type="button"
            className="btn"
            disabled={Boolean(locking)}
            title="Employee app: lock or open every uploaded document at once"
            onClick={() => setAppLock(savedTitles, !allLocked)}
          >
            {locking === "*" ? "Saving…" : allLocked ? "🔓 Unlock all" : `🔒 Lock all (${savedTitles.length})`}
          </button>
        )}
        <button type="button" className="btn" disabled={!total || combining} onClick={downloadAll}>
          {combining ? "Making PDF…" : `Download all as one PDF${total ? ` (${total})` : ""}`}
        </button>
      </div>
      {problem && (
        <p className="ae-docs-problem" role="alert">
          {problem}
        </p>
      )}
      {DOCUMENT_GROUPS.map((group) => (
      <section key={group.heading} className="ae-slot-group">
      <h3 className="ae-salary-title">{group.heading}</h3>
      <div className="ae-slots">
        {group.titles.filter((title) => !elsewhere.includes(title)).map((title) => {
          const required = KYC_TITLES.includes(title);
          const here = (d) => slotOf(d.title) === title && !elsewhere.includes(d.title);
          const slotSaved = saved.filter(here);
          const slotPending = pending.filter(here);
          const count = slotSaved.length + slotPending.length;
          const inputId = `ae-doc-${titleWords(title)}`;
          return (
            <div key={title} className={`ae-slot${count ? " has-file" : required ? " is-missing" : ""}`}>
              <div className="ae-slot-head">
                <span className="ae-slot-title">
                  {title}
                  {required && <span className="field-required"> *</span>}
                </span>
                <span className="ae-slot-status">
                  {count ? `✓ ${count} file${count > 1 ? "s" : ""}` : required ? "Missing" : ""}
                </span>
                <input
                  id={inputId}
                  ref={(el) => (inputRefs.current[title] = el)}
                  className="ae-slot-input"
                  type="file"
                  multiple
                  accept={ACCEPT}
                  onChange={(e) => addFiles(title, Array.from(e.target.files || []))}
                />
                {slotSaved.length > 0 && (
                  // Opens the newest file of this document large (each file
                  // in the list below has its own View too).
                  <button type="button" className="btn ae-slot-btn" onClick={() => setViewing(slotSaved[slotSaved.length - 1])}>
                    View
                  </button>
                )}
                <label htmlFor={inputId} className="btn ae-slot-btn">
                  Upload
                </label>
              </div>
              {employeeId && slotSaved.length > 0 && (
                <div className="ae-slot-lock">
                  <span className={appLocked.includes(title) ? "" : "is-open"}>
                    {appLocked.includes(title)
                      ? "🔒 Locked by HR: the employee can't change it in the app"
                      : "🔓 Open in app: the employee can still change this file"}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={locking === title}
                    onClick={() => setAppLock(title, !appLocked.includes(title))}
                  >
                    {locking === title ? "Saving…" : appLocked.includes(title) ? "Unlock" : "Lock"}
                  </button>
                </div>
              )}
              {count > 0 && (
                <ul className="ae-docs-list">
                  {slotSaved.map(docRow)}
                  {slotPending.map(pendingRow)}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      </section>
      ))}
      <DocumentViewer employeeId={employeeId} doc={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
