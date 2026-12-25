// Credit Fair · the request body of each call we make (mConnect V2), built from
// the loan row (epc_applications, select "*"). Pure: safe in the browser and on the
// server; no reads, no calls. The calls themselves run in the team's routes
// (app/api/admin/loan-app/[id]/creditfair, one step per request); the field map is
// D:/capital craft/creditfair-api/stage3-5-spec.md section 3.
//
// Credit Fair's rule: every optional key is sent, as null when we have no value.
// Money goes as whole rupees. A builder that can't make a part its call needs lists
// it in `problems` (plain words for the team); the routes send nothing then.
//
// Still to confirm in UAT: ebillDetails vs eBillDetails (Create Customer), applicantType
// vs applicant_type (Save Consent: both sent), relationship vs realtionship (Add
// Reference), and whether the co-applicant goes in Create Customer or only in Update
// Application (both sent).

import type { CfPreviewSection } from "./creditfair-steps";
import {
  CF_PREFERRED_LANGUAGE, cfAadhaar12, cfAccountType, cfAddresses, cfAddressStatuses, cfCoappAddress, cfCoappWork, cfDiscom,
  cfEmploymentStatus, cfFatherName, cfGender, cfInstallAddress, cfIsoDob, cfKw, cfMaritalStatuses, cfMonthlyIncome, cfNoGenderCode,
  cfApplicantCompany, cfPermAddress, cfProfessionType, cfSolarPowerType, cfTypeOfCustomer, cfUpDistrict, cfVendor, type CfAddress, type CfLoan,
  type CfProfessionType,
} from "./creditfair-map";
import { ADDRESS_STATUS_LABEL, toBool, workTypeOf } from "./creditfair-fields";
import { hasCoapp } from "./loan-doc-checklist";
import { EMPLOYMENT_LABEL } from "./loan-labels";
import { maskAadhaar } from "./aadhaar-mask";
import { fmtDate, fmtDateTimeIST } from "./dates";
import { fmtRupees } from "./money";
import { MOBILE_RE } from "./validators";

export type CfBuild<T = Record<string, unknown>> = { body: T; problems: string[] };
export type CfCreateInput = { offerId: number; uniqueCustomerId: string; productName: string | null; centreId: number | null };

