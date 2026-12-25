// Credit Fair · which of the loan's documents go to Upload Document, under which
// docName, and the body of one upload. Pure: safe in the browser and on the server;
// no reads (the team's document route reads the file and sends it, one per call).
//
// Both stores are read at send time (user_application_docs rows and the *_path
// columns of epc_applications, see lib/loan-doc-checklist), so a swap of applicant
// and co-applicant is always current. A file is sent once even when both stores name
// it (by storage path: the first in the list below wins). Each item's `ref` is its
// docRefId and its step key ("doc:<ref>"): a row's id, or for a column
// "c-<column>-<hash of the path>", so a replaced file gets a new ref and shows as
// not sent.
//
// Still to confirm with Credit Fair (message of 24/12/2026, q. 16): the size limit,
// the docCategory of each docName (we follow their example: the e-bill under "Oth"),
// whether a second upload of a docName adds or replaces, and the custDocIssuedAuth
// values they check.

import { aadhaarFaceCountsAsPhoto } from "./applicant-photo";
import { cfAadhaar12, cfDiscom, type CfLoan } from "./creditfair-map";
import { hasCoapp } from "./loan-doc-checklist";
import { UUID_RE } from "./validators";

export type CfDocName = "PAN" | "APPLICANT_PHOTO" | "APPLICANT_AADHAAR_FRONT" | "APPLICANT_AADHAAR_BACK" | "ELECTRICITY_BILL"
  | "BANK_STATEMENT" | "PASSBOOK" | "SOLAR_QUOTATION" | "ADVANCE_PAYMENT_RECEIPT" | "CO_APPLICANT_PAN"
  | "CO_APPLICANT_AADHAAR_FRONT" | "CO_APPLICANT_AADHAAR_BACK" | "ITR" | "SALARY_SLIP" | "GST_CERTIFICATE"
  | "RENT_AGREEMENT" | "SALE_DEED" | "OTH";
export type CfDocCategory = "KYC" | "Banking" | "Profession" | "Oth";

/** A user_application_docs row as the routes read it. */
export type CfDocRow = { id: string; category: string; storage_path: string; file_name: string | null; mime_type: string | null;
  stored_size_bytes?: number | null; created_at?: string | null };

export type CfDocSource =
  | { kind: "row"; id: string; path: string; mime: string | null; size: number | null }
  | { kind: "col"; column: string; path: string };

export type CfDocItem = { ref: string; label: string; docName: CfDocName; docCategory: CfDocCategory; applicantType: 1 | 2;
  issuedAuth: string; docNo: string; source: CfDocSource };

/** The largest file sent: Credit Fair's 18 MB (their answer, 25/12/2026), read as 18,000,000
 *  bytes, the lower reading. Its base64 (24 MB) stays under the UAT relay's limit. */
export const CF_DOC_MAX_BYTES = 18_000_000;

/** Row categories never sent: from the lender (sanction letter, disbursement advice), the
 *  My Day reminders (loan agreement, VKYC, NACH) and every 2nd-tranche document (that stays on
 *  email). The co-applicant's Aadhaar face crop is never sent either, nor the applicant's except
 *  as the photo of an older loan. */
export const CF_DOC_SKIP_CATEGORIES: ReadonlySet<string> = new Set([
  "sanction_letter", "disbursement_advice", "loan_agreement", "vkyc", "nach",
  "completion_invoice", "completion_plant_photo", "completion_report", "completion_panel_photo",
  "completion_inverter_photo", "completion_meter_photo", "completion_other", "completion_dcr",
]);

const text = (v: unknown): string => (v == null ? "" : String(v).trim());

// FNV-1a, 32 bits, as 8 hex digits: a short stable hash with no crypto (runs in the browser too).
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The docRefId of a file kept in a *_path column: "c-<column>-<FNV-1a of the path>". */
export function cfDocRefForPath(column: string, path: string): string {
  return `c-${column}-${fnv1a(path)}`;
}

const time = (r: CfDocRow) => {
  const t = Date.parse(text(r.created_at));
  return Number.isFinite(t) ? t : 0;
};
// A category's rows, oldest first (the list's own order for the same time).
const rowsOf = (docs: readonly CfDocRow[], ...cats: string[]) =>
  docs.map((r, i) => ({ r, i })).filter(({ r }) => cats.includes(r.category) && text(r.storage_path))
    .sort((a, b) => time(a.r) - time(b.r) || a.i - b.i).map(({ r }) => r);
const newest = (docs: readonly CfDocRow[], cat: string): CfDocRow | null => {
  const rows = rowsOf(docs, cat);
  return rows.length ? rows[rows.length - 1] : null;
};

// The issuing authority: Credit Fair's field takes 3+ characters.
const auth = (v: unknown, fallback: string) => (text(v).length >= 3 ? text(v) : fallback);

