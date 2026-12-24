// POST  /api/admin/loan-app/[id]/bundle-docs   — bulk document upload + auto-split
// (The PATCH "reclassify" handler had no caller and took any storage_path from
// the body, so another loan's file could be read and filed here — removed 15/12/2026.)
//
// The loan intake chatbot lets the RM drop ONE combined PDF (PAN, Aadhaar
// front/back, e-bill, bank statement, rooftop photo — and optionally the
// co-applicant's PAN/Aadhaar) OR several separate files at once. This route
// classifies each document, splits a combined PDF into clean per-document
// files, stores every split under the SAME GCS folder + epc_applications
// `_path` column + user_application_docs row the corresponding per-doc route
// already uses, and extracts all fields in one pass.
//
// The quotation / proforma invoice is intentionally NOT handled here — Gemini
// tags it "other" and we skip it; it stays its own separate step, unchanged.
//
// Storage/column parity (MUST match the per-doc routes):
//   applicant_pan            → GCS applications/{id}/borrower_pan  + user_application_docs(borrower_pan) + borrower_pan (no path col)
//   applicant_aadhaar_front  → GCS applications/{id}/aadhaar_front + aadhaar_front_path (+ aadhaar_face_path)
//   applicant_aadhaar_back   → GCS applications/{id}/aadhaar_back  + aadhaar_back_path
//   ebill                    → GCS applications/{id}/loan_docs/ebill + ebill_path
//   bank_statement           → GCS applications/{id}/bank_statement  + bank_statement_path
//   rooftop_photo            → GCS applications/{id}/borrower_photo   + user_application_docs(borrower_photo) + rooftop_photo_path
//   applicant_photo          → GCS applications/{id}/customer_photo   + user_application_docs(customer_photo) + customer_photo_path
//   coapp_pan                → GCS applications/{id}/coapp_pan   + coapp_pan_path
//   coapp_aadhaar_front      → GCS applications/{id}/aadhaar_front + coapp_aadhaar_front_path (+ coapp_aadhaar_face_path)
//   coapp_aadhaar_back       → GCS applications/{id}/aadhaar_back  + coapp_aadhaar_back_path
//
// ROBUSTNESS: any per-file failure is skipped (reported in `skipped`), never a
// 500 for the whole request — the chat falls back to the one-by-one turns.
//
// Since 15/12/2026:
//   - the same type twice in one file: the first (page order) is filed as above;
//     a further e-bill / bank statement becomes one more electricity_bill /
//     bank_statement row; a further copy of a one-only document isn't stored and
//     is reported in `skipped` (before, the last copy's path won and the others
//     were linked to nothing);
//   - a doc row is replaced through replaceDocRow (new row first, then the old);
//   - a file a new one replaced in a *_path column is deleted when nothing else
//     on the loan still holds it;
//   - a stored name carries the stored type's extension (.jpg for an image).
//
// Since 23/12/2026 (0166): a PAN is read with its signature (pan_signed /
// coapp_pan_signed), a new e-bill clears the e-bill name tick, and the applicant /
// co-applicant are told apart by the shared name matcher (lib/name-match).

import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { err, dbAs, requireLogin } from "@/lib/api";
import { UUID_RE, EMAIL_RE } from "@/lib/validators";
import { ACCEPTED, safeName } from "@/lib/upload-rules";
import { uploadBuffer, getSignedReadUrl, deleteObject } from "@/lib/gcs";
import { geminiExtract } from "@/lib/gemini-extract";
import { cropAndUploadFace } from "@/lib/aadhaar";
import { maskAadhaar } from "@/lib/aadhaar-mask";
import { isValidPan, isValidIfsc, isValidAadhaar } from "@/lib/doc-validation";
import { errText } from "@/lib/errors";
import { DOC_CATEGORY, LOAN_PATH_COLUMNS } from "@/lib/loan-doc-checklist";
import { deleteUnusedLoanFiles, nameForMime, replaceDocRow } from "@/lib/loan-docs-server";
import { branchFromIfsc } from "@/lib/ifsc-branch";
import { BRAND_MAX } from "@/lib/creditfair-fields";
import { nameTokens } from "@/lib/name-match";
import { BILL_TICK_BY, ID_CHECK_COLUMNS, signedValue } from "@/lib/id-checks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_DIMENSION = 1100; // smaller image → far faster Gemini read (fewer vision tiles); still readable for KYC
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

// ── Document types + filing metadata ─────────────────────────────────────────
type DocType =
  | "applicant_pan" | "applicant_aadhaar_front" | "applicant_aadhaar_back"
  | "ebill" | "bank_statement" | "rooftop_photo" | "applicant_photo"
  | "coapp_pan" | "coapp_aadhaar_front" | "coapp_aadhaar_back" | "other";