const text = (v: unknown): string => (v == null ? "" : String(v).trim());
const orNull = (v: unknown): string | null => text(v) || null;
const num = (v: unknown): number | null => {
  if (v == null || (typeof v === "string" && v.trim() === "")) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const whole = (v: unknown): number | null => {
  const n = num(v);
  return n == null ? null : Math.round(n);
};
const upper = (v: unknown): string | null => text(v).toUpperCase() || null;

/** Our id for the customer at Credit Fair (uniqueCustomerId; their webhooks send it
 *  back as uniqueIdNumber): the loan's display id, else its row id. */
export function cfUniqueCustomerId(l: CfLoan): string {
  return text(l.loan_display_id) || text(l.id);
}

const applicantName = (l: CfLoan) => text(l.aadhaar_name) || text(l.borrower_name);
const coappName = (l: CfLoan) => text(l.coapp_name) || text(l.coapp_aadhaar_name);

/** A grid-connected system (on-grid / hybrid) with a K number: the e-bill details go to Credit Fair. */
export function cfEbillApplies(l: CfLoan): boolean {
  return l.system_type !== "off_grid" && text(l.ca_number) !== "";
}

// The DISCOM code, and the UP district only for UPPCL.
const discomOf = (l: CfLoan) => {
  const code = cfDiscom(l.discom_name, l.install_state);
  return { code, district: code === "UPPCL" ? cfUpDistrict(l.install_district) : null };
};

// Why the addresses can't be made, when cfMissing didn't catch it.
function addressProblems(l: CfLoan): string[] {
  const out: string[] = [];
  if (!cfPermAddress(l)) out.push("The permanent address can't be read.");
  if (!cfInstallAddress(l)) out.push("The installation address can't be read.");
  const st = cfAddressStatuses(l);
  if (!st.permanent || !st.current || !st.installation) out.push("The house details are missing.");
  return out.length ? out : ["The addresses can't be read."];
}

// Credit Fair has no gender code for transgender (their answer, 25/12/2026).
/** What stops the loan going whatever is filled in: a gender Credit Fair has no code for. */
export function cfGenderProblems(l: CfLoan): string[] {
  const out: string[] = [];
  if (cfNoGenderCode(l.aadhaar_gender)) out.push(CF_NO_GENDER_CODE);
  if (hasCoapp(l) && cfNoGenderCode(l.coapp_aadhaar_gender)) out.push(`${CF_NO_GENDER_CODE} (co-applicant)`);
  return out;
}

export const CF_NO_GENDER_CODE = "Credit Fair takes only male or female";

// ── Create Customer ─────────────────────────────────────────────────

/** POST createCustomer. `problems`: anything that can't be made (the route then sends nothing). */
export function cfCreateCustomerBody(l: CfLoan, input: CfCreateInput): CfBuild {
  const problems: string[] = [];
  const linked = toBool(l.mobile_aadhaar_linked);
  const addresses: CfAddress[] | null = cfAddresses(l);
  if (!addresses) problems.push(...addressProblems(l));
  problems.push(...cfGenderProblems(l));
  const marital = cfMaritalStatuses(l);
  const ebill = discomOf(l);
  const body: Record<string, unknown> = {
    name: applicantName(l) || null,
    nameChange: false,
    fatherName: cfFatherName(l, "applicant"),
    communicationMobileNumber: orNull(l.borrower_mobile),
    aadharNumber: cfAadhaar12(l.aadhaar_number),
    isCommunicationMobileNumberAadharLinked: linked,
    aadharLinkedMobileNumber: linked === false ? orNull(l.aadhaar_linked_mobile) : null,
    email: orNull(l.borrower_email),
    gender: cfGender(l.aadhaar_gender),
    maritalStatus: marital.applicant,
    dateofBirth: cfIsoDob(l.borrower_dob, l.aadhaar_dob),
    panNumber: upper(l.borrower_pan),
    applicantReligion: null,
    preferredLanguage: CF_PREFERRED_LANGUAGE,
    centreID: input.centreId,
    uniqueCustomerId: input.uniqueCustomerId,
    inverterToBeInstalled: cfVendor(l.inverter_brand),
    panelToBeInstalled: cfVendor(l.panel_brand),
    monthlyPowerBill: whole(l.monthly_bill_amount),
    kwInstallation: cfKw(l.project_size, l.project_size_unit),
    grossProjectValue: whole(l.total_project_cost),
    subsidyAmount: Math.round((num(l.central_subsidy) ?? 0) + (num(l.state_subsidy) ?? 0)),
    typeOfCustomer: cfTypeOfCustomer(l),
    solarPowerType: cfSolarPowerType(l.system_type),
    typeOfCustomerApplication: "Individual",
    coApplicant: hasCoapp(l)
      ? {
          name: coappName(l) || null,
          phone: orNull(l.coapp_mobile),
          email: orNull(l.coapp_email),
          gender: cfGender(l.coapp_aadhaar_gender),
          maritalStatus: marital.coapp,
          dateofBirth: cfIsoDob(l.coapp_dob, l.coapp_aadhaar_dob),
          panNumber: upper(l.coapp_pan),
        }
      : {},
    addresses: addresses ?? [],
    // Their example sends two empty references; we hold none (Add Reference sends them later).
    references: [{ name: null, phone: null, relation: null }, { name: null, phone: null, relation: null }],
    profession: {
      professionType: cfProfessionType(l.employment_type, l.profession),
      professionDetails: {
        company: cfApplicantCompany(l), companyEmail: null, companyPhone: null,
        monthlyIncome: cfMonthlyIncome(l.monthly_income, l.annual_income),
        designation: null, department: null, companyAddress: null, landmark: null, city: null, state: null, pincode: null,
      },
    },
    // Spelled as in their example (their table says eBillDetails: a UAT point).
    ebillDetails: cfEbillApplies(l) ? { customer_id: text(l.ca_number), service_provider: ebill.code, district: ebill.district } : null,
    loanAmount: whole(l.loan_amount_required),
    offerId: input.offerId,
    productName: input.productName,
  };
  return { body, problems };
}

// ── Update Application (co-applicant) ──────────────────────────────

/** POST updateApplication with the co-applicant (also Stage 5's "Send co-applicant"). The
 *  company name and monthly income go every time (cfCoappWork). */
export function cfCoApplicantBody(l: CfLoan, applicationNo: string): CfBuild {
  const problems: string[] = [];
  if (!hasCoapp(l)) problems.push("This loan has no co-applicant.");
  const addr = cfCoappAddress(l);
  if (!addr) problems.push("The co-applicant's address can't be read.");
  const status = cfAddressStatuses(l).coapp;
  if (!status) problems.push("The house details are missing.");
  if (cfNoGenderCode(l.coapp_aadhaar_gender)) problems.push(`${CF_NO_GENDER_CODE} (co-applicant)`);
  const work = cfCoappWork(l);
  const sameAsCity = !!addr && addr.line2.toLowerCase() === addr.city.toLowerCase();
  return {
    body: {
      application_number: applicationNo,
      coApplicant: {
        name: coappName(l) || null,
        phone: orNull(l.coapp_mobile),
        email: orNull(l.coapp_email),
        gender: cfGender(l.coapp_aadhaar_gender),
        dateofBirth: cfIsoDob(l.coapp_dob, l.coapp_aadhaar_dob),
        relationShip: text(l.coapp_relation).toLowerCase() || null,
        fatherName: cfFatherName(l, "coapp"),
        aadhar: cfAadhaar12(l.coapp_aadhaar_number),
        panNumber: upper(l.coapp_pan),
        addressStatus: status,
        address: addr ? (sameAsCity ? addr.line1 : `${addr.line1}, ${addr.line2}`) : null,
        landmark: null,
        city: addr?.city ?? null,
        state: addr?.state ?? null,
        pincode: addr?.pincode ?? null,
        employmentStatus: cfEmploymentStatus(l.coapp_employment_type),
        designation: null,
        workExperience: null,
        companyName: work.companyName,
        taxResidency: "Domestic",
        monthlyIncome: work.monthlyIncome,
      },
    },
    problems,
  };
}

// ── Bank Details ────────────────────────────────────────────────────

/** POST bankDetails, by the CIF Create Customer gave. */
export function cfBankBody(l: CfLoan, cif: number): CfBuild {
  const problems: string[] = [];
  if (!(Number.isInteger(cif) && cif > 0)) problems.push("Credit Fair's customer number (CIF) is missing.");
  const type = cfAccountType(l.bank_account_type);
  if (!type) problems.push("The account type is missing.");
  return {
    body: {
      cif,
      accountHolder: orNull(l.bank_account_holder),
      bankBranch: orNull(l.bank_branch),
      bankName: orNull(l.bank_name),
      accountNumber: orNull(l.bank_account_no),
      accountType: type?.accountType ?? null,
      bankIfsc: upper(l.bank_ifsc),
      salaryAccount: type?.salaryAccount ?? null,
    },
    problems,
  };
}

// ── Save Electricity Bill ───────────────────────────────────────────

/** POST save-electricity-bill-details; null (the step is skipped) for an off-grid system or no K number. */
export function cfEbillBody(l: CfLoan, applicationNo: string): CfBuild | null {
  if (!cfEbillApplies(l)) return null;
  const { code, district } = discomOf(l);
  const problems: string[] = [];
  if (code === "OTH" && !text(l.discom_name)) problems.push("The DISCOM name is missing.");
  return {
    body: {
      application_number: applicationNo,
      customer_id: text(l.ca_number),
      mobile_number: orNull(l.borrower_mobile),
      monthly_bill_amount: whole(l.monthly_bill_amount),
      service_provider: code,
      district,
      other_service_provider: code === "OTH" ? orNull(l.discom_name) : null,
    },
    problems,
  };
}

// ── Save Consent ────────────────────────────────────────────────────

/** POST save-consent: the IP and status, and the applicant's CIF from Create (their own 400
 *  example asks for it: "Please provide applicant cif"; null when not known). Both spellings of
 *  the applicant type go (their table and example differ; drop one once UAT shows which).
 *  Latitude / longitude are on hold with the user: the keys go only when the row has
 *  consent_lat / consent_lng columns. */
export function cfConsentBody(l: CfLoan, applicationNo: string, cif: number | null = null): CfBuild {
  const problems: string[] = [];
  if (!text(l.consent_at)) problems.push("The customer's consent is not on file.");
  const body: Record<string, unknown> = {
    applicationNo, applicantType: 1, applicant_type: 1, cif: Number.isSafeInteger(cif) && (cif as number) > 0 ? cif : null,
    ip: orNull(l.consent_ip), status: "success",
  };
  if ("consent_lat" in l || "consent_lng" in l) {
    body.latitude = orNull(l.consent_lat);
    body.longitude = orNull(l.consent_lng);
  }
  return { body, problems };
}

// ── Add Reference ───────────────────────────────────────────────────

/** A reference typed by the team. Never stored: the step keeps only how many went. */
export type CfReference = { name: string; phone: string; relation: string };

/** One or two references, each with a name, a mobile and a relation; the two mobiles different. */
export function cfReferencesError(refs: CfReference[]): string | null {
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > 2) return "Add one or two references.";
  for (const r of refs) {
    if (text(r?.name).length < 3) return "Enter each reference's name.";
    if (!MOBILE_RE.test(text(r?.phone))) return "Enter a 10-digit mobile for each reference.";
    if (text(r?.relation).length < 2) return "Enter each reference's relation.";
  }
  if (refs.length === 2 && text(refs[0].phone) === text(refs[1].phone)) return "The two references need different mobiles.";
  return null;
}

