// Credit Fair · the customer details both loan chats now ask (23/12/2026) — the
// ONE home of their stored values, labels, choice buttons and checks. Pure: safe
// in the browser and on the server. Used by the Partner Portal chat, the team's
// loan chat, the loan-apply / update-fields routes, the loan profile's Credit
// Fair card and lib/creditfair-map (which turns these values into Credit Fair's
// codes).
//
// Stored values (epc_applications, migration 0165):
//   employment_type / coapp_employment_type   EMPLOYMENT_TYPES
//   marital_status / coapp_marital_status     MARITAL_STATUSES
//   install_address_status / home_address_status   ADDRESS_STATUSES
//   mobile_aadhaar_linked / lives_at_install  boolean (the chats keep "true" / "false")
//   panel_brand / inverter_brand              read from the quotation (readBrand / brandIn), confirmed
//                                             or changed in both chats (brandChoices), typed after "Other",
//                                             or left for later ("Add later", Partner Portal): a quotation
//                                             uploaded later fills an empty brand only

import type { Choice } from "@/components/chat/types";
import { EMPLOYMENT_LABEL } from "./loan-labels";
import { numberInput } from "./money";
import { INVERTER_BRANDS, MODULE_BRANDS } from "./quotation-brands";

// ── Work ────────────────────────────────────────────────────────────

export const EMPLOYMENT_TYPES = ["salaried", "self_employed", "professional", "pensioner", "housewife", "unemployed"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** The work types with an income: these ask the employer / business and the monthly income. */
export const EARNING_WORK: readonly EmploymentType[] = ["salaried", "self_employed", "professional", "pensioner"];

export function isEmploymentType(v: unknown): v is EmploymentType {
  return typeof v === "string" && (EMPLOYMENT_TYPES as readonly string[]).includes(v);
}

export function isEarningWork(v: unknown): boolean {
  return typeof v === "string" && (EARNING_WORK as readonly string[]).includes(v);
}

const WORK_BY_LABEL = new Map<string, EmploymentType>(EMPLOYMENT_TYPES.map((t) => [EMPLOYMENT_LABEL[t].toLowerCase(), t]));

/** A stored work type as one of EMPLOYMENT_TYPES, also an older free-text one
 *  ("Self-employed", "Salaried"); null for anything else. */
export function workTypeOf(v: unknown): EmploymentType | null {
  const s = v == null ? "" : String(v).trim().toLowerCase();
  if (!s) return null;
  const key = s.replace(/[\s-]+/g, "_");
  if (isEmploymentType(key)) return key;
  return WORK_BY_LABEL.get(s) ?? null;
}

/** The applicant's work types for which Credit Fair needs the co-applicant's
 *  employer and monthly income whatever the co-applicant's own work (Update
 *  Application: "in case applicant professionType is Pensioner or Unemployed,
 *  then mandatory"). */
export const CF_COAPP_INCOME_FOR: readonly EmploymentType[] = ["pensioner", "unemployed"];

/** Credit Fair needs the co-applicant's employer and monthly income: their own
 *  work has an income, or the applicant's work is one of CF_COAPP_INCOME_FOR. */
export function coappWorkDetailsNeeded(coappType: unknown, applicantType: unknown): boolean {
  const a = workTypeOf(applicantType);
  return isEarningWork(workTypeOf(coappType)) || (!!a && CF_COAPP_INCOME_FOR.includes(a));
}

const choiceOf = (t: EmploymentType): Choice => ({ value: t, label: EMPLOYMENT_LABEL[t] });

/** The applicant's work: the 4 earning types. */
export const APPLICANT_WORK_CHOICES: Choice[] = EARNING_WORK.map(choiceOf);

/** The co-applicant's work, from their "earning" answer: true → the 4 earning
 *  types · false → Homemaker, Not working · not answered → all 6. */
export function workChoices(earning: boolean | null): Choice[] {
  if (earning === true) return APPLICANT_WORK_CHOICES;
  if (earning === false) return EMPLOYMENT_TYPES.filter((t) => !isEarningWork(t)).map(choiceOf);
  return EMPLOYMENT_TYPES.map(choiceOf);
}

const COMPANY_QUESTION: Partial<Record<EmploymentType, (name: string) => string>> = {
  salaried: (n) => `Name of ${n}'s employer?`,
  self_employed: (n) => `Name of ${n}'s business?`,
  professional: (n) => `Name of ${n}'s clinic or firm?`,
  pensioner: (n) => `Who pays ${n}'s pension?`,
};

/** The employer / business question for a work type ("" for a type without one). */
export function companyQuestion(type: string | null | undefined, name: string): string {
  const q = isEmploymentType(type) ? COMPANY_QUESTION[type] : undefined;
  return q ? q(name) : "";
}

// ── Marital status ──────────────────────────────────────────────────

export const MARITAL_STATUSES = ["married", "single"] as const;
export type MaritalStatus = (typeof MARITAL_STATUSES)[number];
export const MARITAL_LABEL: Record<MaritalStatus, string> = { married: "Married", single: "Single" };
export const MARITAL_CHOICES: Choice[] = MARITAL_STATUSES.map((v) => ({ value: v, label: MARITAL_LABEL[v] }));

/** A co-applicant relation that means husband / wife: the Portal's "Spouse"
 *  choice, or the team chat's free text. Both marital statuses are then married. */
export function isSpouse(relation: string | null | undefined): boolean {
  return /^(spouse|wife|husband)$/i.test(String(relation ?? "").trim());
}

// ── House ───────────────────────────────────────────────────────────

export const ADDRESS_STATUSES = ["owned", "parents", "rented"] as const;
export type AddressStatus = (typeof ADDRESS_STATUSES)[number];
export const ADDRESS_STATUS_LABEL: Record<AddressStatus, string> = { owned: "Owned", parents: "Parents' house", rented: "Rented" };
export const ADDRESS_STATUS_CHOICES: Choice[] = ADDRESS_STATUSES.map((v) => ({ value: v, label: ADDRESS_STATUS_LABEL[v] }));

// ── Yes / No ────────────────────────────────────────────────────────

export const YES_NO_CHOICES: Choice[] = [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];

/** A yes/no answer as a boolean: true / "true" / "yes" → true · false / "false" / "no" → false · anything else → null. */
export function toBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (s === "true" || s === "yes") return true;
  if (s === "false" || s === "no") return false;
  return null;
}