// What an "other" row is, by its file name.
const BY_FILE_NAME: [RegExp, CfDocName, CfDocCategory, string | null][] = [
  [/\bitr\b|income tax return/i, "ITR", "Profession", "ITD"],
  [/salary|pay ?slip/i, "SALARY_SLIP", "Profession", "EMPLOYER"],
  [/\bgst\b/i, "GST_CERTIFICATE", "Profession", "GSTN"],
  [/rent(al)? agreement/i, "RENT_AGREEMENT", "Oth", "SELF"],
  [/sale deed|registry/i, "SALE_DEED", "Oth", "SELF"],
  [/passbook/i, "PASSBOOK", "Banking", null],   // null: the bank's name
];

const withoutExt = (name: string) => name.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim();

/** The documents to send, in order (stage3-5-spec.md section 3.5), each file once. */
export function cfDocList(l: CfLoan, docs: readonly CfDocRow[], opts: { epcName?: string | null } = {}): CfDocItem[] {
  const out: CfDocItem[] = [];
  const seen = new Set<string>();
  type Base = Omit<CfDocItem, "ref" | "source">;
  const fromRow = (r: CfDocRow | null, base: Base) => {
    const path = r ? text(r.storage_path) : "";
    if (!r || !path || seen.has(path)) return;
    seen.add(path);
    const size = r.stored_size_bytes == null ? null : Number(r.stored_size_bytes);
    out.push({ ...base, ref: r.id, source: { kind: "row", id: r.id, path, mime: r.mime_type ?? null, size: Number.isFinite(size) ? size : null } });
  };
  const fromCol = (column: string, base: Base) => {
    const path = text(l[column]);
    if (!path || seen.has(path)) return;
    seen.add(path);
    out.push({ ...base, ref: cfDocRefForPath(column, path), source: { kind: "col", column, path } });
  };
  // A numbered group ("Electricity bill 1", "Electricity bill 2"): the label is set once all are in.
  const numbered = (label: string, add: () => void) => {
    const from = out.length;
    add();
    const added = out.slice(from);
    if (added.length > 1) added.forEach((it, i) => { it.label = `${label} ${i + 1}`; });
  };

  const kyc = (docName: CfDocName, label: string, applicantType: 1 | 2, issuedAuth: string, docNo: string): Base =>
    ({ label, docName, docCategory: "KYC", applicantType, issuedAuth, docNo });
  const aadhaarNo = cfAadhaar12(l.aadhaar_number) ?? "";

  // 1-4: the applicant's KYC.
  fromRow(newest(docs, "borrower_pan"), kyc("PAN", "PAN card", 1, "NSDL", text(l.borrower_pan).toUpperCase()));
  const photo = kyc("APPLICANT_PHOTO", "Applicant photo", 1, "SELF", "");
  const photoRow = newest(docs, "customer_photo");
  if (photoRow) fromRow(photoRow, photo);
  else if (text(l.customer_photo_path)) fromCol("customer_photo_path", photo);
  else if (aadhaarFaceCountsAsPhoto(l)) fromCol("aadhaar_face_path", photo);
  fromCol("aadhaar_front_path", kyc("APPLICANT_AADHAAR_FRONT", "Aadhaar (front)", 1, "UIDAI", aadhaarNo));
  fromCol("aadhaar_back_path", kyc("APPLICANT_AADHAAR_BACK", "Aadhaar (back)", 1, "UIDAI", aadhaarNo));

  // 5-7: the co-applicant's KYC, only when there is one.
  if (hasCoapp(l)) {
    const coNo = cfAadhaar12(l.coapp_aadhaar_number) ?? "";
    fromCol("coapp_pan_path", kyc("CO_APPLICANT_PAN", "Co-applicant PAN card", 2, "NSDL", text(l.coapp_pan).toUpperCase()));
    fromCol("coapp_aadhaar_front_path", kyc("CO_APPLICANT_AADHAAR_FRONT", "Co-applicant Aadhaar (front)", 2, "UIDAI", coNo));
    fromCol("coapp_aadhaar_back_path", kyc("CO_APPLICANT_AADHAAR_BACK", "Co-applicant Aadhaar (back)", 2, "UIDAI", coNo));
  }

  // 8: the e-bill(s), issued by the DISCOM.
  const code = cfDiscom(l.discom_name, l.install_state);
  const ebill: Base = { label: "Electricity bill", docName: "ELECTRICITY_BILL", docCategory: "Oth", applicantType: 1,
    issuedAuth: code === "OTH" ? auth(l.discom_name, "DISCOM") : code, docNo: text(l.ca_number) };
  numbered("Electricity bill", () => {
    fromCol("ebill_path", ebill);
    rowsOf(docs, "electricity_bill").forEach((r) => fromRow(r, ebill));
  });

  // 9: the bank statement(s).
  const bank: Base = { label: "Bank statement", docName: "BANK_STATEMENT", docCategory: "Banking", applicantType: 1,
    issuedAuth: auth(l.bank_name, "BANK"), docNo: "" };
  numbered("Bank statement", () => {
    fromCol("bank_statement_path", bank);
    rowsOf(docs, "bank_statement").forEach((r) => fromRow(r, bank));
  });

  // 10-12: from the EPC and the DISCOM.
  const quote: Base = { label: "Quotation", docName: "SOLAR_QUOTATION", docCategory: "Oth", applicantType: 1, issuedAuth: auth(opts.epcName, "EPC"), docNo: "" };
  if (text(l.proforma_invoice_path)) fromCol("proforma_invoice_path", quote);
  else fromRow(newest(docs, "quotation"), quote);
  fromRow(newest(docs, "mmr_advance_receipt"),
    { label: "Advance receipt", docName: "ADVANCE_PAYMENT_RECEIPT", docCategory: "Oth", applicantType: 1, issuedAuth: "EPC", docNo: "" });
  fromRow(newest(docs, "feasibility_report"),
    { label: "Feasibility report", docName: "OTH", docCategory: "Oth", applicantType: 1, issuedAuth: "DISCOM", docNo: "" });

  // 13: the rooftop photo(s).
  const roof: Base = { label: "Rooftop photo", docName: "OTH", docCategory: "Oth", applicantType: 1, issuedAuth: "SELF", docNo: "" };
  numbered("Rooftop photo", () => {
    fromCol("rooftop_photo_path", roof);
    rowsOf(docs, "borrower_photo").forEach((r) => fromRow(r, roof));
    rowsOf(docs, "rooftop_photo_extra").forEach((r) => fromRow(r, roof));
  });

  // 14: every other document, named by its file name.
  for (const r of rowsOf(docs, "other", "income_proof", "property_doc", "borrower_aadhaar")) {
    const name = text(r.file_name);
    const hit = BY_FILE_NAME.find(([re]) => re.test(name));
    const [docName, docCategory, issued] = hit ? [hit[1], hit[2], hit[3]] : ["OTH" as const, "Oth" as const, "SELF"];
    fromRow(r, { label: withoutExt(name) || "Other document", docName, docCategory, applicantType: 1,
      issuedAuth: issued ?? auth(l.bank_name, "BANK"), docNo: "" });
  }
  return out;
}

