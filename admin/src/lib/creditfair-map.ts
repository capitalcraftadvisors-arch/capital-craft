// Credit Fair · our loan data → Credit Fair's codes (mConnect V2), and the
// "Credit Fair details" check on the loan profile. Pure: safe in the browser
// and on the server; no reads. The field-by-field map is
// D:/capital craft/creditfair-api/mapping-to-our-system.md (15/12/2026).
//
//   cfState / cfGender / cfMarital(Statuses) / cfProfessionType / cfEmploymentStatus /
//   cfAddressStatus(es) / cfAccountType / cfVendor / cfMonthlyIncome / cfKw /
//   cfDiscom / cfUpDistrict / cfFatherName / cfAadhaar12 / cfIsoDob /
//   cfTypeOfCustomer / cfSolarPowerType   one value each, null when we have nothing usable
//   cfSplitAddress / cfPermAddress / cfInstallAddress / cfCoappAddress / cfAddresses
//                                  an address text → line 1, line 2, city, state, PIN
//   CF_CHECK_FIELDS / cfMissing / cfReady   what a loan still needs before it is sent
//
// Credit Fair's answers (25/12/2026): a brand outside their vendor list goes as
// "Other"; kW may have decimals; no gender code for transgender (such a person
// can't be sent); a homemaker or not working applicant's company goes as
// "Homemaker" (q14); the co-applicant's company name and monthly income go every
// time (q13), a homemaker / not working co-applicant's as "Homemaker" and 0.
// Self-employed goes as SB (Self Employed - Business), a professional as SP; B
// (Business) is never sent, as our work choices have no such type.

import type { Choice } from "@/components/chat/types";
import { STATE_CODES } from "./india-states";
import { kWOf } from "./emi";
import { toIsoDate } from "./dates";
import { hasCoapp } from "./loan-doc-checklist";
import { EMPLOYMENT_LABEL } from "./loan-labels";
import { personNameOnly, relationOf } from "./name-match";
import { ACCOUNT_RE, EMAIL_RE, IFSC_RE, MOBILE_RE, PAN_RE, PINCODE_RE } from "./validators";
import {
  ADDRESS_STATUS_CHOICES, APPLICANT_WORK_CHOICES, MARITAL_CHOICES, MIN_MONTHLY_INCOME,
  YES_NO_CHOICES, coappWorkDetailsNeeded, isEarningWork, isSpouse, toBool, workChoices, workTypeOf, type EmploymentType,
} from "./creditfair-fields";

export type CfLoan = Record<string, any>;

/** Every customer is sent in English. */
export const CF_PREFERRED_LANGUAGE = "EN";

const text = (v: unknown): string => (v == null ? "" : String(v).trim());
const num = (v: unknown): number | null => {
  if (v == null || (typeof v === "string" && v.trim() === "")) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// ── State (Annexure A) ──────────────────────────────────────────────

// Credit Fair's codes where ours differ (lib/india-states): Odisha OR, Telangana
// TS, Uttarakhand UL; Ladakh has no code. The merged Dadra & Nagar Haveli and
// Daman & Diu keeps DD (Credit Fair's Daman & Diu).
const CF_STATE_FIX: Record<string, string | null> = { OD: "OR", TG: "TS", UK: "UL", LA: null };
const stateKey = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z]+/g, " ").trim();
const CF_STATE_BY_NAME = new Map<string, string | null>([
  ...Object.entries(STATE_CODES).map(([name, code]): [string, string | null] =>
    [stateKey(name), code in CF_STATE_FIX ? CF_STATE_FIX[code] : code]),
  // Other spellings: Credit Fair's own list, India Post and older names.
  ["orissa", "OR"], ["uttaranchal", "UL"], ["pondicherry", "PY"], ["nct of delhi", "DL"], ["new delhi", "DL"],
  ["dadra and nagar haveli", "DN"], ["daman and diu", "DD"],
]);
const CF_STATE_CODES = new Set([...CF_STATE_BY_NAME.values()].filter((c): c is string => !!c));

/** A state name (any case) or code → Credit Fair's 2-letter code; null when unknown. */
export function cfState(state: string | null | undefined): string | null {
  const s = text(state);
  if (!s) return null;
  const up = s.toUpperCase();
  if (/^[A-Z]{2}$/.test(up)) return up in CF_STATE_FIX ? CF_STATE_FIX[up] : CF_STATE_CODES.has(up) ? up : null;
  const code = CF_STATE_BY_NAME.get(stateKey(s));
  return code === undefined ? null : code;
}

// ── Person ──────────────────────────────────────────────────────────

export function cfGender(g: unknown): "M" | "F" | null {
  const s = text(g).toLowerCase();
  if (s === "m" || s === "male") return "M";
  if (s === "f" || s === "female") return "F";
  return null;
}

/** A gender Credit Fair has no code for (Aadhaar "Transgender"): such a person can't be sent. */
export function cfNoGenderCode(g: unknown): boolean {
  const s = text(g).toLowerCase();
  return s === "t" || s === "transgender" || s === "third gender";
}

export function cfMarital(v: unknown): "M" | "S" | null {
  const s = text(v).toLowerCase();
  if (s === "married" || s === "m") return "M";
  if (s === "single" || s === "s") return "S";
  return null;
}

/** Both people's maritalStatus: a co-applicant who is the spouse makes both married
 *  (the chats don't ask it then), else each one's own answer. */
export function cfMaritalStatuses(loan: CfLoan): { applicant: "M" | "S" | null; coapp: "M" | "S" | null } {
  if (hasCoapp(loan) && isSpouse(loan.coapp_relation)) return { applicant: "M", coapp: "M" };
  return { applicant: cfMarital(loan.marital_status), coapp: cfMarital(loan.coapp_marital_status) };
}

/** fatherName: the father's name on file (borrower_father_name / coapp_father_name,
 *  read from the PAN), else the name of an Aadhaar care-of that is S/O or D/O. Never a
 *  W/O or C/O name (that is not the father). */
export function cfFatherName(l: CfLoan, who: "applicant" | "coapp"): string | null {
  const own = text(who === "applicant" ? l.borrower_father_name : l.coapp_father_name);
  if (own) return own;
  const careOf = text(who === "applicant" ? l.aadhaar_care_of : l.coapp_aadhaar_care_of);
  const rel = relationOf(careOf);
  return rel === "s" || rel === "d" ? personNameOnly(careOf) || null : null;
}