/** POST add-reference (their example spells it "relationship"; the table's "realtionship" is a UAT point). */
export function cfReferencesBody(applicationNo: string, refs: CfReference[]): Record<string, unknown> {
  return { applicationNo, references: refs.map((r) => ({ name: text(r.name), phone: text(r.phone), relationship: text(r.relation) })) };
}

// ── Send DA Confirmation ────────────────────────────────────────────

/** The DA's sanctioned amount may be up to this much over the sanctioned amount. */
export const CF_DA_MAX_OVER = 10_000;

/** The DA limit's base: the sanctioned amount the team saved and the admin checked (Pendings),
 *  and never more than Credit Fair's own approved amount when their updates name one (the lower
 *  of the two). Null without a sanctioned amount. The da route and the DA pop-up use the same. */
export function cfDaBase(sanctioned: unknown, cfApproved: number | null | undefined): number | null {
  const s = num(sanctioned);
  if (s == null || s <= 0) return null;
  return cfApproved != null && Number.isFinite(cfApproved) && cfApproved > 0 ? Math.min(s, cfApproved) : s;
}

/** The DA amount (whole rupees, as sent) is more than 0 and at most `base` + CF_DA_MAX_OVER;
 *  `base` = cfDaBase. */
export function cfDaError(amount: number, base: number | null): string | null {
  if (base == null || !Number.isFinite(base) || base <= 0) return "The sanctioned amount isn't saved yet.";
  if (!Number.isFinite(amount) || Math.round(amount) <= 0) return "Enter the sanctioned amount.";
  return Math.round(amount) > base + CF_DA_MAX_OVER ? `Enter up to ${fmtRupees(base + CF_DA_MAX_OVER)}.` : null;
}

