// Shared loan-application hydration — loads a persisted epc_applications row and
// its document rows into the flat string Form the edit chatbot + the edit table
// both work with. Used by:
//   • the EPC edit chatbot (dashboard/apply/chat) to pre-fill re-asked questions
//   • the admin "Message to EPC" window to render the edit table with current
//     values + View, and pick which rows to open for editing.
// Client-side under RLS (admin = all, EPC = own rows).

import { supabase } from "@/lib/supabase";
import { normalizeAadhaar } from "@/lib/aadhaar-mask";

export type LoanForm = Record<string, string>;

// A stored Aadhaar number only when it is the full 12 digits — a masked or short
// value stays blank, so an edit never sends back "1234" (15/12/2026).
function fullAadhaar(v: unknown): string {
  const n = normalizeAadhaar(v == null ? null : String(v));
  return "number" in n ? n.number ?? "" : "";
}

/** The admin chatbot on a saved application — it loads the profile and asks only
 *  for what's still missing (the profile's "Continue in chat", a converted lead). */
export const adminLoanChatHref = (id: string) => `/admin/app/intake?app=${id}&edit=1`;
// The electricity connection's category (0109) — asked by the EPC chatbot.
export const CATEGORY_LABEL: Record<string, string> = { domestic: "Domestic", non_domestic: "Non-domestic" };

// Profession options by employment type — the classic Step 4 dropdown and the
// admin chatbot offer the same list.
export const SALARIED_PROFESSIONS = ["Government", "Private Sector", "PSU", "Other"];
export const SELF_EMPLOYED_PROFESSIONS = ["Business Owner", "Professional (Doctor / CA / Lawyer)", "Service Provider", "Trader", "Other"];
export function professionsFor(employment: string | null | undefined): string[] {
  if (employment === "salaried") return SALARIED_PROFESSIONS;
  if (employment === "self_employed") return SELF_EMPLOYED_PROFESSIONS;
  return [];
}

export type LoanDocRow = { id: string; category: string; storage_path: string | null; file_name?: string | null };

export type HydratedLoan = {
  form: LoanForm;
  docRows: LoanDocRow[];
  row: Record<string, any>;   // the raw application row (edit_allow, status, …)
};