// ── Checks ──────────────────────────────────────────────────────────

/** Credit Fair's monthly income has at least 4 digits. */
export const MIN_MONTHLY_INCOME = 1000;

export function monthlyIncomeErr(v: string): string | null {
  const s = numberInput(String(v ?? ""));
  const n = s === "" ? NaN : Number(s);
  if (!Number.isFinite(n)) return "Enter the monthly income.";
  return n >= MIN_MONTHLY_INCOME ? null : "Enter ₹1,000 or more.";
}

export function nameErr(v: string): string | null {
  return String(v ?? "").trim().length < 2 ? "Enter the name." : null;
}

/** Longest panel / inverter brand and bank branch kept. */
export const BRAND_MAX = 120;

// ── Panel / inverter brand ──────────────────────────────────────────
// Read from the quotation (user, 23/12/2026: lib/doc-extractors geminiExtractProforma
// with readBrand, lib/loan-docs parseProforma with brandIn), then asked in both loan
// chats with the brand read shown first as the current answer: the EPC confirms it
// with one tap or picks another. When the quotation names none, the full list. The
// quotation may be made after the loan is filed: the Partner Portal then offers
// "Add later" (BRAND_LATER), and a quotation uploaded later (classic Step 3,
// complete-step-3) fills an empty brand only, never one already set. A quotation
// re-read inside a chat changes a brand it names and keeps one it doesn't name.

/** Each brand column and its full list (the Quotation Builder's, lib/quotation-brands). */
const BRAND_LISTS: Record<string, readonly string[]> = { panel_brand: MODULE_BRANDS, inverter_brand: INVERTER_BRANDS };
/** The brand columns (plain text, BRAND_MAX). */
export const BRAND_FIELDS: ReadonlySet<string> = new Set(Object.keys(BRAND_LISTS));
/** The "Other" brand button: the brand is then typed. */
export const OTHER_BRAND = "Other";
/** The "Add later" brand button: the brand stays empty and the chat moves on. */
export const BRAND_LATER = "Add later";
/** A brand as kept: spaces tidied, at most BRAND_MAX characters. */
export const brandValue = (v: unknown): string => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim().slice(0, BRAND_MAX);
// Each list's names as whole-word patterns (any case; a space or hyphen in a name
// matches a space, a hyphen or nothing: "Su-Kam" ↔ "SUKAM"), built on first use.
const BRAND_RES = new Map<string, [string, RegExp][]>();
function brandRes(field: string): [string, RegExp][] {
  let res = BRAND_RES.get(field);
  if (!res) {
    const pattern = (b: string) => b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[\s-]+/g, "[\\s-]*");
    res = [...new Set(BRAND_LISTS[field] ?? [])].map((b): [string, RegExp] => [b, new RegExp(`(?:^|[^a-z0-9])(${pattern(b)})(?![a-z0-9])`, "gi")]);
    BRAND_RES.set(field, res);
  }
  return res;
}
/** Each brand of a column's list named in `text`, in the list's spelling, with where
 *  it is printed ([at, end)): in order, the longer first where two start together. */
export function brandHits(field: string, text: unknown): { name: string; at: number; end: number }[] {
  const s = text == null ? "" : String(text);
  const hits: { name: string; at: number; end: number }[] = [];
  for (const [name, re] of brandRes(field)) {
    for (const m of s.matchAll(re)) {
      const at = (m.index ?? 0) + m[0].length - m[1].length;
      hits.push({ name, at, end: at + m[1].length });
    }
  }
  return hits.sort((a, b) => a.at - b.at || b.end - a.end);
}
/** The brand of a column's list named in `text`, in the list's spelling: the one
 *  named first, the longer where two start together ("Jakson Solar" over "Jakson").
 *  Null when none. */