export type CfDocFormat = "pdf" | "jpg" | "png";

const MIME_FORMAT: Record<string, CfDocFormat> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png" };

/** The file's format from its first bytes (%PDF, FF D8 FF, 89 50 4E 47); with no bytes to
 *  read (`head` null or too short), from the row's mime type for those three. Null: not one
 *  Credit Fair takes from us (the bytes win over a mime type that says otherwise). */
export function cfDocFormat(head: Uint8Array | null, mime: string | null): CfDocFormat | null {
  if (head && head.length >= 4) {
    if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return "pdf";
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpg";
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "png";
    return null;
  }
  return MIME_FORMAT[text(mime).toLowerCase().split(";")[0].trim()] ?? null;
}

/** Why a file isn't sent (the step is saved "skipped" with it, no call): over CF_DOC_MAX_BYTES,
 *  or not a PDF / JPG / PNG. `format` undefined = not checked yet. */
export function cfDocSkipReason(size: number | null, format: CfDocFormat | null | undefined): string | null {
  if (size != null && Number.isFinite(size) && size > CF_DOC_MAX_BYTES) return "Over 18 MB";
  if (format === null) return "File type not accepted";
  return null;
}

/** The path is a file of this loan (applications/<loan id>/…), with no "." or ".." parts. */
export function cfDocInLoan(appId: string, path: string): boolean {
  if (!UUID_RE.test(text(appId)) || typeof path !== "string" || path.includes("\\")) return false;
  const prefix = `applications/${appId}/`;
  return path.startsWith(prefix) && path.length > prefix.length && !path.split("/").some((s) => s === "." || s === "..");
}

/** POST uploadDocument: one file, base64. */
export function cfUploadBody(item: CfDocItem, applicationNo: string, format: CfDocFormat, base64: string): Record<string, unknown> {
  return {
    applicationNo,
    applicantType: item.applicantType,
    custDocNo: item.docNo,
    docCategory: item.docCategory,
    custDocIssuedCountry: "IN",
    custDocIssuedAuth: item.issuedAuth,
    docFormat: format,
    docRefId: item.ref,
    custDocIssuedOn: null,
    custDocExpDate: null,
    docName: item.docName,
    custDocPassword: "",
    docContent: base64,
  };
}
