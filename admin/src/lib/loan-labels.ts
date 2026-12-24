// Loan labels shared by the admin pages, the partner pages and the server routes.

/** Solar system type → short label ("On-Grid"). */
export const SYSTEM_LABEL: Record<string, string> = { on_grid: "On-Grid", off_grid: "Off-Grid", hybrid: "Hybrid" };

/** Plant use → label. */
export const PLANT_USE_LABEL: Record<string, string> = { residential: "Residential", commercial: "Commercial" };

/** The bank document a loan asks for: any of the three is read for the bank
 *  details (pointer 5, 23/12/2026). */
export const BANK_DOC_LABEL = "Bank statement / cheque / passbook photo";

/** Employment type → label (the 6 values of lib/creditfair-fields EMPLOYMENT_TYPES). */
export const EMPLOYMENT_LABEL: Record<string, string> = {
  salaried: "Salaried",
  self_employed: "Self-employed",
  professional: "Professional (Doctor / CA / Lawyer)",
  pensioner: "Pensioner",
  housewife: "Homemaker",
  unemployed: "Not working",
};

/** The policies a customer's consent records — the SAME full list on every entry
 *  path (classic Step 1, the team's chat, the Partner Portal), since the consent
 *  question covers credit-information access and the application itself (15/12/2026;
 *  the team's chat recorded only the first 3). */
export const CONSENT_POLICIES = [
  "terms_conditions", "privacy_policy", "cookie_policy", "credit_information", "loan_application",
] as const;

/** The customer-facing application id: the stored loan_display_id
 *  (LA-<last5 mobile>-<seq>, set by the 0030 trigger once Step 1 saves the
 *  mobile), else a reference made from the row's uuid (rows created before it). */
export function loanDisplayId(id: string, stored?: string | null): string {
  return stored || "LA-" + String(id).replace(/-/g, "").slice(0, 8).toUpperCase();
}