export function brandIn(field: string, text: unknown): string | null {
  return brandHits(field, text)[0]?.name ?? null;
}
// A make that names no brand ("Tier 1", "MNRE approved", "equivalent", "N/A").
const NOT_A_BRAND = /^(?:n\/?a|nil|none|any|tbd|equivalent|reputed|approved|tier[\s-]*(?:1|i|one)|mnre|as per)\b/i;
/** A brand as a quotation prints it (read by Gemini): in its list's spelling when it
 *  names one of the list ("WAAREE ENERGIES LTD" → "Waaree"), else as printed. Null
 *  when blank, "Other" or a make that names no brand. */
export function readBrand(field: string, printed: unknown): string | null {
  const s = brandValue(printed);
  if (s.length < 2 || s.toLowerCase() === OTHER_BRAND.toLowerCase() || NOT_A_BRAND.test(s)) return null;
  return brandIn(field, s) ?? s;
}
/** A brand column's pick list: the saved brand first (the one read from the quotation,
 *  or picked or typed before, so it shows as the current answer and is kept with one
 *  tap), then every other brand of the list, then Other. With `opts.later` and no saved
 *  brand, "Add later" comes after Other (the quotation may be made after the loan is
 *  filed); a saved brand is never cleared by it. */
export function brandChoices(field: string, saved?: string | null, opts?: { later?: boolean }): Choice[] {
  const list = BRAND_LISTS[field] ?? [];
  const own = String(saved ?? "").trim();
  const kept = own && own !== OTHER_BRAND && own !== BRAND_LATER ? own : "";
  const names = new Set([...(kept ? [kept] : []), ...list]);
  return [...names, OTHER_BRAND, ...(opts?.later && !kept ? [BRAND_LATER] : [])].map((b) => ({ value: b, label: b }));
}
/** A typed brand: 2 to BRAND_MAX characters, and a name ("Other" / "Add later" aren't one). */
export function brandErr(v: string): string | null {
  const s = String(v ?? "").trim();
  if (s.length < 2 || [OTHER_BRAND, BRAND_LATER].some((w) => s.toLowerCase() === w.toLowerCase())) return "Enter the brand name.";
  return s.length > BRAND_MAX ? "Enter up to 120 characters." : null;
}
/** A chat saved before the brand turns came has no turn id (`turnId`). Saved on a turn
 *  after them (`at`, an index into `ids`, the chat's turn ids in order) without both
 *  brands, it asks them first, as they are always asked, then goes back to that turn:
 *  its id. Else null. */
export function brandsFirst(ids: readonly string[], turnId: unknown, at: number, f: Record<string, string | undefined>): string | null {
  const from = ids.indexOf("panel_brand");
  if (typeof turnId === "string" || from < 0 || !(at > from && at < ids.length)) return null;
  return f.panel_brand?.trim() && f.inverter_brand?.trim() ? null : ids[at];
}
/** Longest employer / business name kept. */
export const NAME_MAX = 200;

// ── Answers that make others not apply ──────────────────────────────

/** The columns an answer makes not apply, to be blanked when it is saved:
 *   mobile_aadhaar_linked true → the Aadhaar-linked mobile
 *   lives_at_install true      → the home's status
 *   a non-earning work type    → that person's employer and monthly income; the
 *                                co-applicant's only once the applicant's work is
 *                                known (from `v`, else `row`) and isn't one of
 *                                CF_COAPP_INCOME_FOR (Credit Fair needs them then)
 *  `row` is the rest of the loan or form; without it (a save of a few columns) the
 *  co-applicant's employer and income are kept unless `v` names the applicant's work. */
export function cfClearCols(v: Record<string, unknown>, row?: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (toBool(v.mobile_aadhaar_linked) === true) out.push("aadhaar_linked_mobile");
  if (toBool(v.lives_at_install) === true) out.push("home_address_status");
  const notEarning = (t: unknown) => isEmploymentType(t) && !isEarningWork(t);
  const workKnown = "employment_type" in v || row !== undefined;
  const applicantWork = "employment_type" in v ? v.employment_type : row?.employment_type;
  if (notEarning(v.coapp_employment_type) && workKnown && !coappWorkDetailsNeeded(v.coapp_employment_type, applicantWork)) {
    out.push("coapp_organization_name", "coapp_monthly_income");
  }
  if (notEarning(v.employment_type)) out.push("organization_name", "monthly_income");
  return out;
}

/** The 12 columns migration 0165 adds to epc_applications. */
export const CF_NEW_COLUMNS: readonly string[] = [
  "mobile_aadhaar_linked", "aadhaar_linked_mobile", "marital_status", "coapp_marital_status", "coapp_employment_type",
  "coapp_organization_name", "install_address_status", "lives_at_install", "home_address_status", "panel_brand",
  "inverter_brand", "bank_branch",
];