type Filing = {
  folder: string;             // GCS subfolder under applications/{id}/
  pathCol?: string;           // epc_applications `_path` column to point at the file
  uploadedAtCol?: string;     // matching `_uploaded_at` column, set to now()
  docRowCategory?: string;    // user_application_docs category to register (openDoc viewer)
  replaceDocRow?: boolean;    // the new row replaces that category's existing rows (PAN parity)
};

const FILING: Record<Exclude<DocType, "other">, Filing> = {
  applicant_pan:           { folder: "borrower_pan",  docRowCategory: "borrower_pan", replaceDocRow: true },
  applicant_aadhaar_front: { folder: "aadhaar_front", pathCol: "aadhaar_front_path" },
  applicant_aadhaar_back:  { folder: "aadhaar_back",  pathCol: "aadhaar_back_path" },
  ebill:                   { folder: "loan_docs/ebill", pathCol: "ebill_path", uploadedAtCol: "ebill_uploaded_at" },
  bank_statement:          { folder: "bank_statement",  pathCol: "bank_statement_path", uploadedAtCol: "bank_statement_uploaded_at" },
  rooftop_photo:           { folder: "borrower_photo",  pathCol: "rooftop_photo_path", uploadedAtCol: "rooftop_photo_uploaded_at", docRowCategory: "borrower_photo", replaceDocRow: true },
  applicant_photo:         { folder: "customer_photo",  pathCol: "customer_photo_path", docRowCategory: "customer_photo", replaceDocRow: true },
  coapp_pan:               { folder: "coapp_pan",   pathCol: "coapp_pan_path" },
  coapp_aadhaar_front:     { folder: "aadhaar_front", pathCol: "coapp_aadhaar_front_path" },
  coapp_aadhaar_back:      { folder: "aadhaar_back",  pathCol: "coapp_aadhaar_back_path" },
};
const ALLOWED_TYPES = new Set<DocType>([...Object.keys(FILING) as DocType[], "other"]);

// A per-type normalized field bag (subset filled per type).
type Normalized = {
  pan?: string | null; name?: string | null; father_name?: string | null; dob?: string | null;
  signed?: boolean | null; // a PAN card carries the holder's signature (0166)
  aadhaar_number?: string | null; gender?: string | null; care_of?: string | null; address?: string | null;
  monthly_bill_amount?: number | null; discom_name?: string | null; ca_number?: string | null;
  ebill_address_line?: string | null; ebill_name?: string | null;
  account_holder?: string | null; bank_name?: string | null; branch?: string | null; account_no?: string | null;
  ifsc?: string | null; account_type?: string | null; mobile?: string | null; email?: string | null;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) { const n = Number(v.replace(/[,₹\s]/g, "")); return isFinite(n) ? n : null; }
  return null;
};

// Validate + normalize the raw fields Gemini returned for one document.
function normalizeFields(raw: Record<string, unknown>): Normalized {
  const panRaw = (str(raw.pan) || "").toUpperCase().replace(/\s/g, "");
  const ifscRaw = (str(raw.ifsc) || "").toUpperCase().replace(/\s/g, "");
  const aadhaarDigits = (str(raw.aadhaar_number) || "").replace(/\D/g, "");
  return {
    pan: isValidPan(panRaw) ? panRaw : null,
    name: str(raw.name),
    father_name: str(raw.father_name),
    dob: str(raw.dob),
    signed: typeof raw.signed === "boolean" ? raw.signed : null,
    aadhaar_number: aadhaarDigits.length === 12 && isValidAadhaar(aadhaarDigits) ? aadhaarDigits : null,
    gender: normGender(str(raw.gender)),
    care_of: str(raw.care_of),
    address: str(raw.address),
    monthly_bill_amount: num(raw.monthly_bill_amount),
    discom_name: str(raw.discom_name),
    ca_number: str(raw.ca_number),
    ebill_address_line: str(raw.ebill_address_line),
    ebill_name: str(raw.ebill_name),
    account_holder: str(raw.account_holder),
    bank_name: str(raw.bank_name),
    branch: str(raw.branch)?.slice(0, BRAND_MAX) ?? null,
    account_no: (str(raw.account_no) || "").replace(/\s/g, "") || null,
    ifsc: isValidIfsc(ifscRaw) ? ifscRaw : null,
    account_type: str(raw.account_type),
    mobile: (() => { const m = (str(raw.mobile) || "").replace(/\D/g, ""); return m.length >= 10 ? m.slice(-10) : null; })(),
    email: str(raw.email),
  };
}
function normGender(g: string | null): string | null {
  if (!g) return null;
  const s = g.toLowerCase();
  if (s.includes("female") || s.includes("महिला")) return "Female";
  if (s.includes("male") || s.includes("पुरुष")) return "Male";
  if (s.includes("trans")) return "Transgender";
  return null;
}

