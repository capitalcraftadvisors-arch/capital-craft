// Server-only. Per-document Gemini extractors. Each pairs a strict JSON schema
// + a "copy only what's printed, else null" prompt with the shared geminiExtract
// helper and check-digit validation, and returns the SAME field shape the
// route's existing regex parser produces — so a route can swap Gemini in as the
// primary reader with the parser as a drop-in fallback. Every function returns
// null on ANY failure, so the route falls back cleanly and never breaks.
//
// Do NOT import from client code (pulls in gemini-extract → server env).

import { geminiExtract, type GeminiImage } from "./gemini-extract";
import { isValidPan, isValidGstin, isValidIfsc } from "./doc-validation";
import type { PanFields } from "./pan-parser";
import type { BankStatementFields } from "./bank-statement";
import type { ProformaFields, EbillFields } from "./loan-docs";
import type { BillQuoteFields } from "./bill-quote";
import { INDIA_STATES, STATE_CODES } from "./india-states";
import { BRAND_MAX, readBrand } from "./creditfair-fields";

const STR = { type: "STRING", nullable: true } as const;
const NUM = { type: "NUMBER", nullable: true } as const;
const BOOL = { type: "BOOLEAN", nullable: true } as const;
const obj = (properties: Record<string, unknown>) => ({ type: "OBJECT", properties });
const s = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const n = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);

// ── PAN card ────────────────────────────────────────────────────────────────
// `signed` (pointer 1, 23/12/2026; migration 0166): the cardholder's signature is
// on the card. The Partner Portal loan chat takes a signed PAN only.
export async function geminiExtractPan(images: GeminiImage[]): Promise<PanFields | null> {
  const g = await geminiExtract<Partial<PanFields>>({
    images, label: "pan",
    schema: obj({ pan: STR, name: STR, father_name: STR, dob: STR, signed: BOOL }),
    prompt:
      "Read this Indian PAN card. Extract ONLY what is literally printed; if a field is not clearly present, return null — never guess or invent. " +
      "pan = the 10-character PAN (5 letters, 4 digits, 1 letter). name = the cardholder's name. father_name = the father's name. dob = date of birth exactly as printed. " +
      "signed = true when the cardholder's signature is on the card: in the signature area printed on the card, or signed by hand on the card or on this copy or printout. " +
      "false when the signature area is empty or there is no signature anywhere (an e-PAN printout with no signature is false). " +
      "null when you can't tell (signature area cut off, blurred or not in the picture).",
  });
  if (!g) return null;
  const pan = (g.pan || "").toUpperCase().replace(/\s/g, "") || null;
  const f: PanFields = {
    pan: isValidPan(pan) ? pan : null,
    name: s(g.name),
    father_name: s(g.father_name),
    dob: s(g.dob),
    signed: typeof g.signed === "boolean" ? g.signed : null,
  };
  return f.pan || f.name ? f : null;
}

// ── GST registration certificate (REG-06) ───────────────────────────────────
export type GstResult = { gstin: string | null; legal_name: string | null; trade_name: string | null; address: string | null };
export async function geminiExtractGst(images: GeminiImage[]): Promise<GstResult | null> {
  const g = await geminiExtract<Partial<GstResult>>({
    images, label: "gst",
    schema: obj({ gstin: STR, legal_name: STR, trade_name: STR, address: STR }),
    prompt:
      "Read this Indian GST registration certificate (Form GST REG-06). Extract ONLY what is literally printed; if a field is absent, return null. " +
      "gstin = the 15-character GSTIN. legal_name = the Legal Name of Business. trade_name = the Trade Name (may be blank). " +
      "address = the Principal Place of Business address exactly as printed in English, ending with the 6-digit PIN.",
  });
  if (!g) return null;
  const gstin = (g.gstin || "").toUpperCase().replace(/\s/g, "") || null;
  const r: GstResult = {
    gstin: isValidGstin(gstin) ? gstin : null,
    legal_name: s(g.legal_name),
    trade_name: s(g.trade_name),
    address: s(g.address),
  };
  return r.gstin || r.legal_name ? r : null;
}

