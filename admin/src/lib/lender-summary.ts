// Shared builder for the lender "summary.xlsx" rows — used by both the
// Download-ZIP route and the Send-to-Lender email. The attached summary sheet
// is the SAME general layout for every lender (Credit Fair, Solfin, Aerem).
//
// Credit Fair's only difference is the EMAIL BODY: its message embeds an
// applicant-detail table (see creditFairEmailRows) instead of the standard
// document-forwarding text used for Solfin / Aerem.

import { rupees } from "@/lib/money";
import { fmtDateTimeIST, fmtDob } from "@/lib/dates";
import { SYSTEM_LABEL } from "@/lib/loan-labels";
import { kWOf } from "@/lib/emi";
import { hasCoapp } from "@/lib/loan-doc-checklist";

function kwOf(loan: Record<string, any>): string {
  const v = kWOf(loan.project_size, loan.project_size_unit);
  return v == null ? "—" : `${v} kW`;
}
function plantUseLabel(loan: Record<string, any>): string {
  return loan.plant_use_type === "commercial" ? "Commercial" : loan.plant_use_type === "residential" ? "Residential" : "—";
}
function installAddress(loan: Record<string, any>): string {
  const a = [loan.install_address, loan.install_city, loan.install_state, loan.install_pincode].filter(Boolean).join(", ");
  const b = [loan.ebill_address_line, loan.install_city, loan.install_state, loan.install_pincode].filter(Boolean).join(", ");
  return a || b || "—";
}

// Rows = [label, value][]. Blank ["", ""] entries render as spacer rows.
export function summaryRows(
  loan: Record<string, any>,
  ctx: { displayId: string; epcName: string; epcDisplayId?: string | null },
  lenderLabel: string,
): Array<[string, string]> {
  // Verified KYC (Aadhaar) name first — matches the list + profile header so the
  // lender gets the same applicant name shown in the portal (borrower_name can be
  // a stale lead name from a converted lead).
  const name = loan.aadhaar_name || loan.borrower_name || "—";

  // ALL lenders (Credit Fair included) use the same general summary sheet.
  // Credit Fair's distinct presentation now lives in the EMAIL BODY only —
  // see creditFairEmailRows() below — not in this attached sheet.
  const rows: Array<[string, string]> = [
    ["Application ID", ctx.displayId],
    ["Submitted to", lenderLabel],
    ["Status", String(loan.status ?? "—")],
    ["Submitted", fmtDateTimeIST(loan.submitted_at)], // India time (the server clock is UTC)
    ["EPC Partner", `${ctx.epcName}${ctx.epcDisplayId ? ` (${ctx.epcDisplayId})` : ""}`],
    ["", ""],
    ["Applicant", name],
    ["Mobile", loan.borrower_mobile ? `+91 ${loan.borrower_mobile}` : "—"],
    ["Email", loan.borrower_email ?? "—"],
    ["PAN", loan.borrower_pan ?? "—"],
    ["Aadhaar", loan.aadhaar_number ?? loan.aadhaar_number_masked ?? "—"],
    ["DOB", fmtDob(loan.aadhaar_dob)], // DD/MM/YYYY however it was stored (15/12/2026)
    ["Gender", loan.aadhaar_gender ?? "—"],
    ["Address (Aadhaar)", loan.aadhaar_address ?? "—"],
    ["", ""],
    ["Install address", installAddress(loan)],
    ["System type", loan.system_type ?? "—"],
    ["Project size", loan.project_size ? `${loan.project_size} ${(loan.project_size_unit ?? "kw").toUpperCase()}` : "—"],
    ["Gross project cost", rupees(loan.total_project_cost)],
    ["Net loan amount required", rupees(loan.loan_amount_required)],
    ["Monthly bill", rupees(loan.monthly_bill_amount)],
    ["DISCOM", loan.discom_name ?? "—"],
    ["CA number", loan.ca_number ?? "—"],
    ["", ""],
    ["Employment", loan.employment_type ?? "—"],
    ["Profession", loan.profession === "Other" && loan.profession_other ? `Other — ${loan.profession_other}` : (loan.profession ?? "—")],
    ["Organization", loan.organization_name ?? "—"],
    ["Annual income", rupees(loan.annual_income)],
    ["Bank", loan.bank_name ?? "—"],
    ["Account holder", loan.bank_account_holder ?? "—"],
    ["Account no.", loan.bank_account_no ?? "—"],
    ["IFSC", loan.bank_ifsc ?? "—"],
    ["", ""],
    ["Tenure", loan.selected_tenure_years ? `${loan.selected_tenure_years} years` : "—"],
  ];
  if (hasCoapp(loan)) { // the shared co-applicant rule (15/12/2026)
    rows.push(["", ""]);
    rows.push(["Co-applicant", loan.coapp_name ?? "—"]);
    rows.push(["Co-app relation", loan.coapp_relation ?? "—"]);
    rows.push(["Co-app PAN", loan.coapp_pan ?? "—"]);
    rows.push(["Co-app Aadhaar", loan.coapp_aadhaar_number ?? loan.coapp_aadhaar_number_masked ?? "—"]);
    rows.push(["Co-app mobile", loan.coapp_mobile ? `+91 ${loan.coapp_mobile}` : "—"]);
  }
  return rows;
}

