// Intake chat — how a saved application and the extract routes' replies become the chat's form fields.

import type { Fetched, Form } from "@/components/chat/types";
import { hasCoapp as loanHasCoapp } from "@/lib/loan-doc-checklist";
import { normalizeAadhaar } from "@/lib/aadhaar-mask";
import { brandValue } from "@/lib/creditfair-fields";
import { signedValue } from "@/lib/id-checks";
import type { Turn } from "./script";
import { brandOtherFlag, signedRow } from "./form-rules";

// Map an existing application row → the chat's form field map (all strings;
// the boolean e-bill flag becomes "yes"/"no").
const PREFILL_KEYS = [
  "borrower_name", "borrower_mobile", "borrower_email", "borrower_pan", "borrower_father_name", "customer_photo_path", "lead_owner_name", "install_pincode", "install_state", "install_district", "install_city", "install_address", "system_type", "plant_use_type",
  "aadhaar_name", "aadhaar_dob", "aadhaar_gender", "aadhaar_care_of", "aadhaar_address", "aadhaar_front_path", "aadhaar_back_path", "aadhaar_face_path",
  "project_size", "project_size_unit", "total_project_cost", "loan_amount_required", "monthly_bill_amount", "discom_name", "ca_number", "ebill_address_line", "ebill_name", "ebill_path", "ebill_uploaded_at", "proforma_invoice_path", "proforma_uploaded_at", "rooftop_photo_path", "rooftop_photo_uploaded_at",
  "coapp_name", "coapp_mobile", "coapp_email", "coapp_father_name", "coapp_dob", "coapp_pan", "coapp_pan_path", "coapp_relation", "coapp_aadhaar_name", "coapp_aadhaar_dob", "coapp_aadhaar_gender", "coapp_aadhaar_care_of", "coapp_aadhaar_address", "coapp_aadhaar_front_path", "coapp_aadhaar_back_path", "coapp_aadhaar_face_path",
  "employment_type", "profession", "profession_other", "organization_name", "annual_income", "bank_statement_method", "bank_statement_path", "bank_statement_uploaded_at", "bank_account_holder", "bank_name", "bank_account_no", "bank_ifsc", "bank_account_type", "bank_mobile", "bank_email",
  "central_subsidy", "state_subsidy", "roi_percent", "selected_tenure_years", "selected_monthly_emi", "selected_subsidy_emi",
  // Credit Fair details (booleans become "true" / "false"). coapp_earning (the
  // Partner Portal's answer) narrows the co-applicant's work choices; never saved here.
  "mobile_aadhaar_linked", "aadhaar_linked_mobile", "marital_status", "coapp_marital_status",
  "monthly_income", "coapp_employment_type", "coapp_organization_name", "coapp_monthly_income", "coapp_earning",
  "install_address_status", "lives_at_install", "home_address_status", "panel_brand", "inverter_brand", "bank_branch",
  // The PAN signatures and the e-bill name tick (0166; "true" / "false").
  "pan_signed", "coapp_pan_signed", "ebill_name_confirmed",
];
// The Aadhaar number as the save routes take it (15/12/2026): the full 12 digits,
// else the masked copy — never an old masked / 4-digit value from the full
// column, which every save now refuses.
function aadhaarOnFile(full: unknown, masked: unknown): string {
  for (const v of [full, masked]) {
    const n = normalizeAadhaar(v == null ? "" : String(v));
    if (!("error" in n) && n.masked) return n.number ?? n.masked;
  }
  return "";
}
export function prefillFromApp(a: Record<string, any>): Form {
  const f: Form = {};
  for (const k of PREFILL_KEYS) if (a[k] != null && a[k] !== "") f[k] = String(a[k]);
  const aadhaar = aadhaarOnFile(a.aadhaar_number, a.aadhaar_number_masked);
  if (aadhaar) f.aadhaar_number = aadhaar;
  const coappAadhaar = aadhaarOnFile(a.coapp_aadhaar_number, a.coapp_aadhaar_number_masked);
  if (coappAadhaar) f.coapp_aadhaar_number = coappAadhaar;
  // Documents uploaded as rows (the partner chat, the multi-file uploaders) count
  // as on file too — else the chat asks for a document the profile already shows.
  const ROW_PATH: Record<string, string> = {
    bank_statement: "bank_statement_path", customer_photo: "customer_photo_path", borrower_photo: "rooftop_photo_path",
    quotation: "proforma_invoice_path", electricity_bill: "ebill_path",
  };
  for (const d of (Array.isArray(a.docs) ? a.docs : []) as { category: string; storage_path: string | null }[]) {
    const k = ROW_PATH[d.category];
    if (k && !f[k] && d.storage_path) f[k] = d.storage_path;
  }
  // The profile's own co-applicant rule (15/12/2026 — a co-applicant name left
  // on the row brought back a co-applicant answered "No").
  if (loanHasCoapp(a)) { f.bill_on_applicant_name = "no"; f._has_coapp = "1"; f.coapp_needed = "yes"; }
  else if (a.bill_on_applicant_name === true) { f.bill_on_applicant_name = "yes"; f.coapp_needed = "no"; }
  if (a.consent_at) f.consent = "yes";
  // Made by an EPC: the team edits it without the info sheet (pointers 23/12/2026).
  if (a.created_by === "epc") f._epc_made = "1";
  return f;
}