// ── Bank statement / passbook / cheque ──────────────────────────────────────
export async function geminiExtractBankStatement(images: GeminiImage[]): Promise<BankStatementFields | null> {
  const g = await geminiExtract<Partial<BankStatementFields>>({
    images, label: "bank",
    schema: obj({ account_holder: STR, bank_name: STR, branch: STR, account_no: STR, ifsc: STR, account_type: STR, mobile: STR, email: STR }),
    prompt:
      "Read this Indian bank statement / passbook / cancelled cheque. Extract ONLY what is literally printed; if a field is absent, return null. " +
      "account_holder = the name the account is held in (on a passbook, the value after 'Name'; drop Mr./Mrs./Smt./Shri). bank_name = the bank's name. " +
      "branch = the branch name as printed (never the branch code, IFSC or address). " +
      "account_no = the number printed next to 'Account No' / 'A/c No' (digits only) — NEVER the CIF / customer ID, MICR, nomination number, cheque number, phone, helpline or toll-free (1800…) numbers. " +
      "ifsc = the 11-character IFSC (4 letters, then 0, then 6 alphanumerics). account_type = Savings or Current if shown. " +
      "mobile = a 10-digit mobile number if shown. email = an email if shown.",
  });
  if (!g) return null;
  const ifsc = (g.ifsc || "").toUpperCase().replace(/\s/g, "") || null;
  const mobile = (g.mobile || "").replace(/\D/g, "");
  const f: BankStatementFields = {
    account_holder: s(g.account_holder),
    bank_name: s(g.bank_name),
    branch: s(g.branch)?.slice(0, BRAND_MAX) ?? null,
    account_no: (g.account_no || "").replace(/\s/g, "") || null,
    ifsc: isValidIfsc(ifsc) ? ifsc : null,
    account_type: s(g.account_type),
    mobile: mobile.length >= 10 ? mobile.slice(-10) : null,
    email: s(g.email),
  };
  return f.account_no || f.ifsc || f.account_holder ? f : null;
}

// ── Proforma invoice / quotation ────────────────────────────────────────────
// The panel and inverter make too (lib/creditfair-fields readBrand: a list name in
// the list's spelling); corrected in the loan chats, or left empty with "Add later":
// a quotation uploaded later fills an empty brand only (complete-step-3).
export async function geminiExtractProforma(images: GeminiImage[]): Promise<ProformaFields | null> {
  const g = await geminiExtract<{ total_project_cost?: unknown; project_size?: unknown; project_size_unit?: unknown; panel_brand?: unknown; inverter_brand?: unknown }>({
    images, label: "proforma",
    schema: obj({ total_project_cost: NUM, project_size: NUM, project_size_unit: STR, panel_brand: STR, inverter_brand: STR }),
    prompt:
      "Read this solar proforma invoice / quotation. Extract ONLY what is literally printed; if a field is absent, return null. " +
      "total_project_cost = the total project cost in rupees as a plain number (no currency symbol or commas). " +
      "project_size = the solar system size as a plain number. project_size_unit = 'kw' or 'mw'. " +
      "panel_brand = the make (brand) of the solar panels / PV modules as printed. " +
      "inverter_brand = the make (brand) of the inverter as printed. " +
      "For either brand: never the installer's / EPC's own company name; null when no brand is printed or only a generic make (Tier 1, MNRE approved, equivalent).",
  });
  if (!g) return null;
  const size = n(g.project_size);
  const unitStr = s(g.project_size_unit);
  const f: ProformaFields = {
    total_project_cost: n(g.total_project_cost),
    project_size: size,
    project_size_unit: unitStr ? (/m/i.test(unitStr) ? "mw" : "kw") : (size != null ? "kw" : null),
    panel_brand: readBrand("panel_brand", g.panel_brand),
    inverter_brand: readBrand("inverter_brand", g.inverter_brand),
  };
  return f.total_project_cost != null || f.project_size != null ? f : null;
}

