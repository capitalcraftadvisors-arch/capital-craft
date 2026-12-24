// Shared types + content for the "Message to EPC" thread (admin ⇄ EPC), used on
// both the admin profile message window and the EPC portal. Loan + insurance
// share the same shapes; `kind` selects the table/route.

import { completionLabel } from "@/lib/disbursement";
import { BANK_DOC_LABEL } from "@/lib/loan-labels";

export type MsgKind = "loan" | "insurance";
export type MsgSender = "admin" | "epc";

export type MsgAttachment = { path: string; name: string; mime: string };

export type Message = {
  id: string;
  sender: MsgSender;
  author_id: string | null;
  author_name: string | null;
  body: string | null;
  attachments: MsgAttachment[];
  doc_tags: string[];   // documents this issue is about (multi)
  edited_at: string | null;
  created_at: string;
};

// Attention lifecycle read off the parent profile row.
export type Attention = {
  attention_status: "open" | "resolved" | null;
  attention_raised_at: string | null;
  attention_resolved_at: string | null;
  attention_resolved_by: string | null;
  msg_epc_seen_at: string | null;
  msg_admin_seen_at: string | null;
};

// Documents a loan issue can be tagged against. The value doubles as the
// edit-chatbot picker key, so tagging "aadhaar" opens the EPC's edit straight
// to the Aadhaar row (see /dashboard/apply/chat?…&doc=<tag>).
export const DOC_TAGS: { value: string; label: string }[] = [
  { value: "aadhaar", label: "Aadhaar" },
  { value: "pan", label: "PAN card" },
  { value: "ebill", label: "Electricity bill" },
  { value: "rooftop", label: "Rooftop photo" },
  { value: "selfie", label: "Applicant photo" },
  { value: "bank", label: BANK_DOC_LABEL },
  { value: "other_docs", label: "Other documents" },
  { value: "extra_bills", label: "More electricity bills" },
  { value: "extra_rooftops", label: "More rooftop photos" },
  { value: "quotation", label: "Quotation" },
  { value: "coapp_aadhaar", label: "Co-applicant Aadhaar" },
  { value: "coapp_pan", label: "Co-applicant PAN" },
  { value: "loan_amount", label: "Loan amount" },
  { value: "install_pincode", label: "Address / pincode" },
];

// Edit-table keys that aren't one of the tag chips above.
const EDIT_KEY_LABELS: Record<string, string> = {
  aadhaar_front: "Aadhaar — front", aadhaar_back: "Aadhaar — back",
  coapp_aadhaar_front: "Co-applicant Aadhaar — front", coapp_aadhaar_back: "Co-applicant Aadhaar — back",
  coapp_mobile: "Co-applicant mobile", coapp_email: "Co-applicant email",
  borrower_email: "Email", system_type: "System type", plant_use_type: "Property use", connection_category: "Category", loan_config: "Loan configuration",
  aadhaar_mobile: "Aadhaar-linked mobile", marital_status: "Marital status", work: "Work & monthly income", home: "House status",
  brands: "Panel & inverter brand",
};