/** A full 12-digit Aadhaar number (spaces / dashes dropped); null for a masked or short one. */
export function cfAadhaar12(v: unknown): string | null {
  const s = text(v).replace(/[\s-]/g, "");
  return /^\d{12}$/.test(s) ? s : null;
}

/** dateofBirth (yyyy-mm-dd): the first of the values that reads as a full date. */
export function cfIsoDob(...vals: unknown[]): string | null {
  for (const v of vals) {
    const iso = toIsoDate(text(v));
    if (iso) return iso;
  }
  return null;
}

// ── Solar system ────────────────────────────────────────────────────

/** typeOfCustomer: 1 (Residential) for a residential plant, else null (sent as null). */
export function cfTypeOfCustomer(l: CfLoan): 1 | null {
  return text(l.plant_use_type).toLowerCase() === "residential" ? 1 : null;
}

/** solarPowerType: 1 On-Grid, 2 Off-Grid, 3 Hybrid. */
export function cfSolarPowerType(systemType: unknown): 1 | 2 | 3 | null {
  const s = text(systemType).toLowerCase().replace(/[\s-]+/g, "_");
  return s === "on_grid" ? 1 : s === "off_grid" ? 2 : s === "hybrid" ? 3 : null;
}

// ── Work ────────────────────────────────────────────────────────────

export type CfProfessionType = "U" | "S" | "B" | "SB" | "SP" | "P" | "H";

// A stored work type, also an older free-text one (lib/creditfair-fields workTypeOf).
const workOf = workTypeOf;

// The self-employed profession that is a professional (lib/loan-form
// SELF_EMPLOYED_PROFESSIONS): the same text as the "professional" work label.
const isProfessional = (profession: unknown) => text(profession).toLowerCase() === EMPLOYMENT_LABEL.professional.toLowerCase();

const PROFESSION_TYPE: Record<EmploymentType, CfProfessionType> = {
  salaried: "S", self_employed: "SB", professional: "SP", pensioner: "P", housewife: "H", unemployed: "U",
};

/** The applicant's profession.professionType. */
export function cfProfessionType(employmentType: unknown, profession?: unknown): CfProfessionType | null {
  const w = workOf(employmentType);
  if (!w) return null;
  return w === "self_employed" && isProfessional(profession) ? "SP" : PROFESSION_TYPE[w];
}

const EMPLOYMENT_STATUS: Record<CfProfessionType, string> = {
  S: "SALARIED", B: "BUSINESS", SB: "Self Employed - Business", SP: "Self Employed - Professional",
  P: "PENSIONER", H: "HOUSEWIFE", U: "UNEMPLOYED",
};

/** The co-applicant's employmentStatus (Update Application). */
export function cfEmploymentStatus(employmentType: unknown, profession?: unknown): string | null {
  const t = cfProfessionType(employmentType, profession);
  return t ? EMPLOYMENT_STATUS[t] : null;
}

// ── Addresses ───────────────────────────────────────────────────────

export function cfAddressStatus(v: unknown): "OWNED" | "PARENTS HOUSE" | "RENTED" | null {
  const s = text(v).toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (s === "owned" || s === "own") return "OWNED";
  if (s === "parents" || s === "parents house" || s === "parent owned") return "PARENTS HOUSE";
  if (s === "rented" || s === "rent") return "RENTED";
  return null;
}

/** The addressStatus of each address: INSTALLATION = the installation property;
 *  CURRES and PERMA = the same when the applicant lives there, else their home;
 *  the co-applicant's = RENTED when PERMA is rented, else OWNED (null while PERMA
 *  is unknown). */
export function cfAddressStatuses(loan: CfLoan): { installation: string | null; current: string | null; permanent: string | null; coapp: string | null } {
  const installation = cfAddressStatus(loan.install_address_status);
  const lives = toBool(loan.lives_at_install);
  const home = lives === true ? installation : lives === false ? cfAddressStatus(loan.home_address_status) : null;
  return { installation, current: home, permanent: home, coapp: home == null ? null : home === "RENTED" ? "RENTED" : "OWNED" };
}

// An address as Credit Fair takes it: two lines, city, state code, PIN.
export type CfAddressParts = { line1: string; line2: string; city: string; state: string; pincode: string };

// A labelled part of an Aadhaar address ("VTC: Sanganer", "District: Jaipur", "PIN Code: 302029").
const ADDR_LABEL_RE = /^(vtc|p\.?\s*o\.?|post\s*office|sub[\s-]*district|district|dist\.?|state|pin\s*code|pincode|pin)\s*[:-]\s*/i;
type AddrItem = { kind: "street" | "district" | "state"; value: string };

const samePlace = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, "") === b.toLowerCase().replace(/[^a-z0-9]+/g, "");
const cleanPart = (s: string) => s.replace(/^[\s,.:;\-–]+|[\s,.:;\-–]+$/g, "").replace(/\s+/g, " ");

// The last 6-digit PIN in the text (no lookbehind: older Safari can't parse it).
function lastPin(s: string): string | null {
  const re = /(^|\D)([1-9]\d{5})(?!\d)/g;
  let pin: string | null = null;
  for (let m = re.exec(s); m; m = re.exec(s)) pin = m[2];
  return pin;
}

// Each state name (and older spelling) as words, for finding it inside a part.
const STATE_WORDS: [string[], string][] = [...CF_STATE_BY_NAME.entries()]
  .filter((e): e is [string, string] => !!e[1])
  .map(([name, code]) => [name.split(" "), code]);

// The last state name in one part: its code and the words before it (the city when
// they are "Jaipur" in "Jaipur Rajasthan"). The match that ends last wins, then the longer.
function stateIn(part: string): { code: string; before: string } | null {
  const words = part.split(/\s+/).filter(Boolean);
  const flat: { key: string; word: number }[] = [];
  words.forEach((w, i) => stateKey(w).split(" ").filter(Boolean).forEach((key) => flat.push({ key, word: i })));
  let best: { start: number; end: number; code: string } | null = null;
  for (let i = 0; i < flat.length; i++) {
    for (const [ws, code] of STATE_WORDS) {
      if (i + ws.length > flat.length || !ws.every((w, k) => flat[i + k].key === w)) continue;
      const end = i + ws.length;
      if (!best || end > best.end || (end === best.end && i < best.start)) best = { start: i, end, code };
    }
  }
  return best ? { code: best.code, before: cleanPart(words.slice(0, flat[best.start].word).join(" ")) } : null;
}