// Map an extract route's JSON response → { form patch, fetched-field list }.
export function mapExtract(turn: Turn, j: Record<string, any>): { patch: Form; fields: Fetched[] } {
  const coapp = turn.extraForm?._coapp === "1";
  const row = (label: string, value: any, field?: string): Fetched => {
    const v = value == null || value === "" ? "" : String(value);
    return { label, value: v, ok: !!v, field };
  };
  if (turn.extractRoute === "extract-aadhaar") {
    const f = j.fields ?? {}, p = j.storage_paths ?? {};
    if (coapp) return { patch: {
      // The FULL 12-digit number (the reader gives a masked copy only with it);
      // the save writes the masked copy alongside.
      coapp_aadhaar_name: f.name ?? "", coapp_aadhaar_dob: f.dob ?? "", coapp_aadhaar_gender: f.gender ?? "", coapp_aadhaar_number: f.aadhaar_number ?? "",
      coapp_aadhaar_care_of: f.care_of ?? "", coapp_aadhaar_address: f.address ?? "",
      coapp_aadhaar_front_path: p.front ?? "", coapp_aadhaar_back_path: p.back ?? "", coapp_aadhaar_face_path: p.face ?? "",
      coapp_name: f.name ?? "", coapp_dob: f.dob ?? "",
    }, fields: [row("Name", f.name, "coapp_aadhaar_name"), row("DOB", f.dob, "coapp_aadhaar_dob"), row("Aadhaar", f.aadhaar_number ?? f.aadhaar_masked)] };
    return { patch: {
      // The FULL 12-digit number (the reader gives a masked copy only with it);
      // the save writes the masked copy alongside.
      aadhaar_name: f.name ?? "", aadhaar_dob: f.dob ?? "", aadhaar_gender: f.gender ?? "", aadhaar_number: f.aadhaar_number ?? "",
      aadhaar_care_of: f.care_of ?? "", aadhaar_address: f.address ?? "",
      aadhaar_front_path: p.front ?? "", aadhaar_back_path: p.back ?? "", aadhaar_face_path: p.face ?? "",
      // Auto-fill the applicant identity so the RM doesn't type it (only when read).
      ...(f.name ? { borrower_name: f.name } : {}),
      ...(f.dob ? { borrower_dob: f.dob } : {}),
    }, fields: [row("Name", f.name, "borrower_name"), row("DOB", f.dob, "aadhaar_dob"), row("Gender", f.gender, "aadhaar_gender"), row("Aadhaar", f.aadhaar_number ?? f.aadhaar_masked), row("Address", f.address, "aadhaar_address")] };
  }
  if (turn.extractRoute === "extract-coapp-pan") {
    const f = j.fields ?? {};
    // Whether the card is signed ("" = the read couldn't tell): shown, never blocking.
    const signed = signedValue(f.signed);
    if (turn.applicantPan) {
      // Same PAN OCR, mapped to the APPLICANT.
      return { patch: {
        borrower_pan: f.pan ?? "",
        pan_signed: signed,
        _pan_name: f.name ?? "", // transient — used by the name check (not persisted)
        ...(f.name ? { borrower_name: f.name } : {}),
        ...(f.father_name ? { borrower_father_name: f.father_name } : {}),
      }, fields: [row("PAN", f.pan, "borrower_pan"), row("Name", f.name, "borrower_name"), row("Father", f.father_name, "borrower_father_name"), ...signedRow(signed)] };
    }
    return { patch: { coapp_pan: f.pan ?? "", coapp_name: f.name ?? "", coapp_father_name: f.father_name ?? "", coapp_dob: f.dob ?? "", coapp_pan_path: j.storage_path ?? "", coapp_pan_signed: signed },
      fields: [row("PAN", f.pan, "coapp_pan"), row("Name", f.name, "coapp_name"), row("Father", f.father_name, "coapp_father_name"), ...signedRow(signed)] };
  }
  if (turn.extractRoute === "extract-loan-docs") {
    // The e-bill and the quotation are now separate turns, each calling this
    // route with a single file — so only map the part that was uploaded, never
    // overwriting the other's already-read values with blanks.
    const pf = j.proforma?.fields ?? {}, eb = j.ebill?.fields ?? {};
    const hasP = !!(j.proforma && (j.proforma.fields || j.proforma.storage_path));
    const hasE = !!(j.ebill && (j.ebill.fields || j.ebill.storage_path));
    const patch: Form = {};
    const fields: Fetched[] = [];
    if (hasP) {
      patch.project_size = pf.project_size != null ? String(pf.project_size) : "";
      patch.project_size_unit = pf.project_size_unit ?? "kw";
      patch.total_project_cost = pf.total_project_cost != null ? String(pf.total_project_cost) : "";
      patch.proforma_invoice_path = j.proforma?.storage_path ?? "";
      patch.proforma_uploaded_at = j.proforma?.uploaded_at ?? "";
      // The panel and inverter brand this file names (an editable row each); the
      // brand questions next show them first, to keep or change. A file naming no
      // brand keeps the one on file: a later quotation never clears a brand.
      for (const b of ["panel_brand", "inverter_brand"]) { const v = brandValue(pf[b]); if (v) { patch[b] = v; patch[brandOtherFlag(b)] = ""; } }
      fields.push(row("System size", pf.project_size != null ? `${pf.project_size} ${pf.project_size_unit ?? "kW"}` : "", "project_size"));
      fields.push(row("Project cost", pf.total_project_cost != null ? `₹${Number(pf.total_project_cost).toLocaleString("en-IN")}` : "", "total_project_cost"));
      if (patch.panel_brand) fields.push({ ...row("Panel brand", patch.panel_brand, "panel_brand"), optional: true });
      if (patch.inverter_brand) fields.push({ ...row("Inverter brand", patch.inverter_brand, "inverter_brand"), optional: true });
    }
    if (hasE) {
      patch.monthly_bill_amount = eb.monthly_bill_amount != null ? String(eb.monthly_bill_amount) : "";
      patch.discom_name = eb.discom_name ?? "";
      patch.ca_number = eb.ca_number ?? "";
      patch.ebill_address_line = eb.ebill_address_line ?? "";
      patch.ebill_name = eb.ebill_name ?? "";
      patch.ebill_path = j.ebill?.storage_path ?? "";
      patch.ebill_uploaded_at = j.ebill?.uploaded_at ?? "";
      patch.ebill_name_confirmed = ""; // a new bill: its name is ticked again if it differs
      fields.push(row("Monthly bill", eb.monthly_bill_amount != null ? `₹${eb.monthly_bill_amount}` : "", "monthly_bill_amount"));
      fields.push(row("DISCOM", eb.discom_name, "discom_name"));
      fields.push(row("Bill name", eb.ebill_name, "ebill_name"));
      fields.push(row("CA number", eb.ca_number, "ca_number"));
    }
    return { patch, fields };
  }
  if (turn.extractRoute === "extract-bank-statement") {
    const f = j.fields ?? {};
    return { patch: {
      bank_statement_method: j.method ?? "manual_epdf", bank_statement_path: j.storage_path ?? "", bank_statement_uploaded_at: new Date().toISOString(),
      bank_account_holder: f.account_holder ?? "", bank_name: f.bank_name ?? "", bank_branch: f.branch ?? "", bank_account_no: f.account_no ?? "", bank_ifsc: f.ifsc ?? "", bank_account_type: f.account_type ?? "", bank_mobile: f.mobile ?? "", bank_email: f.email ?? "",
    }, fields: [row("Holder", f.account_holder, "bank_account_holder"), row("Bank", f.bank_name, "bank_name"), row("Branch", f.branch, "bank_branch"), row("A/C no.", f.account_no, "bank_account_no"), row("IFSC", f.ifsc, "bank_ifsc"), row("Type", f.account_type, "bank_account_type")] };
  }
  return { patch: {}, fields: [] };
}