// The epc_applications columns a Partner Portal edit re-submit may write for
// each key the Capital Craft team can grant (edit_allow, 0085): on an edit the
// submit route writes ONLY the granted keys' columns (15/12/2026 — a re-submit
// rewrote the whole form). [] = kept as user_application_docs rows (/api/upload),
// no column. In no grant: consent, ROI, state subsidy, the applicant's name /
// mobile. Aadhaar front + back are read as a pair, so either side opens both.
// "pan" also files the borrower_pan doc row (no column).
// Copied in migration 0157 guard_epc_loan_columns() grant_map — change both.
// An ID or bill re-uploaded may change the e-bill name tick, and a re-read PAN
// carries its signature, so those keys open them too.
// pan_signed / coapp_pan_signed / ebill_name_confirmed(_by): migration 0166.
const BILL_TICK = ["ebill_name_confirmed", "ebill_name_confirmed_by"];
const AADHAAR_COLS = [
  "aadhaar_name", "aadhaar_dob", "aadhaar_gender", "aadhaar_number", "aadhaar_number_masked",
  "aadhaar_care_of", "aadhaar_address", "aadhaar_front_path", "aadhaar_back_path", "aadhaar_face_path", "kyc_extracted_at",
  ...BILL_TICK,
];
// A co-applicant's documents can add the co-applicant, so they carry its name + the flag.
const COAPP_AADHAAR_COLS = [
  "coapp_aadhaar_name", "coapp_aadhaar_dob", "coapp_aadhaar_gender", "coapp_aadhaar_number", "coapp_aadhaar_number_masked",
  "coapp_aadhaar_care_of", "coapp_aadhaar_address", "coapp_aadhaar_front_path", "coapp_aadhaar_back_path", "coapp_aadhaar_face_path",
  "coapp_name", "bill_on_applicant_name", ...BILL_TICK,
];
export const EDIT_GRANT_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  aadhaar: AADHAAR_COLS, aadhaar_front: AADHAAR_COLS, aadhaar_back: AADHAAR_COLS,
  pan: ["borrower_pan", "borrower_father_name", "borrower_dob", "pan_signed", ...BILL_TICK],
  ebill: [
    "ebill_path", "ebill_uploaded_at", "monthly_bill_amount", "discom_name", "ca_number", "ebill_address_line", "ebill_name",
    ...BILL_TICK,
  ],
  rooftop: ["rooftop_photo_path", "rooftop_photo_uploaded_at", "rooftop_photo_gps"],
  selfie: [],
  bank: [
    "bank_statement_path", "bank_statement_method", "bank_statement_uploaded_at", "bank_account_holder", "bank_name",
    "bank_account_no", "bank_account_type", "bank_ifsc", "bank_mobile", "bank_email", "bank_branch",
  ],
  other_docs: [], extra_bills: [], extra_rooftops: [],
  coapp_aadhaar: COAPP_AADHAAR_COLS, coapp_aadhaar_front: COAPP_AADHAAR_COLS, coapp_aadhaar_back: COAPP_AADHAAR_COLS,
  coapp_pan: [
    "coapp_pan", "coapp_pan_path", "coapp_father_name", "coapp_dob", "coapp_name", "bill_on_applicant_name",
    "coapp_pan_signed", ...BILL_TICK,
  ],
  coapp_mobile: ["coapp_mobile"],
  coapp_email: ["coapp_email"],
  borrower_email: ["borrower_email"],
  install_pincode: ["install_pincode", "install_state", "install_district", "install_city"],
  system_type: ["system_type"],
  // Commercial has no central subsidy, so the subsidy (and its EMI) follow the use.
  plant_use_type: ["plant_use_type", "central_subsidy", "selected_subsidy_emi"],
  connection_category: ["connection_category"],
  // The brands: read from the quotation and corrected in the loan chats; left empty
  // with "Add later", a quotation uploaded later fills an empty brand. So a new
  // quotation opens them too.
  quotation: [
    "proforma_invoice_path", "proforma_uploaded_at", "project_size", "project_size_unit", "total_project_cost",
    "panel_brand", "inverter_brand",
  ],
  loan_amount: ["loan_amount_required", "selected_monthly_emi", "selected_subsidy_emi"],
  loan_config: ["selected_tenure_years", "selected_monthly_emi", "selected_subsidy_emi", "central_subsidy"],
  lead_owner_name: ["lead_owner_name"],
  lead_owner_phone: ["lead_owner_phone"],
  // The Credit Fair details (0165). "work" also opens profession / profession_other
  // so a work change can clear them (the Partner Portal never sets them).
  aadhaar_mobile: ["mobile_aadhaar_linked", "aadhaar_linked_mobile"],
  marital_status: ["marital_status", "coapp_marital_status"],
  work: [
    "employment_type", "profession", "profession_other", "organization_name", "monthly_income",
    "coapp_employment_type", "coapp_organization_name", "coapp_monthly_income",
  ],
  home: ["install_address_status", "lives_at_install", "home_address_status"],
  // Read from the quotation and corrected in the loan chats; left empty with "Add
  // later", a quotation uploaded later fills an empty brand. This row asks the brand
  // turns again in the loan chat.
  brands: ["panel_brand", "inverter_brand"],
};