// Write one detected document into the epc_applications patch
// (db, real types + only non-empty) and the chat form patch (all strings, the
// same keys mapExtract in intake/page.tsx produces). `facePath` is passed in
// for aadhaar fronts (cropped separately). Returns a one-line summary.
function applyDoc(
  type: DocType, storagePath: string, f: Normalized,
  db: Record<string, unknown>, form: Record<string, string>,
  facePath: string | null,
): string {
  const setDb = (k: string, v: unknown) => { if (v !== null && v !== undefined && v !== "") db[k] = v; };
  const nowIso = new Date().toISOString();
  const filing = type === "other" ? null : FILING[type];
  if (filing?.pathCol) { setDb(filing.pathCol, storagePath); form[filing.pathCol] = storagePath; }
  if (filing?.uploadedAtCol) { setDb(filing.uploadedAtCol, nowIso); form[filing.uploadedAtCol] = nowIso; }

  switch (type) {
    case "applicant_pan": {
      setDb("borrower_pan", f.pan); if (f.pan) form.borrower_pan = f.pan;
      if (f.name) { form._pan_name = f.name; form.borrower_name = f.name; setDb("borrower_name", f.name); }
      if (f.father_name) { setDb("borrower_father_name", f.father_name); form.borrower_father_name = f.father_name; }
      if (f.dob) form.borrower_dob = f.dob; // DOB flows to DB via the client's coerced update-fields path
      // A new card: its own signed flag, null when the read can't tell (never the old card's).
      db.pan_signed = f.signed ?? null; form.pan_signed = signedValue(f.signed);
      return `PAN ${f.pan || "—"}${f.name ? " · " + f.name : ""}`;
    }
    case "applicant_aadhaar_front": {
      const numOut = f.aadhaar_number;
      // With its masked copy — the profile shows that one (15/12/2026: it kept the old card's).
      if (numOut) { setDb("aadhaar_number", numOut); setDb("aadhaar_number_masked", maskAadhaar(numOut)); form.aadhaar_number = numOut; }
      if (f.name) { setDb("aadhaar_name", f.name); form.aadhaar_name = f.name; form.borrower_name = f.name; setDb("borrower_name", f.name); }
      if (f.gender) { setDb("aadhaar_gender", f.gender); form.aadhaar_gender = f.gender; }
      if (f.dob) { form.aadhaar_dob = f.dob; form.borrower_dob = f.dob; }
      if (facePath) { setDb("aadhaar_face_path", facePath); form.aadhaar_face_path = facePath; }
      return `Aadhaar ${numOut || "—"}${f.name ? " · " + f.name : ""}`;
    }
    case "applicant_aadhaar_back": {
      if (f.care_of) { setDb("aadhaar_care_of", f.care_of); form.aadhaar_care_of = f.care_of; }
      if (f.address) { setDb("aadhaar_address", f.address); form.aadhaar_address = f.address; }
      return `Aadhaar back${f.address ? " · " + f.address.slice(0, 40) : ""}`;
    }
    case "ebill": {
      setDb("monthly_bill_amount", f.monthly_bill_amount);
      if (f.monthly_bill_amount != null) form.monthly_bill_amount = String(f.monthly_bill_amount);
      if (f.discom_name) { setDb("discom_name", f.discom_name); form.discom_name = f.discom_name; }
      if (f.ca_number) { setDb("ca_number", f.ca_number); form.ca_number = f.ca_number; }
      if (f.ebill_address_line) { setDb("ebill_address_line", f.ebill_address_line); form.ebill_address_line = f.ebill_address_line; }
      if (f.ebill_name) { setDb("ebill_name", f.ebill_name); form.ebill_name = f.ebill_name; }
      // A new bill clears the e-bill name tick (0166), as the per-file read does.
      db.ebill_name_confirmed = null; db[BILL_TICK_BY] = null; form.ebill_name_confirmed = "";
      return `E-bill${f.monthly_bill_amount != null ? " ₹" + f.monthly_bill_amount : ""}${f.discom_name ? " · " + f.discom_name : ""}`;
    }
    case "bank_statement": {
      setDb("bank_statement_method", "manual_epdf"); form.bank_statement_method = "manual_epdf";
      if (f.account_holder) { setDb("bank_account_holder", f.account_holder); form.bank_account_holder = f.account_holder; }
      if (f.bank_name) { setDb("bank_name", f.bank_name); form.bank_name = f.bank_name; }
      if (f.branch) { setDb("bank_branch", f.branch); form.bank_branch = f.branch; }
      if (f.account_no) { setDb("bank_account_no", f.account_no); form.bank_account_no = f.account_no; }
      if (f.ifsc) { setDb("bank_ifsc", f.ifsc); form.bank_ifsc = f.ifsc; }
      if (f.account_type) { setDb("bank_account_type", f.account_type); form.bank_account_type = f.account_type; }
      if (f.mobile) { setDb("bank_mobile", f.mobile); form.bank_mobile = f.mobile; }
      // Only a real email: step 4 refuses to save a malformed one.
      if (f.email && EMAIL_RE.test(f.email.trim())) { setDb("bank_email", f.email.trim()); form.bank_email = f.email.trim(); }
      return `Bank ${f.bank_name || "—"}${f.account_no ? " · A/C " + f.account_no : ""}`;
    }
    case "rooftop_photo": return "Rooftop photo";
    case "applicant_photo": return "Applicant photo";
    case "coapp_pan": {
      if (f.pan) { setDb("coapp_pan", f.pan); form.coapp_pan = f.pan; }
      if (f.name) { setDb("coapp_name", f.name); form.coapp_name = f.name; }
      if (f.father_name) { setDb("coapp_father_name", f.father_name); form.coapp_father_name = f.father_name; }
      if (f.dob) form.coapp_dob = f.dob;
      db.coapp_pan_signed = f.signed ?? null; form.coapp_pan_signed = signedValue(f.signed);
      form._has_coapp = "1";
      return `Co-app PAN ${f.pan || "—"}${f.name ? " · " + f.name : ""}`;
    }
    case "coapp_aadhaar_front": {
      const numOut = f.aadhaar_number;
      if (numOut) { setDb("coapp_aadhaar_number", numOut); setDb("coapp_aadhaar_number_masked", maskAadhaar(numOut)); form.coapp_aadhaar_number = numOut; }
      if (f.name) { setDb("coapp_aadhaar_name", f.name); form.coapp_aadhaar_name = f.name; setDb("coapp_name", f.name); form.coapp_name = f.name; }
      if (f.gender) { setDb("coapp_aadhaar_gender", f.gender); form.coapp_aadhaar_gender = f.gender; }
      if (f.dob) { form.coapp_aadhaar_dob = f.dob; form.coapp_dob = f.dob; }
      if (facePath) { setDb("coapp_aadhaar_face_path", facePath); form.coapp_aadhaar_face_path = facePath; }
      form._has_coapp = "1";
      return `Co-app Aadhaar ${numOut || "—"}${f.name ? " · " + f.name : ""}`;
    }
    case "coapp_aadhaar_back": {
      if (f.care_of) { setDb("coapp_aadhaar_care_of", f.care_of); form.coapp_aadhaar_care_of = f.care_of; }
      if (f.address) { setDb("coapp_aadhaar_address", f.address); form.coapp_aadhaar_address = f.address; }
      form._has_coapp = "1";
      return `Co-app Aadhaar back${f.address ? " · " + f.address.slice(0, 40) : ""}`;
    }
    default: return "Other document";
  }
}