// A real day written yyyy-mm-dd.
const isoDay = (s: string) => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

/** The DA form's first problem: the approver's name (3+) and designation (2+), and an approval
 *  date (yyyy-mm-dd) not after `today`. The da route and the DA pop-up check the same. */
export function cfDaFormError(f: { name: string; designation: string; date: string }, today: string): string | null {
  if (text(f.name).length < 3) return "Enter the approver's name.";
  if (text(f.designation).length < 2) return "Enter the approver's designation.";
  const date = text(f.date);
  if (!isoDay(date)) return "Pick the approval date.";
  if (date > today) return "The approval date can't be after today.";
  return null;
}

/** The approval details are saved and checked (Pendings) or need no check: the DA confirmation
 *  may go (for the main admin too). The da route and the Credit Fair box use the same rule. */
export function cfApprovalChecked(loan: CfLoan): boolean {
  return loan.approval_details_filled === true && (loan.approval_review_status == null || loan.approval_review_status === "approved");
}

/** Credit Fair is the lender the team approved this loan with: the loan's approved lender, and
 *  Credit Fair's own lender row approved and not rejected. A DA confirmation goes only then
 *  (another lender's approval never sends Credit Fair a DA). The da route and the box use it. */
export function cfApprovedLender(loan: CfLoan, lender: { approved_at?: string | null; rejected_at?: string | null } | null | undefined): boolean {
  return loan.approved_lender === "creditfair" && !!lender?.approved_at && !lender?.rejected_at;
}

/** Credit Fair's lender row already decided (approved or rejected): no new application goes. */
export function cfLenderDecided(lender: { approved_at?: string | null; rejected_at?: string | null } | null | undefined): string | null {
  if (lender?.rejected_at) return "Credit Fair has already rejected this application.";
  if (lender?.approved_at) return "Credit Fair has already approved this application.";
  return null;
}

export type CfDaInput = { applicationNo: string; amount: number; approverName: string; approverDesignation: string; approvedDate: string };