// ── GSTR-3B return ───────────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Indian FY quarters.
function quarterOf(monthIdx: number): string | null {
  if (monthIdx >= 3 && monthIdx <= 5) return "Apr-Jun";
  if (monthIdx >= 6 && monthIdx <= 8) return "Jul-Sep";
  if (monthIdx >= 9 && monthIdx <= 11) return "Oct-Dec";
  if (monthIdx >= 0 && monthIdx <= 2) return "Jan-Mar";
  return null;
}
export type GstR3bResult = {
  gstin: string | null; legal_name: string | null; trade_name: string | null;
  total_taxable_value: number | null;
  month: string | null; quarter: string | null; year: number | null; period_raw: string | null;
};
export async function geminiExtractGstR3b(images: GeminiImage[]): Promise<GstR3bResult | null> {
  const g = await geminiExtract<{ gstin?: unknown; legal_name?: unknown; trade_name?: unknown; total_taxable_value?: unknown; month?: unknown; year?: unknown }>({
    images, label: "gstr3b",
    schema: obj({ gstin: STR, legal_name: STR, trade_name: STR, total_taxable_value: NUM, month: STR, year: NUM }),
    prompt:
      "Read this Indian GSTR-3B return. Extract ONLY what is literally printed; if a field is absent, return null. " +
      "gstin = the 15-character GSTIN. legal_name = the Legal Name. trade_name = the Trade Name. " +
      "total_taxable_value = the Total Taxable Value of outward supplies for the period (Table 3.1) as a plain number. " +
      "month = the return-period month as a 3-letter English abbreviation (Jan, Feb, ..., Dec). year = the return-period 4-digit year.",
  });
  if (!g) return null;
  const gstin = (s(g.gstin) || "").toUpperCase().replace(/\s/g, "") || null;
  const monthStr = s(g.month);
  const monthIdx = monthStr ? MONTHS.findIndex((m) => monthStr.toLowerCase().startsWith(m.toLowerCase())) : -1;
  const month = monthIdx >= 0 ? MONTHS[monthIdx] : null;
  const yr = n(g.year);
  const year = yr && yr >= 2000 && yr < 2100 ? yr : null;
  const r: GstR3bResult = {
    gstin: isValidGstin(gstin) ? gstin : null,
    legal_name: s(g.legal_name),
    trade_name: s(g.trade_name),
    total_taxable_value: n(g.total_taxable_value),
    month,
    quarter: monthIdx >= 0 ? quarterOf(monthIdx) : null,
    year,
    period_raw: month && year ? `${month} ${year}` : null,
  };
  return r.gstin || r.total_taxable_value != null || r.month ? r : null;
}

// ── Electricity bill ────────────────────────────────────────────────────────
export async function geminiExtractEbill(images: GeminiImage[]): Promise<EbillFields | null> {
  const g = await geminiExtract<{ monthly_bill_amount?: unknown; discom_name?: unknown; ca_number?: unknown; pincode?: unknown; ebill_address_line?: unknown; ebill_name?: unknown }>({
    images, label: "ebill",
    schema: obj({ monthly_bill_amount: NUM, discom_name: STR, ca_number: STR, pincode: STR, ebill_address_line: STR, ebill_name: STR }),
    prompt:
      "Read this Indian electricity bill. Extract ONLY what is literally printed; if a field is absent, return null. " +
      "monthly_bill_amount = the current bill amount in rupees as a plain number. discom_name = the electricity provider (DISCOM) name. " +
      "ca_number = the consumer number / CA number / account number. pincode = the 6-digit PIN of the billing address. " +
      "ebill_address_line = the billing address. ebill_name = the name the bill is in.",
  });
  if (!g) return null;
  const pin = (s(g.pincode) || "").replace(/\D/g, "").slice(0, 6);
  const f: EbillFields = {
    monthly_bill_amount: n(g.monthly_bill_amount),
    discom_name: s(g.discom_name),
    ca_number: s(g.ca_number),
    pincode: pin.length === 6 ? pin : null,
    ebill_address_line: s(g.ebill_address_line),
    ebill_name: s(g.ebill_name),
  };
  return Object.values(f).some((v) => v != null) ? f : null;
}

// ── Invoice — final payable amount (insurance) ───────────────────────────────
export async function geminiExtractInvoice(images: GeminiImage[]): Promise<{ amount: number | null } | null> {
  const g = await geminiExtract<{ amount?: unknown }>({
    images, label: "invoice",
    schema: obj({ amount: NUM }),
    prompt:
      "Read this invoice. Extract ONLY what is literally printed; if absent, return null. " +
      "amount = the final total invoice amount payable, in rupees, as a plain number (no currency symbol or commas).",
  });
  if (!g) return null;
  const amount = n(g.amount);
  return amount != null ? { amount } : null;
}