// An address text read as far as it goes: the PIN, the state, the city and the street
// parts left (care-of, labels, PIN, state, city and "India" taken out; no repeats).
function readAddress(raw: unknown): { pin: string | null; state: string | null; city: string | null; streets: string[] } {
  const s = text(raw).replace(/^address\s*[:-]\s*/i, "");
  const pin = lastPin(s);
  const noPin = (v: string) => cleanPart(pin ? v.replace(new RegExp(`(^|\\D)${pin}(?!\\d)`, "g"), "$1") : v);
  let parts = s.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length && relationOf(parts[0]) != null) parts = parts.slice(1);  // "S/O Ram Kumar," etc.
  const items: AddrItem[] = [];
  for (const p of parts) {
    const m = ADDR_LABEL_RE.exec(p);
    const label = m ? m[1].toLowerCase().replace(/[^a-z]/g, "") : "";
    if (label === "pin" || label === "pincode") continue;
    const value = noPin(m ? p.slice(m[0].length) : p);
    if (!value) continue;
    items.push({ kind: label === "district" || label === "dist" ? "district" : label === "state" ? "state" : "street", value });
  }

  // State: a "State:" part Credit Fair knows, else the last state name in the street parts.
  let state: string | null = null, at = -1, before = "";
  const labelled = items.findIndex((it) => it.kind === "state" && cfState(it.value) != null);
  if (labelled >= 0) { state = cfState(items[labelled].value); at = labelled; }
  for (let i = items.length - 1; i >= 0 && !state; i--) {
    const hit = items[i].kind === "street" ? stateIn(items[i].value) : null;
    if (hit) { state = hit.code; at = i; before = hit.before; }
  }

  // City: the "District:" value, else what stands before the state in its part, else the part before it.
  const used = new Set<number>(at >= 0 ? [at] : []);
  let city = items.find((it) => it.kind === "district")?.value ?? null;
  if (city) {
    if (before) { items[at] = { kind: "street", value: before }; used.delete(at); }
  } else if (before) {
    city = before;
  } else {
    for (let i = at - 1; i >= 0; i--) {
      if (items[i].kind === "street") { city = items[i].value; used.add(i); break; }
    }
  }
  const streets: string[] = [];
  items.forEach((it, i) => {
    if (it.kind !== "street" || used.has(i) || /^india$/i.test(it.value) || (city && samePlace(it.value, city))) return;
    if (cfState(it.value) != null && !/\d/.test(it.value)) return;   // the state written again
    if (!streets.some((x) => samePlace(x, it.value))) streets.push(it.value);
  });
  return { pin, state, city, streets };
}

// The street parts as two lines: split in two, or the one part and the city.
function toParts(streets: string[], city: string | null, state: string | null, pincode: string): CfAddressParts | null {
  let rest = streets, c = city;
  if (!c && rest.length >= 2) { c = rest[rest.length - 1]; rest = rest.slice(0, -1); }
  if (!c || !state) return null;
  rest = rest.filter((x) => !samePlace(x, c as string));
  if (!rest.length) return null;
  const half = Math.ceil(rest.length / 2);
  return rest.length === 1
    ? { line1: rest[0], line2: c, city: c, state, pincode }
    : { line1: rest.slice(0, half).join(", "), line2: rest.slice(half).join(", "), city: c, state, pincode };
}

/** One address text (Aadhaar style, with or without "VTC: / District: / State: / PIN Code:" labels) → parts.
 *  PIN = the last 6-digit PIN; state = the last state name in the text (cfState, any case, & = and);
 *  city = the "District:" value, else the part just before the state; a leading "S/O|D/O|W/O|C/O <name>,"
 *  part is dropped; line1 / line2 = the street parts split in two (line2 = the city when there is one part).
 *  `fallback` fills state / city only when its pincode equals the text's PIN (the install site's); with no
 *  city then, the last street part is the city. Null when the PIN, state or city can't be had. */
export function cfSplitAddress(address: unknown, fallback?: { pincode?: unknown; state?: unknown; city?: unknown }): CfAddressParts | null {
  const a = readAddress(address);
  if (!a.pin) return null;
  const fb = fallback && text(fallback.pincode) === a.pin ? fallback : null;
  const state = a.state ?? (fb ? cfState(text(fb.state)) : null);
  const city = a.city ?? (fb ? text(fb.city) || null : null);
  return toParts(a.streets, city, state, a.pin);
}

// The installation site's PIN, state and city: what an address with the same PIN falls back to.
const installPlace = (l: CfLoan) => ({ pincode: l.install_pincode, state: l.install_state, city: text(l.install_city) || text(l.install_district) });

/** PERMA: the Aadhaar address (else the borrower address), the install site filling a missing state / city. */
export function cfPermAddress(l: CfLoan): CfAddressParts | null {
  return cfSplitAddress(text(l.aadhaar_address) || text(l.borrower_address), installPlace(l));
}

/** INSTALLATION: install_address (else the e-bill's address line) for the lines; install_city
 *  (else install_district, else the city in the text); cfState(install_state); install_pincode. */
export function cfInstallAddress(l: CfLoan): CfAddressParts | null {
  const pincode = text(l.install_pincode), state = cfState(text(l.install_state));
  const raw = text(l.install_address) || text(l.ebill_address_line);
  if (!PINCODE_RE.test(pincode) || !state || !raw) return null;
  const a = readAddress(raw);
  const city = installPlace(l).city || (!a.pin || a.pin === pincode ? a.city : null);
  return toParts(a.streets, city, state, pincode);
}

/** The co-applicant's Aadhaar address, the applicant's permanent address filling a missing
 *  state / city when the PIN is the same. */
export function cfCoappAddress(l: CfLoan): CfAddressParts | null {
  return cfSplitAddress(l.coapp_aadhaar_address, cfPermAddress(l) ?? undefined);
}

export type CfAddrType = "PERMA" | "CURRES" | "INSTALLATION";
export type CfAddress = { addrType: CfAddrType; addrLine1: string; addrLine2: string; landmark: null; city: string; state: string; pincode: string; addressStatus: string };

const addressOf = (addrType: CfAddrType, p: CfAddressParts, addressStatus: string): CfAddress =>
  ({ addrType, addrLine1: p.line1, addrLine2: p.line2, landmark: null, city: p.city, state: p.state, pincode: p.pincode, addressStatus });

/** [PERMA, CURRES, INSTALLATION]: CURRES = the installation address when lives_at_install, else PERMA's
 *  parts; statuses from cfAddressStatuses. Null when any part or status is missing. */