/** Every column a grant opens (unknown keys open nothing). */
export function editGrantColumns(grant: readonly string[]): Set<string> {
  return new Set(grant.flatMap((k) => (Object.prototype.hasOwnProperty.call(EDIT_GRANT_COLUMNS, k) ? EDIT_GRANT_COLUMNS[k] : [])));
}

export function docTagLabel(v: string | null | undefined): string | null {
  if (!v) return null;
  return DOC_TAGS.find((d) => d.value === v)?.label ?? EDIT_KEY_LABELS[v] ?? completionLabel(v);
}

// One-tap issue templates. Comprehensive across the documents/fields we ask for;
// the composer stays free-text for anything not listed here. `doc` (optional)
// pre-tags which document the issue is about.
export type MsgTemplate = { label: string; body: string; doc?: string };
export const MSG_TEMPLATES: MsgTemplate[] = [
  { label: "Aadhaar blurred", body: "The Aadhaar photo is blurred / unreadable — please re-upload a clear photo of both sides.", doc: "aadhaar" },
  { label: "Aadhaar address unclear", body: "The address on the Aadhaar back is not readable — please re-upload a clearer photo.", doc: "aadhaar" },
  { label: "PAN name mismatch", body: "The name on the PAN doesn't match the Aadhaar — please check and correct the details.", doc: "pan" },
  { label: "PAN unclear", body: "The PAN card photo is blurred / unreadable — please re-upload a clear photo.", doc: "pan" },
  { label: "Bill not in applicant name", body: "The electricity bill is not in the applicant's name — please add the co-applicant (Aadhaar + PAN).", doc: "ebill" },
  { label: "Bill unclear / old", body: "The electricity bill is unclear or outdated — please upload the latest, clearly readable bill.", doc: "ebill" },
  { label: "Rooftop photo missing", body: "A geo-tagged rooftop photo is required — please capture and upload it at the site.", doc: "rooftop" },
  { label: "Rooftop photo unclear", body: "The rooftop photo is unclear — please re-take a clear, geo-tagged photo at the site.", doc: "rooftop" },
  { label: "Applicant photo needed", body: "The applicant's photo is missing or unclear — please upload a clear photo.", doc: "selfie" },
  { label: "Bank statement incomplete", body: "The bank statement is incomplete — please upload the last 6 months, clearly readable.", doc: "bank" },
  { label: "Other documents needed", body: "Please upload the additional documents needed for this file.", doc: "other_docs" },
  { label: "More electricity bills needed", body: "Please upload the electricity bills of all the connections at this site.", doc: "extra_bills" },
  { label: "More rooftop photos needed", body: "Please upload more geo-tagged rooftop photos covering the whole installation area.", doc: "extra_rooftops" },
  { label: "Quotation missing", body: "The quotation / proforma invoice is missing — please upload it.", doc: "quotation" },
  { label: "Quotation unclear", body: "The quotation is unclear or the project size/cost doesn't match — please re-check and re-upload.", doc: "quotation" },
  { label: "Co-applicant docs needed", body: "Co-applicant Aadhaar and PAN are required for this file — please add them.", doc: "coapp_aadhaar" },
  { label: "Loan amount exceeds cost", body: "The loan amount is higher than the project cost — please correct the loan amount.", doc: "loan_amount" },
  { label: "Address / pincode mismatch", body: "The installation address / pincode doesn't match the documents — please correct it.", doc: "install_pincode" },
  { label: "Pendency for login", body: "Please send pendency for login process.", doc: undefined },
  { label: "Docs received, under review", body: "We've received the documents and are reviewing the file — we'll update you shortly.", doc: undefined },
  { label: "Please re-check & resubmit", body: "Please re-check the details and documents, then resubmit the application.", doc: undefined },
];