// EPC detail table — the editable applicant/partner table for the EPC
// "send to lender" email (mirrors creditFairEmailRows for loans).
const EPC_BUSINESS_TYPE: Record<string, string> = {
  proprietorship: "Proprietorship", pvt_ltd: "Private Limited", partnership: "Partnership", llp: "LLP",
};

export function epcSummaryRows(epc: Record<string, any>): Array<[string, string]> {
  const name = epc.trade_name || epc.legal_name || epc.contact_name || "—";
  return [
    ["EPC name", name],
    ["Legal name", epc.legal_name ?? "—"],
    ["Contact person", epc.contact_name ?? "—"],
    ["Designation", epc.contact_designation ?? "—"],
    ["Mobile number", epc.contact_mobile ? `+91 ${epc.contact_mobile}` : "—"],
    ["Email", epc.contact_email ?? "—"],
    ["GSTIN", epc.gstin_number ?? "—"],
    ["GST User Name", epc.gst_username ?? "—"],
    ["Business constitution", epc.business_type ? (EPC_BUSINESS_TYPE[epc.business_type] ?? epc.business_type) : "—"],
    // Address = the GST-registered address (the only address stored on the EPC).
    ["Address", epc.gst_address ?? "—"],
  ];
}

// Credit Fair email body — the applicant-detail table Credit Fair asked for.
// Used ONLY to compose the Credit Fair email (send-to-lender); the attached
// summary.xlsx stays the general layout above for every lender.
//   Notes: Gross project cost is the FULL system cost (total_project_cost) — NOT the
//   loan amount; the borrower's down payment is the difference. Merchant ID is
//   blank for Credit Fair; Address statuses default to "Owned".
export function creditFairEmailRows(loan: Record<string, any>, epcName?: string | null): Array<[string, string]> {
  // Verified KYC (Aadhaar) name first — see summaryRows note.
  const name = loan.aadhaar_name || loan.borrower_name || "—";
  // A removed co-applicant is never sent (15/12/2026): the rows stay, shown "—".
  const coapp = hasCoapp(loan);
  return [
    ["Name", name],
    ["DOB", fmtDob(loan.aadhaar_dob)],
    ["Mobile number", loan.borrower_mobile ? `+91 ${loan.borrower_mobile}` : "—"],
    ["Email", loan.borrower_email ?? "—"],
    ["PAN", loan.borrower_pan ?? "—"],
    ["Co-applicant name", (coapp && loan.coapp_name) || "—"],
    ["Co-applicant mobile", coapp && loan.coapp_mobile ? `+91 ${loan.coapp_mobile}` : "—"],
    ["Co-applicant email", (coapp && loan.coapp_email) || "—"],
    ["EPC name", epcName || "—"],
    ["Gross project cost", rupees(loan.total_project_cost)],
    ["Net loan amount required", rupees(loan.loan_amount_required)],
    ["Product", loan.system_type ? (SYSTEM_LABEL[loan.system_type] ?? loan.system_type) : "—"],
    ["Tenure", loan.selected_tenure_years ? `${loan.selected_tenure_years} years` : "—"],
    ["Profession", loan.profession === "Other" && loan.profession_other ? `Other — ${loan.profession_other}` : (loan.profession ?? "—")],
    ["Company Name", loan.organization_name ?? "—"],
    ["Solar installation address with City & Pincode & State", installAddress(loan)],
    ["Permanent Address", loan.borrower_address ?? loan.aadhaar_address ?? "—"],
    ["Installation Address Status", "Owned"],
    ["Permanent Address Status", "Owned"],
    ["Solar finance for", plantUseLabel(loan)],
    ["KW installation", kwOf(loan)],
    ["Monthly electricity bill", rupees(loan.monthly_bill_amount)],
    ["Merchant ID", ""], // blank for Credit Fair
  ];
}