export function cfAddresses(l: CfLoan): CfAddress[] | null {
  const perm = cfPermAddress(l), install = cfInstallAddress(l), st = cfAddressStatuses(l);
  const current = toBool(l.lives_at_install) === true ? install : perm;
  if (!perm || !install || !current || !st.permanent || !st.current || !st.installation) return null;
  return [addressOf("PERMA", perm, st.permanent), addressOf("CURRES", current, st.current), addressOf("INSTALLATION", install, st.installation)];
}

// ── Bank ────────────────────────────────────────────────────────────

/** Our bank_account_type → Credit Fair's accountType (+ salaryAccount). Fixed Deposit / unknown → null. */
export function cfAccountType(t: unknown): { accountType: "SA" | "CA" | "CC" | "NRE" | "NRO"; salaryAccount: boolean } | null {
  const s = text(t).toLowerCase();
  if (/^nre\b/.test(s)) return { accountType: "NRE", salaryAccount: false };
  if (/^nro\b/.test(s)) return { accountType: "NRO", salaryAccount: false };
  if (/^salary\b/.test(s)) return { accountType: "SA", salaryAccount: true };
  if (/^savings?\b/.test(s) || s === "sa" || s === "sb") return { accountType: "SA", salaryAccount: false };
  if (/^current\b/.test(s) || s === "ca") return { accountType: "CA", salaryAccount: false };
  if (/^(overdraft|cash credit)\b/.test(s) || s === "od" || s === "cc") return { accountType: "CC", salaryAccount: false };
  return null;
}

// ── Panel / inverter brand ──────────────────────────────────────────

/** Credit Fair's vendor list for inverterToBeInstalled / panelToBeInstalled (as they spell it, without the repeat). */
export const CF_VENDORS: readonly string[] = [
  "TATA Power Solar", "Waaree", "Mundra Solar PV (Adani Solar)", "Renewsys India", "Emmvee PV Power",
  "Premier Energies", "Pixon Green Energy", "Websol Energy", "Havells", "Solarium", "Navitas Solar",
  "Jakson Engineers Ltd", "M/s Sova Solar Ltd", "Websol Energy Systems", "Alpex Solar Pvt. Ltd",
  "M/s Novus Green Energy", "PV Power Technologies", "M/s Rayzon Green", "M/s Kosol Energies Pvt.",
  "Gautam Solar Pvt. Ltd", "M/s Australian Premium Solar", "Topsun Energy Ltd", "Navitas Green Solutions",
  "Livguard", "Polycab", "Other",
];