// Register (or replace) a user_application_docs row for the doc-row-backed
// categories (borrower_pan / customer_photo / borrower_photo), exactly as the
// per-doc routes do — a replace goes through replaceDocRow: the new row first,
// then the old ones (15/12/2026: the old rows were deleted first, so a failed
// insert left the applicant with no PAN). Answers false when the row couldn't
// be filed; the caller decides (a type with a *_path column is still linked).
async function registerDocRow(
  supabase: SupabaseClient, appId: string, filing: Filing,
  storagePath: string, fileName: string, mime: string,
): Promise<boolean> {
  if (!filing.docRowCategory) return true;
  const row = {
    application_id: appId, category: filing.docRowCategory, storage_path: storagePath,
    file_name: fileName, mime_type: mime, uploaded_by: "admin",
  };
  try {
    if (filing.replaceDocRow) {
      const r = await replaceDocRow(supabase, row);
      if (!r.ok) console.warn("[bundle-docs] doc row insert:", filing.docRowCategory, r.error);
      return r.ok;
    }
    const { error } = await supabase.from("user_application_docs").insert(row);
    if (error) console.warn("[bundle-docs] doc row insert:", filing.docRowCategory, error.message);
    return !error;
  } catch (e) {
    console.warn("[bundle-docs] doc row error:", (e as Error)?.message);
    return false;
  }
}

// Compress an image the same way /api/upload + the extract routes do. PDFs
// pass through untouched.
async function compressImage(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate()
    .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 75, mozjpeg: true }).toBuffer();
}

