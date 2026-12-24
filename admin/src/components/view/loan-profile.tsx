"use client";

// The loan profile's customer details in their 7 sections (23/12/2026), for both
// loan profiles: the team's (admin Loan View, Submitted tab) and the EPC's
// (/dashboard/[id], Projects → Open loan). One home for the sections, rows,
// labels and optional flags, so the two show the same. Works from the loan row
// the page already holds (no read).

import type { ReactNode } from "react";
import { I, type FieldRow } from "@/components/view/ViewKit";
import { ADDRESS_STATUS_LABEL, MARITAL_LABEL, coappWorkDetailsNeeded, isEarningWork, toBool, workTypeOf } from "@/lib/creditfair-fields";
import { maskAcct } from "@/lib/epc-labels";
import { CATEGORY_LABEL } from "@/lib/loan-form";
import { EMPLOYMENT_LABEL } from "@/lib/loan-labels";
import { fmtRupees, pctOf } from "@/lib/money";

/** One section: its rows in one column, or two side by side (the co-applicant). */
export type ProfileCard = { key: string; title: string; icon: ReactNode; cols: { title: string; rows: FieldRow[] }[] };

// "Solar system" — a sun (the profile's own, not in ViewKit).
const SUN = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
  </svg>
);

const yesNo = (v: unknown) => { const b = toBool(v); return b == null ? null : b ? "Yes" : "No"; };
/** A stored choice as its label; an unknown one as stored. */
const named = (labels: Record<string, string>, v: unknown) => (v ? labels[String(v)] ?? String(v) : null);
/** A work type as its label, an older free-text one ("Self-employed") too. */
const work = (v: unknown) => { const t = workTypeOf(v); return t ? EMPLOYMENT_LABEL[t] : v ? String(v) : null; };
const phone = (v: unknown) => (v ? `+91 ${v}` : null);