const brandKey = (s: string) => ` ${s.toLowerCase().replace(/^\s*m\s*\/\s*s\b/, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
// The words that name each vendor; longer names first, so "navitas green" wins over "navitas".
const VENDOR_ALIASES: [string, string][] = ([
  ["TATA Power Solar", ["tata"]],
  ["Waaree", ["waaree", "waree"]],
  ["Mundra Solar PV (Adani Solar)", ["adani", "mundra"]],
  ["Renewsys India", ["renewsys", "renew sys"]],
  ["Emmvee PV Power", ["emmvee", "emvee"]],
  ["Premier Energies", ["premier"]],
  ["Pixon Green Energy", ["pixon"]],
  ["Websol Energy", ["websol"]],
  ["Havells", ["havells"]],
  ["Solarium", ["solarium"]],
  ["Navitas Green Solutions", ["navitas green"]],
  ["Navitas Solar", ["navitas"]],
  ["Jakson Engineers Ltd", ["jakson", "jackson"]],
  ["M/s Sova Solar Ltd", ["sova"]],
  ["Alpex Solar Pvt. Ltd", ["alpex"]],
  ["M/s Novus Green Energy", ["novus"]],
  ["PV Power Technologies", ["pv power technologies"]],
  ["M/s Rayzon Green", ["rayzon"]],
  ["M/s Kosol Energies Pvt.", ["kosol"]],
  ["Gautam Solar Pvt. Ltd", ["gautam"]],
  ["M/s Australian Premium Solar", ["australian premium"]],
  ["Topsun Energy Ltd", ["topsun"]],
  ["Livguard", ["livguard"]],
  ["Polycab", ["polycab"]],
] as [string, string[]][])
  .flatMap(([vendor, words]) => words.map((w): [string, string] => [` ${w} `, vendor]))
  .sort((a, b) => b[0].length - a[0].length);
const VENDOR_BY_KEY = new Map(CF_VENDORS.map((v) => [brandKey(v), v]));

/** A brand as read or typed → Credit Fair's vendor name (any case or punctuation;
 *  "Adani" → "Mundra Solar PV (Adani Solar)", "Tata" → "TATA Power Solar"), else
 *  "Other" ("Sungrow": Credit Fair's answer, 25/12/2026). Null when blank. */
export function cfVendor(brand: unknown): string | null {
  const s = text(brand);
  if (!s) return null;
  const key = brandKey(s);
  const exact = VENDOR_BY_KEY.get(key);
  if (exact) return exact;
  const starts = VENDOR_ALIASES.find(([w]) => key.startsWith(w));
  if (starts) return starts[1];
  const within = VENDOR_ALIASES.find(([w]) => key.includes(w));
  return within ? within[1] : "Other";
}

/** The company name of a homemaker or someone not working (Credit Fair's answer, 25/12/2026). */
export const CF_NO_INCOME_COMPANY = "Homemaker";

/** The applicant's work has no income: Homemaker or Not working (false while it isn't known). */
const noIncomeWork = (t: unknown) => { const w = workOf(t); return w != null && !isEarningWork(w); };

/** The applicant's profession company: "Homemaker" for a homemaker or not working applicant, else the employer / business. */
export function cfApplicantCompany(l: CfLoan): string | null {
  return noIncomeWork(l.employment_type) ? CF_NO_INCOME_COMPANY : text(l.organization_name) || null;
}

/** The co-applicant's companyName and monthlyIncome (Update Application, which types income as
 *  text): with an income, the employer / business and the monthly income; a homemaker / not
 *  working, "Homemaker" and "0"; nulls while the work isn't known. */
export function cfCoappWork(l: CfLoan): { companyName: string | null; monthlyIncome: string | null } {
  const w = workOf(l.coapp_employment_type);
  if (!w) return { companyName: null, monthlyIncome: null };
  if (coappWorkDetailsNeeded(w)) {
    const income = cfMonthlyIncome(l.coapp_monthly_income, null);
    return { companyName: text(l.coapp_organization_name) || null, monthlyIncome: income == null ? null : String(income) };
  }
  return { companyName: CF_NO_INCOME_COMPANY, monthlyIncome: "0" };
}

// ── Amounts ─────────────────────────────────────────────────────────

/** Monthly income in whole rupees: the monthly figure, else the annual ÷ 12; null under ₹1,000. */
export function cfMonthlyIncome(monthly: unknown, annual: unknown): number | null {
  const m = num(monthly), a = num(annual);
  const v = m != null && m > 0 ? m : a != null && a > 0 ? a / 12 : null;
  if (v == null) return null;
  const r = Math.round(v);
  return r >= MIN_MONTHLY_INCOME ? r : null;
}

/** The system size in kW (an MW size × 1000). */
export function cfKw(size: unknown, unit: unknown): number | null {
  return kWOf(size, typeof unit === "string" ? unit : null);
}

// ── DISCOM (Save Electricity Bill service_provider) ─────────────────

/** Credit Fair's service_provider codes. */
export const CF_DISCOM_CODES: readonly string[] = [
  "APSPDCL", "APEPDCL", "APDCL", "NBPDCL", "SBPDCL", "CESC", "CH_ELEC", "CSPDCL", "DAMAN_DIU", "TATA_DL",
  "BSES_DL", "GOA_ELEC", "UPAY_GOA", "UGVCL", "PGVCL", "MGVCL", "DGVCL", "TORRENT_AHD", "TORRENT_SURAT",
  "TORRENT_AGRA", "TORRENT_BHIWANDI", "TORRENT_DAHEJ", "DHBVN", "UHBVN", "HPSEB", "MESCOM", "BESCOM", "CESCOM",
  "GESCOM", "HESCOM", "KERALA", "MPWZ", "MPCZ", "MPEZ", "TATA_MUMBAI", "MAHAVITRAN", "BEST_MH", "MeECL",
  "ORISSA", "PSPCL", "JAIPUR", "AJMER", "JODHPUR", "CHENNAI_NORTH", "VILLUPURAM", "COIMBATORE", "ERODE",
  "MADURAI", "TRICHY", "TIRUNELVEL", "VELLORE", "CHENNAI_SOUTH", "TSSPCL", "TRIPURA", "KESCO", "UPPCL",
  "WBENGAL", "OTH",
];
const DISCOM_BY_CODE = new Map(CF_DISCOM_CODES.map((c) => [c.toUpperCase(), c]));

type DiscomRule = [test: (has: (...words: string[]) => boolean, state: string | null) => boolean, code: string];

// Rajasthan's private franchisees aren't on Credit Fair's list (Tata Power
// Ajmer; CESC's Kota, Bikaner and Bharatpur): checked first, so they are never
// sent as Ajmer or as CESC Kolkata.
const FRANCHISEE_RULES: DiscomRule[] = [
  [(has) => has("tpadl") || (has("tata") && has("ajmer")), "OTH"],
  [(has, st) => has("cesc", "kedl", "bkesl", "besl") && (st === "RJ" || has("kota", "bikaner", "bharatpur")), "OTH"],
  [(has) => has("kota electricity", "bikaner electricity", "bharatpur electricity"), "OTH"],
];

// After the franchisees and an exact code: the first rule that matches wins.
// Words match whole words of the name as printed (Gemini) or the short code
// the Vision fallback gives (lib/loan-docs DISCOMS / HINDI_DISCOMS).
const DISCOM_RULES: DiscomRule[] = [
  [(has) => has("jdvvnl", "jodhpur", "जोधपुर"), "JODHPUR"],
  [(has) => has("jvvnl", "jaipur", "जयपुर"), "JAIPUR"],
  [(has) => has("avvnl", "ajmer", "अजमेर"), "AJMER"],
  [(has) => has("msedcl", "mahavitaran", "mahavitran", "maharashtra state electricity"), "MAHAVITRAN"],
  [(has) => has("best", "brihanmumbai"), "BEST_MH"],
  [(has) => has("bses"), "BSES_DL"],
  [(has) => has("tpcodl", "tpsodl", "tpwodl", "tpnodl", "cesu", "nesco", "wesco", "southco"), "ORISSA"],
  [(has) => has("tpddl", "tata power ddl", "tata power delhi"), "TATA_DL"],
  [(has, st) => has("tata") && (has("odisha", "orissa") || st === "OR"), "ORISSA"],
  [(has, st) => has("tata") && (has("delhi") || st === "DL"), "TATA_DL"],
  [(has, st) => has("tata") && (has("mumbai") || st === "MH"), "TATA_MUMBAI"],
  [(has) => has("torrent") && has("ahmedabad", "gandhinagar"), "TORRENT_AHD"],
  [(has) => has("torrent") && has("surat"), "TORRENT_SURAT"],
  [(has, st) => has("torrent") && (has("agra") || st === "UP"), "TORRENT_AGRA"],
  [(has, st) => has("torrent") && (has("bhiwandi") || st === "MH"), "TORRENT_BHIWANDI"],
  [(has) => has("torrent") && has("dahej"), "TORRENT_DAHEJ"],
  [(has) => has("kesco", "kanpur electricity"), "KESCO"],
  [(has) => has("uppcl", "pvvnl", "mvvnl", "dvvnl", "puvvnl", "paschimanchal", "madhyanchal", "dakshinanchal", "purvanchal", "uttar pradesh power"), "UPPCL"],
  [(has) => has("mpmkvvcl", "mp madhya", "madhya kshetra"), "MPCZ"],
  [(has) => has("mp paschim", "paschim kshetra"), "MPWZ"],
  [(has) => has("mp poorv", "poorv kshetra", "purv kshetra", "purva kshetra"), "MPEZ"],
  [(has) => has("mppkvvcl") && has("indore"), "MPWZ"],
  [(has) => has("mppkvvcl") && has("jabalpur"), "MPEZ"],
  [(has) => has("ugvcl", "uttar gujarat"), "UGVCL"],
  [(has) => has("pgvcl", "paschim gujarat"), "PGVCL"],
  [(has) => has("mgvcl", "madhya gujarat"), "MGVCL"],
  [(has) => has("dgvcl", "dakshin gujarat"), "DGVCL"],
  [(has) => has("wbsedcl", "west bengal state electricity"), "WBENGAL"],
  [(has) => has("cescom", "chamundeshwari") || (has("cesc") && has("mysore", "mysuru")), "CESCOM"],
  [(has) => has("cesc", "calcutta electric"), "CESC"],
  [(has) => has("bescom", "bangalore electricity", "bengaluru electricity"), "BESCOM"],
  [(has) => has("mescom", "mangalore electricity"), "MESCOM"],
  [(has) => has("gescom", "gulbarga electricity", "kalaburagi electricity"), "GESCOM"],
  [(has) => has("hescom", "hubli electricity"), "HESCOM"],
  [(has) => has("kseb", "kseb ltd", "kerala state electricity"), "KERALA"],
  [(has) => has("pspcl", "punjab state power"), "PSPCL"],
  [(has) => has("dhbvn", "dhbvnl", "dakshin haryana"), "DHBVN"],
  [(has) => has("uhbvn", "uhbvnl", "uttar haryana"), "UHBVN"],
  [(has) => has("hpseb", "hpsebl", "himachal pradesh state electricity"), "HPSEB"],
  [(has) => has("tsspdcl", "tsspcl") || (has("southern power") && has("telangana")), "TSSPCL"],
  [(has) => has("apspdcl") || (has("southern power") && has("andhra")), "APSPDCL"],
  [(has) => has("apepdcl") || (has("eastern power") && has("andhra")), "APEPDCL"],
  [(has) => has("apdcl", "assam power"), "APDCL"],
  [(has) => has("nbpdcl", "north bihar"), "NBPDCL"],
  [(has) => has("sbpdcl", "south bihar"), "SBPDCL"],
  [(has) => has("cspdcl", "chhattisgarh state power"), "CSPDCL"],
  [(has, st) => has("chandigarh electricity") || (st === "CH" && has("electricity")), "CH_ELEC"],
  [(has) => has("daman", "diu"), "DAMAN_DIU"],
  [(has) => has("meecl", "meghalaya energy", "meghalaya power"), "MeECL"],
  [(has) => has("tsecl", "tripura state electricity"), "TRIPURA"],
];

/** A DISCOM name → Credit Fair's service_provider code; "OTH" when it isn't on
 *  their list or can't be told apart (e.g. Tamil Nadu needs the region, Goa two
 *  areas, MPPKVVCL without its city) — then the name goes as other_service_provider. */
export function cfDiscom(name: unknown, state?: unknown): string {
  const raw = text(name);
  if (!raw) return "OTH";
  const words = ` ${raw.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;
  const has = (...ws: string[]) => ws.some((w) => words.includes(` ${w} `));
  const st = cfState(typeof state === "string" ? state : null);
  const rule = (rules: DiscomRule[]) => rules.find(([test]) => test(has, st))?.[1];
  return rule(FRANCHISEE_RULES) ?? DISCOM_BY_CODE.get(raw.toUpperCase()) ?? rule(DISCOM_RULES) ?? "OTH";
}