// ── Combined classify + extract schema/prompt (ONE call per file) ────────────
const STR = { type: "STRING", nullable: true } as const;
const NUM = { type: "NUMBER", nullable: true } as const;
const BOOL = { type: "BOOLEAN", nullable: true } as const;
const BUNDLE_SCHEMA = {
  type: "OBJECT",
  properties: {
    documents: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          source_index: NUM, type: STR, page_start: NUM, page_end: NUM,
          // PAN
          pan: STR, father_name: STR, signed: BOOL,
          // shared (PAN + Aadhaar)
          name: STR, dob: STR,
          // Aadhaar
          aadhaar_number: STR, gender: STR, care_of: STR, address: STR,
          // e-bill
          monthly_bill_amount: NUM, discom_name: STR, ca_number: STR, pincode: STR, ebill_address_line: STR, ebill_name: STR,
          // bank
          account_holder: STR, bank_name: STR, branch: STR, account_no: STR, ifsc: STR, account_type: STR, mobile: STR, email: STR,
        },
      },
    },
  },
};
const BUNDLE_PROMPT =
  "You are given one or more document files, numbered from 0 in the order provided. Read ALL of the files in this request. For EVERY distinct Indian KYC / loan document you find across all files, add one entry to the `documents` array — do not skip any file. " +
  "For each entry set: source_index = the 0-based number of the FILE the document came from; page_start and page_end = the 1-indexed page range within THAT file (use 1 and 1 for a single-page image); type = EXACTLY one of: applicant_pan, applicant_aadhaar_front, applicant_aadhaar_back, ebill, bank_statement, rooftop_photo, applicant_photo, coapp_pan, coapp_aadhaar_front, coapp_aadhaar_back, other; and the fields for that type. " +
  "Most files contain exactly one document (one entry). A single file (e.g. a combined PDF) may contain several — then return one entry per document, all with that file's source_index. " +
  "Extract ONLY what is literally printed; if a field is absent, return null — never guess or invent. Fields per type: " +
  "PAN card (applicant_pan / coapp_pan): pan = 10-char PAN, name = cardholder name, father_name, dob, " +
  "signed = true when the cardholder's signature is on the card (in its signature area, or signed by hand on the card or on the copy), false when there is no signature (an e-PAN printout with no signature is false), null when you can't tell. " +
  "Aadhaar (applicant_aadhaar_front / applicant_aadhaar_back / coapp_aadhaar_front / coapp_aadhaar_back): the FRONT carries name, aadhaar_number (12 digits), dob, gender (Male/Female/Transgender); the BACK carries care_of (S/O, D/O, W/O, C/O) and address (full, ending with the 6-digit PIN). Return the front and back as SEPARATE documents when both are present. " +
  "Electricity bill (ebill): monthly_bill_amount (plain number), discom_name, ca_number (consumer/CA/account number), pincode, ebill_address_line, ebill_name (name the bill is in). " +
  "Bank statement / passbook / cancelled cheque (bank_statement): account_holder, bank_name, branch (the branch name as printed, never the branch code or IFSC), account_no, ifsc (11-char), account_type (Savings/Current), mobile, email. " +
  "A rooftop or solar-site photograph is rooftop_photo. A person's passport-style face photo is applicant_photo. " +
  "A quotation / proforma invoice / cost estimate is 'other' (it is handled separately). Classify anything you cannot place as 'other'. " +
  "The first PAN/Aadhaar person is the applicant; a clearly second person's PAN/Aadhaar is the co-applicant (coapp_*).";

type RawDoc = Record<string, unknown> & { type?: string; page_start?: number; page_end?: number; source_index?: number };

// ── Name-based applicant / co-applicant assignment ───────────────────────────
// Normalize a person's name for fuzzy matching: the shared matcher's words
// (lib/name-match: titles and a W/O part dropped, spellings folded), one space apart.
function normPersonName(s: string | null | undefined): string {
  return nameTokens(s).join(" ");
}
// Rough similarity between two NORMALIZED names. Higher = closer; <=0 means "no
// meaningful signal" so the caller keeps Gemini's own applicant/co-app guess.
function nameMatchScore(a: string, b: string): number {
  if (!a || !b) return -1;
  if (a === b) return 100;
  const ta = a.split(" ").filter(Boolean);
  const tb = b.split(" ").filter(Boolean);
  const setA = new Set(ta);
  let shared = 0; for (const t of tb) if (setA.has(t)) shared++;
  if (shared > 0) return 40 + shared * 10 + (ta[0] && ta[0] === tb[0] ? 15 : 0);
  if (a.includes(b) || b.includes(a)) return 30;
  return -1;
}
// Whether a doc carries a name we can match on (PAN / Aadhaar front).
function isNameBearing(type: DocType): boolean {
  return type === "applicant_pan" || type === "coapp_pan"
    || type === "applicant_aadhaar_front" || type === "coapp_aadhaar_front";
}
// A short confidence label for the client review (matched by name vs. Gemini's guess).
function nameConfidence(type: DocType, name: string | null, appName: string, coName: string): string | null {
  if (!isNameBearing(type)) return null;
  if (!name) return "unnamed";
  if (!appName && !coName) return "gemini";
  const n = normPersonName(name);
  const sa = appName ? nameMatchScore(n, appName) : -1;
  const sc = coName ? nameMatchScore(n, coName) : -1;
  return (sa > 0 || sc > 0) ? "name_matched" : "gemini";
}