/** POST send-da-confirmation (once only). approvedDate yyyy-mm-dd. */
export function cfDaBody(input: CfDaInput): Record<string, unknown> {
  return {
    applicationNo: input.applicationNo,
    sanctionLoanAmount: Math.round(input.amount),
    approverName: text(input.approverName),
    approverDesignation: text(input.approverDesignation),
    approvedDate: input.approvedDate,
  };
}

// ── Update Table of Offers ──────────────────────────────────────────

/** POST update-table-of-offers: an all-digit offer id as a number, else as text ("1_a"). */
export function cfOfferBody(applicationNo: string, offerId: string): Record<string, unknown> {
  const id = text(offerId);
  return { applicationLoanNo: applicationNo, offer_id: /^\d{1,15}$/.test(id) ? Number(id) : id };
}

// ── What will be sent (the Send window) ─────────────────────────────

const EMPTY = "—";
const show = (v: unknown): string => text(v) || EMPTY;
const rupeesOr = (v: unknown): string => (num(v) == null ? EMPTY : fmtRupees(num(v)));
// A brand sent as "Other" shows ours beside it.
const brandShown = (sent: unknown, ours: unknown): string => (sent === "Other" && text(ours) ? `Other (${text(ours)})` : show(sent));
const yesNo = (v: unknown): string => (v === true ? "Yes" : v === false ? "No" : EMPTY);
const GENDER_LABEL: Record<string, string> = { M: "Male", F: "Female" };
const MARITAL_SHOWN: Record<string, string> = { M: "Married", S: "Single" };
const WORK_LABEL: Record<CfProfessionType, string> = {
  S: EMPLOYMENT_LABEL.salaried, B: "Business", SB: EMPLOYMENT_LABEL.self_employed, SP: EMPLOYMENT_LABEL.professional,
  P: EMPLOYMENT_LABEL.pensioner, H: EMPLOYMENT_LABEL.housewife, U: EMPLOYMENT_LABEL.unemployed,
};
const HOUSE_LABEL: Record<string, string> = {
  OWNED: ADDRESS_STATUS_LABEL.owned, "PARENTS HOUSE": ADDRESS_STATUS_LABEL.parents, RENTED: ADDRESS_STATUS_LABEL.rented,
};
const SYSTEM_LABEL: Record<number, string> = { 1: "On-grid", 2: "Off-grid", 3: "Hybrid" };
const ACCOUNT_LABEL: Record<string, string> = { SA: "Savings", CA: "Current", CC: "Cash credit", NRE: "NRE", NRO: "NRO" };
const dobShown = (iso: unknown) => (text(iso) ? fmtDate(text(iso)) : EMPTY);

// "line 1, line 2, city, ST PIN · Owned" (line 2 left out when it is the city).
function addressShown(a: { addrLine1?: string; addrLine2?: string; line1?: string; line2?: string; city: string; state: string; pincode: string } | null,
  status: string | null): string {
  if (!a) return EMPTY;
  const line1 = a.addrLine1 ?? a.line1 ?? "", line2 = a.addrLine2 ?? a.line2 ?? "";
  const lines = [line1, line2.toLowerCase() === a.city.toLowerCase() ? "" : line2, a.city].filter(Boolean).join(", ");
  return `${lines}, ${a.state} ${a.pincode}${status ? ` · ${HOUSE_LABEL[status] ?? status}` : ""}`;
}

/** What will be sent, for the Send window: built from the same bodies (placeholders for the number / CIF).
 *  Aadhaar numbers shown masked (xxxxxxxx1234); money fmtRupees; dates DD/MM/YYYY; empty → "—". */