/** Credit Fair's UP districts for UPPCL (Save Electricity Bill district), as they spell them. */
export const CF_UP_DISTRICTS: readonly string[] = [
  "Agra", "Aligarh", "Ambedkar Nagar", "Amethia", "Amroha", "Auraiya", "Ayodhya", "Azamgarh", "Bagpat", "Bahraich",
  "Ballia", "Balrampur", "Banda", "Barabanki", "Bareilly", "Basti", "Bijnor", "Budaun", "Bulandshahr", "Chandauli",
  "Chitrakoot", "Deori", "Etah", "Etawa", "Farrukhabad", "Fatehpur", "Firozabad", "Gautam Buddha Nagar", "Ghaziabad",
  "Ghazipur", "Gonda", "Gorakhpur", "Hamirpur", "Hapur District", "Hardoi", "Hathras", "Jalaun", "Jaunpur", "Jhansi",
  "Kannauj", "Kanpur Dehat", "Kanpur Nagar", "Kasganj", "Kaushambi", "Kushinagar", "Lakhimpur Kheri", "Lalitpur",
  "Lucknow", "Maharajganj", "Mahoba", "Mainpuri", "Mathura", "Mau", "Meerut", "Mirzapur", "Moradabad", "Muzaffarnagar",
  "Pilibhit", "Pratapgarh", "PrayagRaj", "Raebareli", "Rampur", "Saharanpur", "Sambhal", "Sant Kabir Nagar",
  "Sant Ravidas Nagar Bhadohi", "Shahjahanpur", "Shamli", "Shravasti", "Siddharthnagar", "Sitapur", "Sonbhadra",
  "Sultanpur", "Unnao", "Varanasi",
];
// Letters only, a "District" word dropped: "Hapur District" = "hapur", "Rae Bareli" = "raebareli".
const districtKey = (s: string) => s.toLowerCase().replace(/\bdistrict\b/g, "").replace(/[^a-z]+/g, "");
// Our spellings (older names, India Post's) of districts Credit Fair spells another way.
const UP_DISTRICT_ALIASES: Record<string, string> = {
  allahabad: "PrayagRaj", faizabad: "Ayodhya", etawah: "Etawa", amethi: "Amethia", deoria: "Deori",
  bhadohi: "Sant Ravidas Nagar Bhadohi", santravidasnagar: "Sant Ravidas Nagar Bhadohi", kanpur: "Kanpur Nagar",
  kheri: "Lakhimpur Kheri", lakhimpur: "Lakhimpur Kheri", gautambuddhnagar: "Gautam Buddha Nagar",
  noida: "Gautam Buddha Nagar", bulandshahar: "Bulandshahr",
};
const UP_DISTRICT_BY_KEY = new Map<string, string>([
  ...CF_UP_DISTRICTS.map((d): [string, string] => [districtKey(d), d]),
  ...Object.entries(UP_DISTRICT_ALIASES),
]);

/** Our district (any case, with or without "District") → Credit Fair's UP district; null when it isn't one. */
export function cfUpDistrict(district: unknown): string | null {
  const key = districtKey(text(district));
  return key ? UP_DISTRICT_BY_KEY.get(key) ?? null : null;
}

// ── Consent ─────────────────────────────────────────────────────────
// Save Consent latitude / longitude: left out for now (lib/creditfair-requests
// cfConsentBody adds the keys only once a consent_lat / consent_lng column exists).
// Where the consent location comes from waits for the user's decision (on hold,
// 23/12/2026), so no location is taken at consent and the check below doesn't list one.

// ── The "Credit Fair details" check ─────────────────────────────────

