// The documents a loan application needs before Doc Sent — ONE rule shared by
// the loan profile (Doc Sent gate + progress), the admin loan table's "x/y docs"
// badge and the Message-to-EPC table. Different screens store a document
// differently (a *_path column, or a user_application_docs row by category), so
// each document counts when EITHER is present. Keeping one rule here is what
// stops the table and the profile from disagreeing again.

import { aadhaarFaceCountsAsPhoto } from "./applicant-photo";

export type LoanDocCols = {
  created_at?: string | null;
  system_type?: string | null;
  bill_on_applicant_name?: boolean | null;
  aadhaar_front_path?: string | null;
  aadhaar_back_path?: string | null;
  aadhaar_face_path?: string | null;
  customer_photo_path?: string | null;
  proforma_invoice_path?: string | null;
  ebill_path?: string | null;
  rooftop_photo_path?: string | null;
  bank_statement_path?: string | null;
  coapp_pan_path?: string | null;
  coapp_aadhaar_front_path?: string | null;
  coapp_aadhaar_back_path?: string | null;
};

// Every *_path column on epc_applications that stores a viewable document —
// the server whitelist for signing (sign-doc, doc-urls).
export const LOAN_PATH_COLUMNS = [
  "aadhaar_front_path",
  "aadhaar_back_path",
  "aadhaar_face_path",
  "ebill_path",
  "proforma_invoice_path",
  "bank_statement_path",
  "customer_photo_path",
  "rooftop_photo_path",
  "coapp_pan_path",
  "coapp_aadhaar_front_path",
  "coapp_aadhaar_back_path",
  "coapp_aadhaar_face_path",
] as const;

// user_application_docs category for each document stored as a row.
export const DOC_CATEGORY = {
  pan: "borrower_pan",
  photo: "customer_photo",
  quotation: "quotation",
  ebill: "electricity_bill",
  rooftop: "borrower_photo",
  bank: "bank_statement",
} as const;

// "This loan has a co-applicant" — the ONE rule for every screen that reads a
// saved loan (checklist, profile, lender summary + Credit Fair email) (15/12/2026;
// before, five screens each had their own). bill_on_applicant_name keeps its
// meaning: false = the e-bill isn't in the applicant's name, so a co-applicant
// is on the file; true = no co-applicant, even when old co-applicant data is
// still on the row. Not answered yet (a draft mid-chat): a co-applicant
// document on file counts.
export type CoappCols = Pick<LoanDocCols, "bill_on_applicant_name" | "coapp_pan_path" | "coapp_aadhaar_front_path" | "coapp_aadhaar_back_path">;
export function hasCoapp(l: CoappCols): boolean {
  if (typeof l.bill_on_applicant_name === "boolean") return !l.bill_on_applicant_name;
  return !!(l.coapp_pan_path || l.coapp_aadhaar_front_path || l.coapp_aadhaar_back_path);
}

export function loanDocChecklist(l: LoanDocCols, categories: Iterable<string>): { key: string; ok: boolean }[] {
  const cats = new Set(categories);
  const row = (k: keyof typeof DOC_CATEGORY) => cats.has(DOC_CATEGORY[k]);
  return [
    { key: "pan", ok: row("pan") },
    { key: "photo", ok: row("photo") || !!l.customer_photo_path || aadhaarFaceCountsAsPhoto(l) },
    { key: "aadhaar_front", ok: !!l.aadhaar_front_path },
    { key: "aadhaar_back", ok: !!l.aadhaar_back_path },
    { key: "quotation", ok: row("quotation") || !!l.proforma_invoice_path },
    // An off-grid system has no grid connection — the bill isn't needed.
    ...(l.system_type === "off_grid" ? [] : [{ key: "ebill", ok: row("ebill") || !!l.ebill_path }]),
    { key: "rooftop", ok: row("rooftop") || !!l.rooftop_photo_path },
    { key: "bank", ok: row("bank") || !!l.bank_statement_path },
    // Co-applicant KYC only when there is a co-applicant.
    ...(hasCoapp(l) ? [
      { key: "coapp_pan", ok: !!l.coapp_pan_path },
      { key: "coapp_aadhaar_front", ok: !!l.coapp_aadhaar_front_path },
      { key: "coapp_aadhaar_back", ok: !!l.coapp_aadhaar_back_path },
    ] : []),
  ];
}