export function loanProfileCards(loan: Record<string, any>, { hasCoapp, kw }: { hasCoapp: boolean; kw: string | null }): ProfileCard[] {
  const one = (key: string, title: string, icon: ReactNode, rows: FieldRow[]): ProfileCard => ({ key, title, icon, cols: [{ title, rows }] });
  const workType = workTypeOf(loan.employment_type);
  const coappWork = coappWorkDetailsNeeded(loan.coapp_employment_type, loan.employment_type);
  const linked = toBool(loan.mobile_aadhaar_linked);
  const livesHere = toBool(loan.lives_at_install);
  const gps = loan.rooftop_photo_gps as { lat?: number; lng?: number } | null;
  const cost = loan.total_project_cost, need = loan.loan_amount_required, share = pctOf(need, cost);

  return [
    one("applicant", "Applicant", I.user, [
      { k: "Name", v: loan.aadhaar_name || loan.borrower_name },
      { k: "Lead owner", v: loan.lead_owner_name, optional: true },
      { k: "Father's name", v: loan.borrower_father_name },
      { k: "Gender", v: loan.aadhaar_gender },
      { k: "Date of birth", v: loan.aadhaar_dob },
      { k: "Marital status", v: named(MARITAL_LABEL, loan.marital_status), optional: true },
      { k: "PAN", v: loan.borrower_pan, copy: loan.borrower_pan },
      { k: "Aadhaar", v: loan.aadhaar_number_masked },
      { k: "Email", v: loan.borrower_email, valueClass: "text-cc-blue", copy: loan.borrower_email },
      { k: "Phone no", v: phone(loan.borrower_mobile), copy: loan.borrower_mobile },
      { k: "Aadhaar-linked mobile", v: linked == null ? null : linked ? "Yes" : ["No", loan.aadhaar_linked_mobile].filter(Boolean).join(" · "), optional: true },
      { k: "Aadhaar address", v: loan.aadhaar_address, wrap: true },
    ]),
    // The employer / business and monthly income are asked for every work type with
    // an income (both chats); an older file's annual income stands for the monthly.
    // The profession is the team chat's own, never needed.
    one("work", "Applicant work & income", I.briefcase, [
      { k: "Work type", v: work(loan.employment_type) },
      { k: "Company / business", v: loan.organization_name, optional: !isEarningWork(workType) },
      ...(workType === "self_employed" || loan.profession ? [{
        k: "Profession",
        v: loan.profession === "Other" && loan.profession_other ? loan.profession_other : loan.profession,
        optional: true,
      }] : []),
      { k: "Monthly income", v: fmtRupees(loan.monthly_income), optional: !isEarningWork(workType) || loan.annual_income != null },
      // Asked monthly since 23/12/2026; older files keep their annual income.
      ...(loan.annual_income != null ? [{ k: "Annual income", v: fmtRupees(loan.annual_income) }] : []),
    ]),
    ...(hasCoapp ? [{
      key: "coapp", title: "Co-applicant", icon: I.users, cols: [
        { title: "Personal details", rows: [
          { k: "Name", v: loan.coapp_name },
          { k: "Father's name", v: loan.coapp_father_name },
          { k: "DOB", v: loan.coapp_dob },
          { k: "Relation", v: loan.coapp_relation },
          { k: "Marital status", v: named(MARITAL_LABEL, loan.coapp_marital_status), optional: true },
          { k: "PAN", v: loan.coapp_pan, copy: loan.coapp_pan },
          { k: "Mobile", v: phone(loan.coapp_mobile), copy: loan.coapp_mobile },
          { k: "Email", v: loan.coapp_email, copy: loan.coapp_email, optional: true },
          { k: "Aadhaar name", v: loan.coapp_aadhaar_name },
          { k: "Aadhaar", v: loan.coapp_aadhaar_number_masked },
          { k: "Aadhaar address", v: loan.coapp_aadhaar_address, wrap: true },
        ] },
        // "Earning" is the Partner Portal chat's own answer (not a gap); the employer /
        // business and monthly income are gaps when Credit Fair needs them.
        { title: "Work & income", rows: [
          { k: "Earning", v: yesNo(loan.coapp_earning), optional: true },
          { k: "Work type", v: work(loan.coapp_employment_type), optional: true },
          { k: "Company / business", v: loan.coapp_organization_name, optional: !coappWork },
          { k: "Monthly income", v: fmtRupees(loan.coapp_monthly_income), optional: !coappWork },
        ] },
      ],
    }] : []),
    one("site", "Home & installation site", I.building, [
      { k: "Name on E-Bill", v: loan.ebill_name },
      { k: "Address", v: loan.ebill_address_line, wrap: true },
      { k: "Pincode", v: loan.install_pincode },
      { k: "City", v: loan.install_city },
      { k: "District", v: loan.install_district },
      { k: "State", v: loan.install_state },
      { k: "Property", v: named(ADDRESS_STATUS_LABEL, loan.install_address_status), optional: true },
      { k: "Customer lives here", v: yesNo(loan.lives_at_install), optional: true },
      ...(livesHere === false ? [{ k: "Home", v: named(ADDRESS_STATUS_LABEL, loan.home_address_status), optional: true }] : []),
      ...(gps ? [{ k: "Rooftop GPS", v: `${gps.lat?.toFixed?.(5) ?? "?"}, ${gps.lng?.toFixed?.(5) ?? "?"}`, optional: true }] : []),
    ]),
    one("solar", "Solar system", SUN, [
      { k: "Project size", v: kw },
      { k: "Panel brand", v: loan.panel_brand, optional: true },
      { k: "Inverter brand", v: loan.inverter_brand, optional: true },
      { k: "Category", v: named(CATEGORY_LABEL, loan.connection_category) },
      { k: "Monthly bill", v: fmtRupees(loan.monthly_bill_amount) },
      { k: "DISCOM", v: loan.discom_name },
      { k: "K Number", v: loan.ca_number, copy: loan.ca_number },
    ]),
    one("loan", "Loan requirement", I.money, [
      { k: "Project cost", v: fmtRupees(cost) },
      // With its share of the project cost: "₹1,60,000 (80% of project cost)".
      { k: "Loan amount required", v: need != null ? fmtRupees(need) + (share ? ` (${share} of project cost)` : "") : null },
      { k: "Down payment", v: cost && need ? fmtRupees(Math.max(0, Number(cost) - Number(need))) : null, optional: true },
    ]),
    one("bank", "Bank details", I.bank, [
      { k: "Bank name", v: loan.bank_name },
      { k: "Branch", v: loan.bank_branch, optional: true },
      { k: "Account holder", v: loan.bank_account_holder },
      { k: "Account no", v: maskAcct(loan.bank_account_no), copy: loan.bank_account_no },
      { k: "IFSC code", v: loan.bank_ifsc, copy: loan.bank_ifsc },
      { k: "Type", v: loan.bank_account_type },
    ]),
  ];
}