export function cfPreviewSections(l: CfLoan): CfPreviewSection[] {
  const c = cfCreateCustomerBody(l, { offerId: 0, uniqueCustomerId: cfUniqueCustomerId(l), productName: null, centreId: null }).body;
  const prof = c.profession as { professionType: CfProfessionType | null; professionDetails: { company: string | null; monthlyIncome: number | null } };
  const addrs = (c.addresses as CfAddress[]) ?? [];
  const addr = (t: CfAddress["addrType"]) => {
    const a = addrs.find((x) => x.addrType === t) ?? null;
    return addressShown(a, a?.addressStatus ?? null);
  };
  const sections: CfPreviewSection[] = [
    { title: "Applicant", rows: [
      ["Name", show(c.name)],
      ["Mobile", show(c.communicationMobileNumber)],
      ["Mobile linked to Aadhaar", yesNo(c.isCommunicationMobileNumberAadharLinked)],
      ["Aadhaar-linked mobile", show(c.aadharLinkedMobileNumber)],
      ["Email", show(c.email)],
      ["Gender", GENDER_LABEL[text(c.gender)] ?? EMPTY],
      ["Marital status", MARITAL_SHOWN[text(c.maritalStatus)] ?? EMPTY],
      ["Date of birth", dobShown(c.dateofBirth)],
      ["PAN", show(c.panNumber)],
      ["Aadhaar", maskAadhaar(text(c.aadharNumber)) ?? EMPTY],
      ["Father's name", show(c.fatherName)],
    ] },
    { title: "Work", rows: [
      ["Work", prof.professionType ? WORK_LABEL[prof.professionType] : EMPTY],
      ["Employer / business name", show(prof.professionDetails.company)],
      ["Monthly income", rupeesOr(prof.professionDetails.monthlyIncome)],
    ] },
    { title: "Addresses", rows: [["Permanent", addr("PERMA")], ["Current", addr("CURRES")], ["Installation", addr("INSTALLATION")]] },
  ];

  if (hasCoapp(l)) {
    const co = (cfCoApplicantBody(l, "").body.coApplicant ?? {}) as Record<string, unknown>;
    const coWork = workTypeOf(l.coapp_employment_type);
    const coAddr = cfCoappAddress(l);
    sections.push({ title: "Co-applicant", rows: [
      ["Name", show(co.name)],
      ["Mobile", show(co.phone)],
      ["Email", show(co.email)],
      ["Gender", GENDER_LABEL[text(co.gender)] ?? EMPTY],
      ["Marital status", MARITAL_SHOWN[text(cfMaritalStatuses(l).coapp)] ?? EMPTY],
      ["Date of birth", dobShown(co.dateofBirth)],
      ["PAN", show(co.panNumber)],
      ["Relation", show(l.coapp_relation)],
      ["Address", addressShown(coAddr, text(co.addressStatus) || null)],
      ["Work", coWork ? EMPLOYMENT_LABEL[coWork] : EMPTY],
      ["Employer / business name", show(co.companyName)],
      ["Monthly income", rupeesOr(co.monthlyIncome)],
    ] });
  }

  const kw = num(c.kwInstallation);
  sections.push(
    { title: "Solar system", rows: [
      ["System size", kw == null ? EMPTY : `${kw} kW`],
      ["Panel brand", brandShown(c.panelToBeInstalled, l.panel_brand)],
      ["Inverter brand", brandShown(c.inverterToBeInstalled, l.inverter_brand)],
      ["Project cost", rupeesOr(c.grossProjectValue)],
      ["Subsidy", rupeesOr(c.subsidyAmount)],
      ["Monthly electricity bill", rupeesOr(c.monthlyPowerBill)],
      ["Customer type", c.typeOfCustomer === 1 ? "Residential" : EMPTY],
      ["System type", SYSTEM_LABEL[Number(c.solarPowerType)] ?? EMPTY],
    ] },
    { title: "Loan", rows: [["Loan amount", rupeesOr(c.loanAmount)]] },
  );

  const b = cfBankBody(l, 0).body;
  const accountType = text(b.accountType);
  sections.push({ title: "Bank", rows: [
    ["Account holder", show(b.accountHolder)],
    ["Bank", show(b.bankName)],
    ["Branch", show(b.bankBranch)],
    ["Account number", show(b.accountNumber)],
    ["IFSC", show(b.bankIfsc)],
    ["Account type", accountType ? (b.salaryAccount === true ? "Salary" : ACCOUNT_LABEL[accountType] ?? accountType) : EMPTY],
  ] });

  if (l.system_type !== "off_grid") {
    const e = cfEbillBody(l, "")?.body;
    const code = text(e?.service_provider);
    sections.push({ title: "Electricity bill", rows: [
      ["K number", show(e?.customer_id)],
      ["DISCOM", !code ? EMPTY : code === "OTH" ? `${show(e?.other_service_provider)} (OTH)` : code],
      ["District", show(e?.district)],
    ] });
  }

  const consent = cfConsentBody(l, "").body;
  sections.push({ title: "Consent", rows: [
    ["Given on", text(l.consent_at) ? fmtDateTimeIST(text(l.consent_at)) : EMPTY],
    ["IP", show(consent.ip)],
  ] });
  return sections;
}