// ── Insurance policy period ──────────────────────────────────────────────────
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export async function geminiExtractPolicy(images: GeminiImage[]): Promise<{ from: string | null; to: string | null } | null> {
  const g = await geminiExtract<{ from?: unknown; to?: unknown }>({
    images, label: "policy",
    schema: obj({ from: STR, to: STR }),
    prompt:
      "Read this insurance policy document. Find the policy period (period of insurance). " +
      "Return each date in strict YYYY-MM-DD format; if a date is absent, return null. " +
      "from = the policy start date. to = the policy end / expiry date.",
  });
  if (!g) return null;
  const norm = (v: unknown) => { const x = s(v); return x && ISO_DATE.test(x) ? x : null; };
  const from = norm(g.from);
  const to = norm(g.to);
  return from || to ? { from, to } : null;
}

// ── GPS-camera stamp (geo-tagged site / office photos) ───────────────────────
// The coordinates a GPS-camera app printed onto the photo. Only what's printed
// on the image — never a guess from the scene.
export async function geminiExtractGeoStamp(images: GeminiImage[]): Promise<{ lat: number; lng: number } | null> {
  const g = await geminiExtract<{ lat?: unknown; lng?: unknown }>({
    images, label: "geo",
    schema: obj({ lat: NUM, lng: NUM }),
    prompt:
      "This photo may carry a GPS-camera stamp (a banner or text printed on the image) with its location coordinates. " +
      "Return the PRINTED latitude and longitude as decimal degrees: convert degrees/minutes/seconds to decimal, and make S / W negative. " +
      "If no coordinates are printed on the image, return null for both — never guess a location from the scene, address or landmarks.",
  });
  if (!g) return null;
  const lat = n(g.lat), lng = n(g.lng);
  if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

// ── Any document — a short name for what it is (EPC "Other documents") ───────
export async function geminiNameDocument(images: GeminiImage[]): Promise<string | null> {
  const g = await geminiExtract<{ name?: unknown }>({
    images, label: "doc_name",
    schema: obj({ name: STR }),
    prompt:
      "Identify this document from a solar-loan file. name = a short title (2–6 words) for WHAT the document is, " +
      "from what is printed — e.g. 'ITR 2024-25', 'GST certificate', 'Salary slip — Aug 2026', 'Rent agreement', " +
      "'Property tax receipt', 'Electricity bill'. No personal names, ID numbers or addresses. If it can't be identified, return null.",
  });
  const name = s(g?.name);
  return name ? name.slice(0, 60) : null;
}

// ── Solar quotation details (one-photo auto-fill for the Quotation Builder) ───
export type QuotationExtract = {
  customer_name: string | null; pincode: string | null; address: string | null;
  kw: string | null; system_type: string | null; total: string | null;
  central_subsidy: string | null; module_brand: string | null;
  inverter_brand: string | null; battery: string | null;
};
export async function geminiExtractQuotation(images: GeminiImage[]): Promise<QuotationExtract | null> {
  const g = await geminiExtract<Partial<QuotationExtract>>({
    images, label: "quotation",
    schema: obj({
      customer_name: STR, pincode: STR, address: STR, kw: STR, system_type: STR,
      total: STR, central_subsidy: STR, module_brand: STR, inverter_brand: STR, battery: STR,
    }),
    prompt:
      "This image holds details for a SOLAR rooftop quotation (it may be a handwritten or typed note, a form, an electricity bill, or a screenshot). " +
      "Extract ONLY what is clearly present; if a field is not present, return null — never guess. " +
      "customer_name = the customer's full name. pincode = the 6-digit area PIN code. address = the installation address. " +
      "kw = the solar system size in kW (number only, e.g. '3'). system_type = Hybrid, On-grid, or Off-grid if stated. " +
      "total = total price in rupees (digits only, no symbols or commas). central_subsidy = central subsidy amount in rupees (digits only) if mentioned. " +
      "module_brand = solar panel/module brand. inverter_brand = inverter brand. battery = battery voltage/capacity if mentioned.",
  });
  if (!g) return null;
  const r: QuotationExtract = {
    customer_name: s(g.customer_name), pincode: s(g.pincode), address: s(g.address),
    kw: s(g.kw), system_type: s(g.system_type), total: s(g.total),
    central_subsidy: s(g.central_subsidy), module_brand: s(g.module_brand),
    inverter_brand: s(g.inverter_brand), battery: s(g.battery),
  };
  return Object.values(r).some(Boolean) ? r : null;
}

// ── Electricity bill → solar quotation (Partner Portal v2, lib/bill-quote) ────
// Units and the bill come back a MONTH each: a bi-monthly bill is halved, and a
// printed consumption history (up to 12 bills) is averaged instead of the latest.
export async function geminiExtractBillForQuote(images: GeminiImage[]): Promise<BillQuoteFields | null> {
  const g = await geminiExtract<{
    units_latest?: unknown; units_history?: unknown; period_months?: unknown; bill_amount?: unknown;
    sanctioned_load?: unknown; sanctioned_load_unit?: unknown; category?: unknown;
    consumer_name?: unknown; billing_address?: unknown; pincode?: unknown; discom?: unknown; state?: unknown; k_number?: unknown;
  }>({
    images, label: "bill_quote",
    schema: obj({
      units_latest: NUM, units_history: { type: "ARRAY", nullable: true, items: { type: "NUMBER" } },
      period_months: NUM, bill_amount: NUM, sanctioned_load: NUM, sanctioned_load_unit: STR, category: STR,
      consumer_name: STR, billing_address: STR, pincode: STR, discom: STR, state: STR, k_number: STR,
    }),
    prompt:
      "Read this Indian electricity bill. Extract ONLY what is literally printed; if a field is absent, return null — never guess or invent. " +
      "units_latest = the units (kWh) consumed in this bill's period. " +
      "units_history = the units of each past bill / month from the consumption history table if one is printed, newest first, at most 12 numbers; an empty list if no history is printed. " +
      "period_months = how many months this bill's period covers (1 for monthly, 2 for bi-monthly), from the billing period printed. " +
      "bill_amount = this bill's own amount for the period in rupees (the current bill, without arrears) as a plain number. " +
      "sanctioned_load = the sanctioned / connected / contract load as a plain number; sanctioned_load_unit = its unit as printed (kW, kVA, HP or W). " +
      "category = 'domestic' if the connection / tariff category printed is domestic or residential, 'non_domestic' if it is commercial, industrial, agricultural or any other category; null if none is printed. " +
      "consumer_name = the name the connection is in. billing_address = the consumer's address as printed. pincode = the 6-digit PIN of that address. " +
      "discom = the electricity distribution company's short name if printed (e.g. JVVNL, MSEDCL, BESCOM), else its full name. " +
      "state = the Indian state printed in the address or the company's details; null if no state is printed. " +
      "k_number = the consumer number / K number / CA number / account number.",
  });
  if (!g) return null;
  const months = Math.min(6, Math.max(1, Math.round(n(g.period_months) ?? 1)));
  const history = (Array.isArray(g.units_history) ? g.units_history : []).map(n).filter((v): v is number => v != null && v > 0).slice(0, 12);
  const latest = n(g.units_latest);
  const units = history.length >= 2 ? history.reduce((a, b) => a + b, 0) / history.length : latest ?? history[0] ?? null;
  const bill = n(g.bill_amount);
  const load = n(g.sanctioned_load);
  const unit = (s(g.sanctioned_load_unit) || "").toLowerCase();
  const kw = load == null || load <= 0 ? null : unit.includes("hp") ? load * 0.746 : !unit.includes("k") && unit.includes("w") ? load / 1000 : load;
  const cat = (s(g.category) || "").toLowerCase();
  const pin = (s(g.pincode) || "").replace(/\D/g, "").slice(0, 6);
  const addr = s(g.billing_address);
  const key = (v: string) => v.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");
  const st = key(s(g.state) || "");
  const f: BillQuoteFields = {
    units: units != null && units > 0 ? Math.round(units / months) : null,
    bill: bill != null && bill > 0 ? Math.round((bill / months) * 100) / 100 : null,
    sanctioned_kw: kw != null ? Math.round(kw * 100) / 100 : null,
    domestic: cat.includes("non") ? false : cat.includes("domestic") || cat.includes("resid") ? true : null,
    name: s(g.consumer_name),
    address: addr && pin.length === 6 && !addr.replace(/\s/g, "").includes(pin) ? `${addr} - ${pin}` : addr,
    pincode: pin.length === 6 ? pin : null,
    discom: s(g.discom),
    state: st ? INDIA_STATES.find((x) => key(x) === st || key(STATE_CODES[x]) === st) ?? null : null,
    k_number: s(g.k_number),
  };
  return Object.values(f).some((v) => v != null) ? f : null;
}