export type CfWho = "applicant" | "coapp" | "loan" | "bank";
export type CfInput =
  | { kind: "text"; placeholder?: string }
  | { kind: "number" }
  | { kind: "choice"; options: Choice[] };
export type CfCheckField = {
  key: string;
  label: string;
  who: CfWho;
  /** The column the team fills it in (null: taken another way, e.g. the customer's consent). */
  column: string | null;
  input?: CfInput;
  needed: (l: CfLoan) => boolean;
  has: (l: CfLoan) => boolean;
};

const TEXT: CfInput = { kind: "text" };
const textIn = (placeholder: string): CfInput => ({ kind: "text", placeholder });
const NUMBER: CfInput = { kind: "number" };
const choiceIn = (options: Choice[]): CfInput => ({ kind: "choice", options });
const plainChoices = (vs: string[]): Choice[] => vs.map((v) => ({ value: v, label: v }));
const GENDER_CHOICES = plainChoices(["Male", "Female"]);
const ACCOUNT_TYPE_CHOICES = plainChoices(["Savings", "Current", "Salary", "NRE", "NRO", "Overdraft"]);
const MOBILE_IN = textIn("10-digit mobile");
const DOB_IN = textIn("DD/MM/YYYY");

const always = () => true;
const filled = (col: string) => (l: CfLoan) => text(l[col]) !== "";
const matches = (col: string, re: RegExp) => (l: CfLoan) => re.test(text(l[col]).toUpperCase());
const positive = (col: string) => (l: CfLoan) => (num(l[col]) ?? 0) > 0;
// The installation site's 6-digit PIN and a state Credit Fair knows.
const installPinOk = (l: CfLoan) => PINCODE_RE.test(text(l.install_pincode)) && cfState(l.install_state) != null;
const isBool = (col: string) => (l: CfLoan) => toBool(l[col]) !== null;
const nameOk = (...cols: string[]) => (l: CfLoan) => cols.some((c) => text(l[c]).length >= 3);
const dobOk = (...cols: string[]) => (l: CfLoan) => cols.some((c) => toIsoDate(text(l[c])) != null);
const coapp = (l: CfLoan) => hasCoapp(l);
// The co-applicant's employer and income: asked only when their work has an income
// (lib/creditfair-fields coappWorkDetailsNeeded; without one, cfCoappWork fills them).
const coappWorkNeeded = (l: CfLoan) => hasCoapp(l) && coappWorkDetailsNeeded(l.coapp_employment_type);

type FieldDef = Omit<CfCheckField, "needed"> & { needed?: CfCheckField["needed"] };
const field = (d: FieldDef): CfCheckField => ({ needed: always, ...d });