// Throws when either read fails or the application isn't there — a failed load
// must never pass for an empty application (an edit submitted from it blanked
// every field, 15/12/2026). Callers show the error.
export async function hydrateLoanForm(id: string): Promise<HydratedLoan> {
  const [{ data: la, error: appErr }, { data: docs, error: docsErr }] = await Promise.all([
    supabase().from("epc_applications").select("*").eq("id", id).maybeSingle(),
    supabase().from("user_application_docs").select("id, category, storage_path, file_name").eq("application_id", id),
  ]);
  const loadErr = appErr ?? docsErr;
  if (loadErr) throw new Error(loadErr.message);
  if (!la) throw new Error("Loan application not found");
  const a = la as Record<string, any>;
  const p: LoanForm = {};
  const S = (k: string, v: unknown) => { if (v != null && String(v).trim() !== "") p[k] = String(v); };
  S("borrower_mobile", a.borrower_mobile); S("borrower_name", a.borrower_name); S("borrower_email", a.borrower_email);
  S("borrower_pan", a.borrower_pan); S("borrower_father_name", a.borrower_father_name);
  S("aadhaar_name", a.aadhaar_name); S("aadhaar_dob", a.aadhaar_dob); S("aadhaar_gender", a.aadhaar_gender);
  S("aadhaar_number", fullAadhaar(a.aadhaar_number)); S("aadhaar_care_of", a.aadhaar_care_of); S("aadhaar_address", a.aadhaar_address);
  S("aadhaar_front_path", a.aadhaar_front_path); S("aadhaar_back_path", a.aadhaar_back_path); S("aadhaar_face_path", a.aadhaar_face_path);
  S("ebill_path", a.ebill_path); S("monthly_bill_amount", a.monthly_bill_amount); S("discom_name", a.discom_name);
  S("ca_number", a.ca_number); S("ebill_address_line", a.ebill_address_line); S("ebill_name", a.ebill_name);
  S("proforma_invoice_path", a.proforma_invoice_path); S("rooftop_photo_path", a.rooftop_photo_path);
  S("install_pincode", a.install_pincode); S("install_state", a.install_state); S("install_district", a.install_district); S("install_city", a.install_city);
  S("system_type", a.system_type); S("plant_use_type", a.plant_use_type);
  // Category + lead owner too, so an edit (and the edit table) shows what's on file (15/12/2026).
  S("connection_category", a.connection_category); S("lead_owner_name", a.lead_owner_name); S("lead_owner_phone", a.lead_owner_phone);
  S("project_size", a.project_size); S("project_size_unit", a.project_size_unit); S("total_project_cost", a.total_project_cost); S("loan_amount_required", a.loan_amount_required);
  // roi_percent: an EPC edit computes the EMIs with the loan's own rate (never shown).
  S("central_subsidy", a.central_subsidy); S("state_subsidy", a.state_subsidy); S("roi_percent", a.roi_percent); S("selected_tenure_years", a.selected_tenure_years);
  S("loan_display_id", a.loan_display_id);
  // Co-applicant
  S("coapp_mobile", a.coapp_mobile); S("coapp_email", a.coapp_email); S("coapp_pan", a.coapp_pan); S("coapp_pan_path", a.coapp_pan_path);
  S("coapp_name", a.coapp_name); S("coapp_dob", a.coapp_dob);
  S("coapp_aadhaar_name", a.coapp_aadhaar_name); S("coapp_aadhaar_dob", a.coapp_aadhaar_dob); S("coapp_aadhaar_gender", a.coapp_aadhaar_gender);
  S("coapp_aadhaar_number", fullAadhaar(a.coapp_aadhaar_number)); S("coapp_aadhaar_care_of", a.coapp_aadhaar_care_of); S("coapp_aadhaar_address", a.coapp_aadhaar_address);
  S("coapp_aadhaar_front_path", a.coapp_aadhaar_front_path); S("coapp_aadhaar_back_path", a.coapp_aadhaar_back_path); S("coapp_aadhaar_face_path", a.coapp_aadhaar_face_path);
  S("coapp_father_name", a.coapp_father_name); S("coapp_relation", a.coapp_relation);
  // Roles + earning. Booleans hydrate as "true"/"false". The 0091 columns are simply
  // absent from select("*") on a DB without that migration, so they're skipped.
  S("bill_on_applicant_name", a.bill_on_applicant_name); S("coapp_role_reason", a.coapp_role_reason);
  S("applicant_earning", a.applicant_earning); S("monthly_income", a.monthly_income);
  S("coapp_earning", a.coapp_earning); S("coapp_monthly_income", a.coapp_monthly_income);
  // The Credit Fair details (0165; absent from select("*") before it, so skipped).
  S("mobile_aadhaar_linked", a.mobile_aadhaar_linked); S("aadhaar_linked_mobile", a.aadhaar_linked_mobile);
  S("marital_status", a.marital_status); S("coapp_marital_status", a.coapp_marital_status);
  S("employment_type", a.employment_type); S("organization_name", a.organization_name);
  S("coapp_employment_type", a.coapp_employment_type); S("coapp_organization_name", a.coapp_organization_name);
  S("install_address_status", a.install_address_status); S("lives_at_install", a.lives_at_install); S("home_address_status", a.home_address_status);
  S("panel_brand", a.panel_brand); S("inverter_brand", a.inverter_brand); S("bank_branch", a.bank_branch);
  // The PAN cards signed + the e-bill name tick (0166, lib/id-checks; absent before it, so skipped).
  S("pan_signed", a.pan_signed); S("coapp_pan_signed", a.coapp_pan_signed); S("ebill_name_confirmed", a.ebill_name_confirmed);
  // Photo + bank statement live in user_application_docs (not columns) — surface
  // their paths so the picker/doc-table know they exist.
  const rows = ((docs ?? []) as LoanDocRow[]);
  const byCat = (c: string) => rows.find((d) => d.category === c);
  const selfie = byCat("customer_photo"); if (selfie?.storage_path) S("customer_photo_path", selfie.storage_path);
  // The bank statement: the read one (column, with its details) first, else an uploaded row.
  S("bank_statement_path", a.bank_statement_path); S("bank_statement_method", a.bank_statement_method);
  S("bank_account_holder", a.bank_account_holder); S("bank_name", a.bank_name); S("bank_account_no", a.bank_account_no);
  S("bank_ifsc", a.bank_ifsc); S("bank_account_type", a.bank_account_type); S("bank_mobile", a.bank_mobile); S("bank_email", a.bank_email);
  const bank = byCat("bank_statement"); if (!p.bank_statement_path && bank?.storage_path) S("bank_statement_path", bank.storage_path);
  return { form: p, docRows: rows, row: a };
}