// One classified-but-not-yet-stored document, held so we can reassign the
// person (applicant vs co-applicant) by name BEFORE choosing the GCS folder.
type Pending = {
  file: File; isPdf: boolean; srcPdf: PDFDocument | null; pageCount: number;
  scanBuffer: Buffer; scanMime: string;
  raw: RawDoc; type: Exclude<DocType, "other">; fields: Normalized;
};

// Run an async map with a concurrency cap — files/docs process in parallel (so
// N separate files no longer read one-after-another and stack up to minutes),
// but never more than `limit` at once (keeps Gemini/GCS from being hammered).
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length || 1) }, worker));
  return results;
}

// ── POST — classify, split, store, extract ───────────────────────────────────
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;

    const appId = params.id;
    if (!UUID_RE.test(appId)) return err("Invalid application id.", 400);

    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) return err("At least one file is required.", 400);
    // Optional applicant / co-applicant names → drive per-person assignment below.
    const rawAppName = form.get("applicant_name");
    const rawCoName = form.get("coapp_name");
    const appName = normPersonName(typeof rawAppName === "string" ? rawAppName : "");
    const coName = normPersonName(typeof rawCoName === "string" ? rawCoName : "");

    const supabase = dbAs(token);
    // The *_path columns too: the files a new one replaces are cleaned up after.
    const { data: app, error: loadErr } = await supabase
      .from("epc_applications").select(["id", "current_step", "epc_business_id", ...LOAN_PATH_COLUMNS].join(", "))
      .eq("id", appId).maybeSingle<Record<string, unknown>>();
    if (loadErr) return err(loadErr.message, 500);
    if (!app) return err("Loan application not found.", 404);
    if (claims.business_type !== "admin" && app.epc_business_id !== claims.business_id) return err("forbidden", 403);

    const documents: Array<Record<string, unknown>> = [];
    const skipped: Array<{ file_name: string; reason: string }> = [];
    const dbPatch: Record<string, unknown> = {};
    const formPatch: Record<string, string> = {};

    // ── Phase 1: read each file with its OWN focused Gemini call, run in
    // PARALLEL (capped). One big call over all files was too slow and returned
    // empty; per-file calls stay small (one file each → fast, reliable JSON) and
    // fire concurrently. Images are shrunk first (MAX_DIMENSION) so each read is
    // quick. Files can be PDF / JPEG / PNG, in any order.
    const perFile = await mapLimit(files, 6, async (file, fi): Promise<{ pend: Pending[]; skip: Array<{ file_name: string; reason: string }> }> => {
      const fileLabel = file.name || "file";
      const pend: Pending[] = [];
      const skip: Array<{ file_name: string; reason: string }> = [];
      try {
        if (!ACCEPTED.has(file.type)) { skip.push({ file_name: fileLabel, reason: "Unsupported file type" }); return { pend, skip }; }
        const input = Buffer.from(await file.arrayBuffer());
        const isPdf = file.type.includes("pdf");
        const scanBuffer = isPdf ? input : await compressImage(input);
        const scanMime = isPdf ? "application/pdf" : "image/jpeg";

        const result = await geminiExtract<{ documents?: RawDoc[] }>({
          images: [{ buffer: scanBuffer, mime: scanMime }], prompt: BUNDLE_PROMPT, schema: BUNDLE_SCHEMA, label: "bundle",
        });
        const docs = Array.isArray(result?.documents) ? result!.documents! : [];
        if (docs.length === 0) {
          skip.push({ file_name: fileLabel, reason: "Couldn't read this as a known document — please add it one at a time." });
          return { pend, skip };
        }
        let srcPdf: PDFDocument | null = null;
        let pageCount = 1;
        if (isPdf) { srcPdf = await PDFDocument.load(input, { ignoreEncryption: true }); pageCount = srcPdf.getPageCount(); }
        for (const d of docs) {
          const rawType = String(d.type || "other").trim() as DocType;
          const type: DocType = ALLOWED_TYPES.has(rawType) ? rawType : "other";
          if (type === "other") continue; // quotation / unknown → separate step, not stored here
          d.source_index = fi; // keep same-file docs grouped for the name-assignment sort
          pend.push({ file, isPdf, srcPdf, pageCount, scanBuffer, scanMime, raw: d, type, fields: normalizeFields(d) });
        }
      } catch (e) {
        console.error("[bundle-docs] file failed:", fileLabel, (e as Error)?.message);
        skip.push({ file_name: fileLabel, reason: "Couldn't process this file." });
      }
      return { pend, skip };
    });
    const pendings: Pending[] = [];
    for (const r of perFile) { pendings.push(...r.pend); skipped.push(...r.skip); }
    // Group same-file docs together, in page order, so the name-assignment phase
    // (Aadhaar-back follows the nearest preceding front in the same file) works.
    pendings.sort((a, b) => (Number(a.raw.source_index) || 0) - (Number(b.raw.source_index) || 0) || (Number(a.raw.page_start) || 0) - (Number(b.raw.page_start) || 0));

    // ── Phase 2: name-based person assignment (overrides Gemini's applicant_/
    // coapp_ guess when names are provided). PAN + Aadhaar-front carry a name and
    // are matched directly; the nameless Aadhaar-back follows the nearest
    // preceding front in the SAME source file. The e-bill is always the applicant's.
    if (appName || coName) {
      const personFor = (name: string | null | undefined): "app" | "co" | null => {
        const n = normPersonName(name || "");
        if (!n) return null;
        const sa = appName ? nameMatchScore(n, appName) : -1;
        const sc = coName ? nameMatchScore(n, coName) : -1;
        if (sa <= 0 && sc <= 0) return null;   // no signal → keep Gemini's guess
        if (sc <= 0) return "app";
        if (sa <= 0) return "co";
        return sa >= sc ? "app" : "co";
      };
      let lastPerson: "app" | "co" | null = null;
      let lastFile: File | null = null;
      for (const p of pendings) {
        if (p.file !== lastFile) { lastPerson = null; lastFile = p.file; }
        if (p.type === "applicant_pan" || p.type === "coapp_pan") {
          const person = personFor(p.fields.name) ?? (p.type === "coapp_pan" ? "co" : "app");
          p.type = person === "co" ? "coapp_pan" : "applicant_pan";
        } else if (p.type === "applicant_aadhaar_front" || p.type === "coapp_aadhaar_front") {
          const person = personFor(p.fields.name) ?? (p.type.startsWith("coapp") ? "co" : "app");
          p.type = person === "co" ? "coapp_aadhaar_front" : "applicant_aadhaar_front";
          lastPerson = person;
        } else if (p.type === "applicant_aadhaar_back" || p.type === "coapp_aadhaar_back") {
          const person = lastPerson ?? (p.type.startsWith("coapp") ? "co" : "app");
          p.type = person === "co" ? "coapp_aadhaar_back" : "applicant_aadhaar_back";
        }
      }
    }

    // ── Same type twice (15/12/2026) ── the first, in page order, is filed as
    // usual; a further e-bill / bank statement is kept as one more row of its
    // category (no column, no fields — the first one's stay); a further copy of
    // a one-only document is not stored. One task per category, so two copies
    // never race on the same doc row.
    const EXTRA_ROW: Partial<Record<DocType, string>> = { ebill: DOC_CATEGORY.ebill, bank_statement: DOC_CATEGORY.bank };
    const filedTypes = new Set<DocType>();
    const extraRowOf = new Map<Pending, string>();
    const toFile: Pending[] = [];
    for (const p of pendings) {
      const extra = filedTypes.has(p.type) ? EXTRA_ROW[p.type] : undefined;
      if (filedTypes.has(p.type) && !extra) {
        skipped.push({ file_name: p.file.name || p.type, reason: "Same document again — only the first copy is filed." });
        continue;
      }
      filedTypes.add(p.type);
      if (extra) extraRowOf.set(p, extra);
      toFile.push(p);
    }

    // ── Phase 3: split, store, register, extract-apply each pending doc —
    // CONCURRENTLY (capped). Each task builds its own field-patch delta; deltas
    // merge after (no shared-mutation races), and `documents` keeps input order.
    const phase3 = await mapLimit(toFile, 6, async (p, seq) => {
      const type = p.type;
      const filing = FILING[type];
      const extraRow = extraRowOf.get(p) ?? null;
      try {
        let outBuffer: Buffer;
        let outMime: string;
        let pStart = 1, pEnd = 1;
        if (p.isPdf && p.srcPdf) {
          pStart = clamp(Math.round(Number(p.raw.page_start) || 1), 1, p.pageCount);
          pEnd = clamp(Math.round(Number(p.raw.page_end) || pStart), pStart, p.pageCount);
          const out = await PDFDocument.create();
          const indices = [];
          for (let pg = pStart - 1; pg <= pEnd - 1; pg++) indices.push(pg);
          const copied = await out.copyPages(p.srcPdf, indices);
          copied.forEach((pg) => out.addPage(pg));
          outBuffer = Buffer.from(await out.save());
          outMime = "application/pdf";
        } else {
          outBuffer = p.scanBuffer; outMime = p.scanMime; pStart = 1; pEnd = 1;
        }

        // Named by what is stored (an image is now JPEG → .jpg).
        const path = `applications/${appId}/${filing.folder}/${Date.now()}_${seq}_${nameForMime(safeName(p.file.name, type), outMime)}`;
        const fileName = nameForMime(p.file.name || type, outMime);
        await uploadBuffer(path, outBuffer, outMime);
        if (extraRow) {
          const { error: rowErr } = await supabase.from("user_application_docs").insert({
            application_id: appId, category: extraRow, storage_path: path,
            file_name: fileName, mime_type: outMime, uploaded_by: "admin",
          });
          if (rowErr) { await deleteObject(path); throw new Error(`extra row: ${rowErr.message}`); }
        } else if (!(await registerDocRow(supabase, appId, filing, path, fileName, outMime)) && !filing.pathCol) {
          // The PAN has no *_path column — without its row the file is linked to nothing.
          await deleteObject(path);
          throw new Error("doc row not filed");
        }

        // Aadhaar face crop (image only, non-fatal) — mirrors extract-aadhaar.
        let facePath: string | null = null;
        if ((type === "applicant_aadhaar_front" || type === "coapp_aadhaar_front") && outMime.startsWith("image/")) {
          try { facePath = (await cropAndUploadFace(outBuffer, outMime, appId)).storage_path; }
          catch (e) { console.warn("[bundle-docs] face crop:", (e as Error)?.message); }
        }

        // A bank statement without a printed branch: from its IFSC (only the code is sent).
        if (type === "bank_statement" && !extraRow && !p.fields.branch && p.fields.ifsc) p.fields.branch = await branchFromIfsc(p.fields.ifsc);

        const dDb: Record<string, unknown> = {};
        const dForm: Record<string, string> = {};
        const summary = applyDoc(type, path, p.fields, dDb, dForm, facePath);

        let signed: string | null = null;
        if (outMime.startsWith("image/")) { try { signed = await getSignedReadUrl(path, 3600); } catch { /* non-fatal */ } }

        return {
          skipped: null as { file_name: string; reason: string } | null,
          document: {
            type, category: filing.folder, storage_path: path, mime_type: outMime,
            file_name: fileName, page_start: pStart, page_end: pEnd, summary, signed_url: signed,
            name: p.fields.name || null, name_confidence: nameConfidence(type, p.fields.name ?? null, appName, coName),
          } as Record<string, unknown> | null,
          // An extra row sets no column and no fields (the first copy's stay).
          dDb: extraRow ? {} : dDb, dForm: extraRow ? {} : dForm,
        };
      } catch (e) {
        console.error("[bundle-docs] doc failed:", (e as Error)?.message);
        return {
          skipped: { file_name: p.file.name || type, reason: "Couldn't file this document." } as { file_name: string; reason: string } | null,
          document: null as Record<string, unknown> | null,
          dDb: {} as Record<string, unknown>, dForm: {} as Record<string, string>,
        };
      }
    });
    for (const r of phase3) {
      if (r.skipped) { skipped.push(r.skipped); continue; }
      if (r.document) { documents.push(r.document); Object.assign(dbPatch, r.dDb); Object.assign(formPatch, r.dForm); }
    }

    // Persist the extracted fields + `_path` columns to epc_applications. Mirror
    // update-fields' self-heal: retry without DOB/date columns if a coercion
    // rejects the whole patch, so one bad date never loses everything.
    if (Object.keys(dbPatch).length) {
      dbPatch.last_updated_by_user_id = claims.business_id;
      let { error: upErr } = await supabase.from("epc_applications").update(dbPatch).eq("id", appId);
      if (upErr) {
        console.warn("[bundle-docs] update retry (dropping dates):", upErr.message);
        const safe = { ...dbPatch };
        // …and without the PAN signed flags, on a database without 0166.
        for (const k of Object.keys(safe)) if (/_uploaded_at$|_dob$/.test(k) || ([...ID_CHECK_COLUMNS, BILL_TICK_BY] as string[]).includes(k)) delete safe[k];
        ({ error: upErr } = await supabase.from("epc_applications").update(safe).eq("id", appId));
        if (upErr) console.error("[bundle-docs] epc_applications update failed:", upErr.message);
      }
      // The files the new ones replaced in a *_path column — deleted when no
      // row or column of the loan still holds them (15/12/2026: they stayed in
      // GCS for good). The columns as they now are come from the read above.
      if (!upErr) {
        const now: Record<string, unknown> = { ...app, ...dbPatch };
        const replaced = LOAN_PATH_COLUMNS.filter((c) => c in dbPatch && app[c] && app[c] !== dbPatch[c]).map((c) => app[c] as string);
        if (replaced.length) await deleteUnusedLoanFiles(supabase, appId, replaced, { colPaths: LOAN_PATH_COLUMNS.map((c) => now[c]) });
      }
    }

    return NextResponse.json({ ok: true, documents, skipped, form: formPatch });
  } catch (e) {
    const msg = errText(e);
    console.error("[bundle-docs] error:", msg);
    return err(msg, 500);
  }
}