/** Everything Credit Fair needs, in the order the card lists it. */
export const CF_CHECK_FIELDS: readonly CfCheckField[] = [
  // Applicant
  field({ key: "name", label: "Name", who: "applicant", column: "aadhaar_name", input: TEXT, has: nameOk("aadhaar_name", "borrower_name") }),
  field({ key: "mobile", label: "Mobile", who: "applicant", column: "borrower_mobile", input: MOBILE_IN, has: matches("borrower_mobile", MOBILE_RE) }),
  field({ key: "aadhaar_linked", label: "Mobile linked to Aadhaar", who: "applicant", column: "mobile_aadhaar_linked", input: choiceIn(YES_NO_CHOICES), has: isBool("mobile_aadhaar_linked") }),
  field({ key: "aadhaar_mobile", label: "Aadhaar-linked mobile", who: "applicant", column: "aadhaar_linked_mobile", input: MOBILE_IN,
    needed: (l) => toBool(l.mobile_aadhaar_linked) === false, has: matches("aadhaar_linked_mobile", MOBILE_RE) }),
  field({ key: "email", label: "Email", who: "applicant", column: "borrower_email", input: TEXT, has: matches("borrower_email", EMAIL_RE) }),
  // A gender without a Credit Fair code is never asked (it counts as filled); the card and the
  // Send window say why the loan can't go (lib/creditfair-requests cfGenderProblems).
  field({ key: "gender", label: "Gender", who: "applicant", column: "aadhaar_gender", input: choiceIn(GENDER_CHOICES),
    has: (l) => cfGender(l.aadhaar_gender) != null || cfNoGenderCode(l.aadhaar_gender) }),
  field({ key: "marital", label: "Marital status", who: "applicant", column: "marital_status", input: choiceIn(MARITAL_CHOICES), has: (l) => cfMaritalStatuses(l).applicant != null }),
  field({ key: "dob", label: "Date of birth", who: "applicant", column: "borrower_dob", input: DOB_IN, has: dobOk("borrower_dob", "aadhaar_dob") }),
  field({ key: "pan", label: "PAN", who: "applicant", column: "borrower_pan", input: TEXT, has: matches("borrower_pan", PAN_RE) }),
  // Read into line 1, line 2, city, state and PIN (cfSplitAddress): a text that can't be is missing.
  field({ key: "perm_address", label: "Permanent address", who: "applicant", column: "aadhaar_address", input: TEXT, has: (l) => cfPermAddress(l) != null }),
  // With the PIN and state in, the text must read into lines and a city (cfInstallAddress);
  // without them only the pincode below is missing.
  field({ key: "install_address", label: "Installation address", who: "applicant", column: "install_address", input: TEXT,
    has: (l) => (filled("install_address")(l) || filled("ebill_address_line")(l)) && (!installPinOk(l) || cfInstallAddress(l) != null) }),
  field({ key: "install_pincode", label: "Installation pincode", who: "applicant", column: "install_pincode", input: textIn("6-digit PIN"),
    has: installPinOk }),
  field({ key: "install_status", label: "Installation property", who: "applicant", column: "install_address_status", input: choiceIn(ADDRESS_STATUS_CHOICES),
    has: (l) => cfAddressStatus(l.install_address_status) != null }),
  field({ key: "lives", label: "Lives at installation address", who: "applicant", column: "lives_at_install", input: choiceIn(YES_NO_CHOICES), has: isBool("lives_at_install") }),
  field({ key: "home_status", label: "Home", who: "applicant", column: "home_address_status", input: choiceIn(ADDRESS_STATUS_CHOICES),
    needed: (l) => toBool(l.lives_at_install) === false, has: (l) => cfAddressStatus(l.home_address_status) != null }),
  field({ key: "work", label: "Work", who: "applicant", column: "employment_type", input: choiceIn(APPLICANT_WORK_CHOICES),
    has: (l) => cfProfessionType(l.employment_type, l.profession) != null }),
  field({ key: "company", label: "Employer / business name", who: "applicant", column: "organization_name", input: TEXT,
    needed: (l) => !noIncomeWork(l.employment_type), has: filled("organization_name") }),
  field({ key: "income", label: "Monthly income", who: "applicant", column: "monthly_income", input: NUMBER, has: (l) => cfMonthlyIncome(l.monthly_income, l.annual_income) != null }),

  // Co-applicant
  field({ key: "coapp_name", label: "Name", who: "coapp", column: "coapp_name", input: TEXT, needed: coapp, has: nameOk("coapp_name", "coapp_aadhaar_name") }),
  field({ key: "coapp_mobile", label: "Mobile", who: "coapp", column: "coapp_mobile", input: MOBILE_IN, needed: coapp, has: matches("coapp_mobile", MOBILE_RE) }),
  field({ key: "coapp_email", label: "Email", who: "coapp", column: "coapp_email", input: TEXT, needed: coapp, has: matches("coapp_email", EMAIL_RE) }),
  field({ key: "coapp_gender", label: "Gender", who: "coapp", column: "coapp_aadhaar_gender", input: choiceIn(GENDER_CHOICES),
    needed: coapp, has: (l) => cfGender(l.coapp_aadhaar_gender) != null || cfNoGenderCode(l.coapp_aadhaar_gender) }),
  field({ key: "coapp_marital", label: "Marital status", who: "coapp", column: "coapp_marital_status", input: choiceIn(MARITAL_CHOICES), needed: coapp,
    has: (l) => cfMaritalStatuses(l).coapp != null }),
  field({ key: "coapp_dob", label: "Date of birth", who: "coapp", column: "coapp_dob", input: DOB_IN, needed: coapp, has: dobOk("coapp_dob", "coapp_aadhaar_dob") }),
  field({ key: "coapp_pan", label: "PAN", who: "coapp", column: "coapp_pan", input: TEXT, needed: coapp, has: matches("coapp_pan", PAN_RE) }),
  field({ key: "coapp_relation", label: "Relation", who: "coapp", column: "coapp_relation", input: TEXT, needed: coapp, has: filled("coapp_relation") }),
  field({ key: "coapp_address", label: "Address", who: "coapp", column: "coapp_aadhaar_address", input: TEXT, needed: coapp, has: (l) => cfCoappAddress(l) != null }),
  field({ key: "coapp_work", label: "Work", who: "coapp", column: "coapp_employment_type", input: choiceIn(workChoices(null)), needed: coapp,
    has: (l) => workOf(l.coapp_employment_type) != null }),
  field({ key: "coapp_company", label: "Employer / business name", who: "coapp", column: "coapp_organization_name", input: TEXT, needed: coappWorkNeeded,
    has: filled("coapp_organization_name") }),
  field({ key: "coapp_income", label: "Monthly income", who: "coapp", column: "coapp_monthly_income", input: NUMBER, needed: coappWorkNeeded,
    has: (l) => cfMonthlyIncome(l.coapp_monthly_income, null) != null }),

  // Loan
  field({ key: "kw", label: "System size (kW)", who: "loan", column: "project_size", input: NUMBER, has: (l) => cfKw(l.project_size, l.project_size_unit) != null }),
  field({ key: "cost", label: "Project cost", who: "loan", column: "total_project_cost", input: NUMBER, has: positive("total_project_cost") }),
  field({ key: "loan", label: "Loan amount", who: "loan", column: "loan_amount_required", input: NUMBER, has: positive("loan_amount_required") }),
  field({ key: "bill", label: "Monthly electricity bill", who: "loan", column: "monthly_bill_amount", input: NUMBER, has: positive("monthly_bill_amount") }),
  // Create Customer needs the e-bill details (K number + DISCOM) of a grid-connected system.
  field({ key: "k_number", label: "K number", who: "loan", column: "ca_number", input: TEXT,
    needed: (l) => l.system_type !== "off_grid", has: filled("ca_number") }),
  field({ key: "discom", label: "DISCOM", who: "loan", column: "discom_name", input: TEXT,
    needed: (l) => l.system_type !== "off_grid", has: filled("discom_name") }),
  // UPPCL bills are fetched by district too, one of Credit Fair's own list (cfUpDistrict).
  field({ key: "up_district", label: "Installation district", who: "loan", column: "install_district", input: choiceIn(plainChoices([...CF_UP_DISTRICTS])),
    needed: (l) => l.system_type !== "off_grid" && cfDiscom(l.discom_name, l.install_state) === "UPPCL", has: (l) => cfUpDistrict(l.install_district) != null }),
  field({ key: "panel", label: "Panel brand", who: "loan", column: "panel_brand", input: TEXT, has: filled("panel_brand") }),
  field({ key: "inverter", label: "Inverter brand", who: "loan", column: "inverter_brand", input: TEXT, has: filled("inverter_brand") }),
  field({ key: "consent", label: "Customer consent", who: "loan", column: null, has: filled("consent_at") }),

  // Bank
  field({ key: "holder", label: "Account holder", who: "bank", column: "bank_account_holder", input: TEXT, has: filled("bank_account_holder") }),
  field({ key: "bank", label: "Bank", who: "bank", column: "bank_name", input: TEXT, has: filled("bank_name") }),
  field({ key: "branch", label: "Branch", who: "bank", column: "bank_branch", input: TEXT, has: filled("bank_branch") }),
  field({ key: "acno", label: "Account number", who: "bank", column: "bank_account_no", input: TEXT, has: matches("bank_account_no", ACCOUNT_RE) }),
  field({ key: "ifsc", label: "IFSC", who: "bank", column: "bank_ifsc", input: TEXT, has: matches("bank_ifsc", IFSC_RE) }),
  field({ key: "type", label: "Account type", who: "bank", column: "bank_account_type", input: choiceIn(ACCOUNT_TYPE_CHOICES), has: (l) => cfAccountType(l.bank_account_type) != null }),
];

/** What the loan still needs for Credit Fair, in list order. */
export function cfMissing(loan: CfLoan): CfCheckField[] {
  return CF_CHECK_FIELDS.filter((f) => f.needed(loan) && !f.has(loan));
}

/** How many of the details this loan needs are in. */
export function cfReady(loan: CfLoan): { have: number; total: number } {
  const needed = CF_CHECK_FIELDS.filter((f) => f.needed(loan));
  return { have: needed.filter((f) => f.has(loan)).length, total: needed.length };
}
