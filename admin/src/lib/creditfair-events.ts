// Credit Fair · reading the webhook events of one loan (creditfair_webhook_events,
// 0165 + 0167) for the Credit Fair box on the loan profile: what each says, the
// box's summary (status, links, amounts) and the team's pre-filled suggestions.
// Pure: safe in the browser and on the server; no reads.
//
// Safe facts (status, links, ready-for-disbursement time, UTR, comment, NACH / VKYC /
// agreement status) are applied in the database by 0167 creditfair_apply_event, only
// when creditfair_settings.auto_apply is on. cfSummary reads the row and then every
// event with the SAME rules, so the box is right whether they were applied or not.
// Decisions (approved amount, tenure, EMI, ROI, NTC, disbursed amount, rejection,
// documents asked, abort, co-applicant, offers) are never applied: cfSuggestions turns
// them into pre-filled buttons the team confirms through the existing forms, which
// keep the Pendings maker-checker.
//
// CF_STATUS_RANK / CF_NACH_RANK / CF_VKYC_RANK and cfCleanLinks are copies of 0167's
// SQL helpers; lib/__tests__/creditfair-0167.test.ts keeps them equal.

import type { CfAppRow, CfLinkKey, CfLinks } from "./creditfair-steps";
import type { LoanLenderRow } from "./loan-lenders";
import { localIsoDate } from "./dates";
import { fmtRupees } from "./money";

export const CF_EVENT_COLS = "id, env, received_at, last_received_at, times_received, type, status, application_no, unique_id_number, payload, processed_at, apply_note, cf_app_id";

export type CfEventRow = { id: number; env: string; received_at: string; last_received_at: string; times_received: number;
  type: string | null; status: string | null; application_no: string | null; unique_id_number: string | null;
  payload: unknown; processed_at: string | null; apply_note: string | null; cf_app_id: number | null };

export type CfEventKind = "progress" | "approved" | "docs" | "rfd" | "disbursed" | "utr" | "rejected" | "aborted" | "ntc" | "da"
  | "offers" | "coapp" | "comment" | "doc_verified" | "nach" | "vkyc" | "agreement" | "other";

/** One event: `at` the latest time it came, `firstAt` the first. */
export type CfEvent = { id: number; at: string; firstAt: string; type: string; status: string; kind: CfEventKind;
  data: Record<string, unknown>; applied: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const norm = (v: unknown): string => text(v).toLowerCase();
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const pos = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};
const firstText = (...vs: unknown[]): string | null => vs.map(text).find(Boolean) ?? null;

// Application-Webhook statuses (and a type left out) → what the event is.
const APP_KIND: Record<string, CfEventKind> = {
  "form completed": "progress", "in-process": "progress", "in process": "progress", "waiting for decision": "progress",
  "pre approved": "progress", "nach registered": "progress",
  "disbursment checklist done": "progress", "disbursement checklist done": "progress", "disbursement query": "progress", closed: "progress",
  // "approved" is Credit Fair's hard (final) approval; "cf approved" a soft one (their answer,
  // 25/12/2026): the status only, never the team's approval.
  approved: "approved", "cf approved": "progress",
  "waiting for documents": "docs", "ready for disbursement": "rfd", disbursed: "disbursed", utr: "utr",
  rejected: "rejected", aborted: "aborted", ntc: "ntc",
  "merchant-comment": "comment", "add-co-applicant": "coapp", "table-of-offers-webhook": "offers", "document-verified": "doc_verified",
};

function kindOf(type: string, status: string): CfEventKind {
  switch (type) {
    case "application-webhook":
    case "": return APP_KIND[status] ?? "other";
    case "decision-webhook": return status === "ntc" ? "ntc" : "other";
    case "da-confirmation-webhook": return "da";
    case "nach-webhook": return "nach";
    case "vkyc-webhook": return "vkyc";
    case "loan-agreement-signing-webhook": return "agreement";
    default: return "other";
  }
}

// 0167's notes for an event applied (or looked at and left, as older or a decision).
const APPLIED_NOTES: ReadonlySet<string> = new Set(["applied", "decision", "older"]);

/** One stored event read: type / status lower-cased and trimmed; data = payload.data object or {}. */
export function cfEventOf(row: CfEventRow): CfEvent {
  const payload = isObj(row.payload) ? row.payload : null;
  const type = norm(row.type ?? payload?.type);
  const status = norm(row.status ?? payload?.status);
  return {
    id: row.id, at: row.last_received_at, firstAt: row.received_at, type, status, kind: kindOf(type, status),
    data: payload && isObj(payload.data) ? payload.data : {},
    applied: row.processed_at != null && APPLIED_NOTES.has(row.apply_note ?? ""),
  };
}

// An id as a PostgREST filter value: the characters an id has, double-quoted.
const filterValue = (v: unknown) => {
  const s = text(v).replace(/[^A-Za-z0-9_.:/-]+/g, "").slice(0, 64);
  return s ? `"${s}"` : null;
};

/** PostgREST or-filter for one row's events (values quoted, cleaned; the caller adds
 *  .eq("env", row.env)), by 0167 creditfair_find_app's rule: once the row has Credit Fair's
 *  number, the events naming it, and those naming no application that are linked to the row
 *  (cf_app_id) or carry our uniqueIdNumber; never one naming another application (an earlier
 *  application of the same customer, or a UAT id used again). Before the number: the events
 *  linked to the row, and those with our uniqueIdNumber naming no application. */
export function cfEventFilter(row: Pick<CfAppRow, "id" | "application_no" | "unique_customer_id">): string {
  const app = filterValue(row.application_no), uid = filterValue(row.unique_customer_id);
  const linked = `cf_app_id.eq.${Math.trunc(Number(row.id)) || 0}`;
  const ours = uid ? `unique_id_number.eq.${uid}` : null;
  if (app) return `application_no.eq.${app},and(application_no.is.null,${ours ? `or(${linked},${ours})` : linked})`;
  return [linked, ...(ours ? [`and(${ours},application_no.is.null)`] : [])].join(",");
}

// ── Ranks (never backwards): = 0170 creditfair_status_rank, 0167 _nach_rank / _vkyc_rank ──

export const CF_STATUS_RANK: Readonly<Record<string, number>> = {
  "form completed": 10, "in-process": 20, "in process": 20, "waiting for documents": 30, "waiting for decision": 40,
  "pre approved": 50, "cf approved": 60, approved: 70, "nach registered": 75,
  "disbursment checklist done": 77, "disbursement checklist done": 77, "disbursement query": 77, "ready for disbursement": 80,
  disbursed: 90, closed: 95, rejected: 100, aborted: 100,
};
export const CF_NACH_RANK: Readonly<Record<string, number>> = {
  pending: 1, submitted: 1, acknowledged: 2, accepted: 3, active: 4, inactive: 5, rejected: 5, failed: 5, expired: 5,
};
export const CF_VKYC_RANK: Readonly<Record<string, number>> = { completed: 1, approved: 2, rejected: 2 };

const rankIn = (ranks: Readonly<Record<string, number>>, s: unknown): number | null => ranks[norm(s)] ?? null;

export function cfStatusRank(s: unknown): number | null {
  return rankIn(CF_STATUS_RANK, s);
}

/** `next` moves the status on from `current`: it has a rank, at least current's (an unknown current always moves). */
export function cfAdvance(current: unknown, next: unknown): boolean {
  const n = cfStatusRank(next);
  return n != null && n >= (cfStatusRank(current) ?? 0);
}

// A NACH / VKYC status moves on to one of the same or a higher rank (an unknown one is 0).
const advances = (ranks: Readonly<Record<string, number>>, current: unknown, next: unknown) =>
  (rankIn(ranks, next) ?? 0) >= (rankIn(ranks, current) ?? 0);

// ── Words ───────────────────────────────────────────────────────────

const CF_STATUS_LABEL: Record<string, string> = {
  "form completed": "Form completed", "in-process": "In process", "in process": "In process",
  "waiting for documents": "Waiting for documents", "waiting for decision": "Waiting for decision",
  "pre approved": "Pre-approved", "cf approved": "Soft approved", approved: "Approved", "nach registered": "E-NACH registered",
  "disbursment checklist done": "Disbursement checklist done", "disbursement checklist done": "Disbursement checklist done",
  "disbursement query": "Disbursement query", "ready for disbursement": "Ready for disbursement", disbursed: "Disbursed", closed: "Closed", utr: "UTR received", rejected: "Rejected",
  aborted: "Aborted", ntc: "New to credit", "merchant-comment": "Comment", "add-co-applicant": "Co-applicant asked",
  "table-of-offers-webhook": "New offers", "document-verified": "Document checked",
};
const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** A Credit Fair status in words: CF_STATUS_LABEL, else the words with a capital first letter ("—" when none). */
export function cfStatusLabel(s: unknown): string {
  const k = norm(s);
  if (!k) return "—";
  return CF_STATUS_LABEL[k] ?? sentence(k.replace(/[-_]+/g, " ").replace(/\s+/g, " "));
}

export const CF_LINK_LABEL: Record<CfLinkKey, string> = {
  esign: "E-sign", enach: "E-NACH", vkyc: "VKYC", bank_statement: "Bank statement", account_aggregator: "Account aggregator",
};
const LINK_KEYS = Object.keys(CF_LINK_LABEL) as CfLinkKey[];

/** The links kept: the five known keys, http(s) only, at most 2000 characters (= 0167 creditfair_clean_links). */
export function cfCleanLinks(v: unknown): CfLinks {
  const out: CfLinks = {};
  if (!isObj(v)) return out;
  for (const k of LINK_KEYS) {
    const s = typeof v[k] === "string" ? (v[k] as string).trim() : "";
    if (/^https?:\/\/\S+$/i.test(s) && s.length <= 2000) out[k] = s;
  }
  return out;
}

// The links an event's data carries, under 0167's names.
const linksOf = (d: Record<string, unknown>): CfLinks => cfCleanLinks({
  esign: d.esign, enach: d.enach, vkyc: d.vkyc ?? d.vkyc_link ?? d.vkycLink,
  bank_statement: d.bank_statement_link, account_aggregator: d.account_aggregator_link,
});

const DOC_LABEL: Record<string, string> = {
  pan: "PAN card", pan_card: "PAN card", aadhar_card: "Aadhaar card", aadhaar_card: "Aadhaar card", aadhar: "Aadhaar card",
  aadhaar: "Aadhaar card", aadhar_xml: "Aadhaar XML", bank_statement: "Bank statement", electricity_bill: "Electricity bill",
  applicant_photo: "Applicant photo", applicant_aadhaar_front: "Aadhaar (front)", applicant_aadhaar_back: "Aadhaar (back)",
  co_applicant_pan: "Co-applicant PAN card", co_applicant_aadhaar_front: "Co-applicant Aadhaar (front)",
  co_applicant_aadhaar_back: "Co-applicant Aadhaar (back)", co_applicant_photo: "Co-applicant photo",
  co_applicant_bank_statement_3: "Co-applicant bank statement", co_applicant_itr: "Co-applicant ITR", co_applicant_gst: "Co-applicant GST",
  solar_quotation: "Quotation", advance_payment_receipt: "Advance receipt", itr: "ITR", salary_slip: "Salary slip",
  gst_certificate: "GST certificate", rent_agreement: "Rent agreement", sale_deed: "Sale deed", passbook: "Passbook",
  passport: "Passport", security_cheque: "Security cheque", enach: "E-NACH", oth: "Other document",
};

/** A Credit Fair document name in words: BANK_STATEMENT → "Bank statement", pan_card → "PAN card". */
export function cfDocLabel(name: string): string {
  const k = norm(name).replace(/[\s-]+/g, "_");
  return DOC_LABEL[k] ?? sentence(k.replace(/_+/g, " ").trim());
}

/** The documents Credit Fair asks for: a list of names, a sentence, or none. Takes the event's
 *  data (its `docs`) or the docs value itself. */
export function cfDocsRequested(data: unknown): string[] {
  const docs = isObj(data) ? data.docs : data;
  if (Array.isArray(docs)) return docs.map(text).filter(Boolean).map(cfDocLabel);
  const s = text(docs);
  return s ? [sentence(s)] : [];
}

const months = (v: unknown) => (pos(v) == null ? null : `${pos(v)} months`);
const rupees = (v: unknown) => (num(v) == null ? null : fmtRupees(num(v)));
const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ") || null;

/** What the event is, in a few words. */
export function cfEventLabel(ev: CfEvent): string {
  switch (ev.kind) {
    case "nach": return `E-NACH ${cfStatusLabel(ev.status).toLowerCase()}`;
    case "vkyc": return `VKYC ${cfStatusLabel(ev.status).toLowerCase()}`;
    case "agreement": return `Loan agreement ${cfStatusLabel(ev.status).toLowerCase()}`;
    case "da": return ev.status === "pending" ? "DA confirmation asked" : `DA confirmation ${cfStatusLabel(ev.status).toLowerCase()}`;
    case "docs": return "Documents asked";
    case "other": return ev.status ? cfStatusLabel(ev.status) : cfStatusLabel(ev.type);
    default: return cfStatusLabel(ev.status);
  }
}

/** The event's details worth a line (amounts, documents, reason, comment), or null. */
export function cfEventDetail(ev: CfEvent): string | null {
  const d = ev.data;
  switch (ev.kind) {
    case "approved": return joined(rupees(d.approved_amount), months(d.tenure));
    case "da": return joined(rupees(d.loanSanctionedAmount), months(d.tenure),
      pos(d.installmentAmount) == null ? null : `EMI ${fmtRupees(pos(d.installmentAmount))}`,
      num(d.interestRate) == null ? null : `${num(d.interestRate)}% flat`);
    case "rfd":
    case "disbursed":
    case "utr": return joined(rupees(d.approved_amount) && `Approved ${rupees(d.approved_amount)}`,
      rupees(d.disbursed_amount) && `Disbursed ${rupees(d.disbursed_amount)}`, text(d.utr) ? `UTR ${text(d.utr)}` : null);
    case "progress": return ev.status === "cf approved" ? joined(rupees(d.approved_amount), months(d.tenure)) : null;
    case "docs": return cfDocsRequested(d).join(", ") || null;
    case "rejected": return firstText(d.reason, d.message);
    case "comment": return firstText(d.merchant_comment);
    case "coapp": return firstText(d.comment, d.reason);
    case "doc_verified": return joined(text(d.doc_type) ? cfDocLabel(text(d.doc_type)) : null, text(d.doc_status) ? sentence(norm(d.doc_status)) : null, firstText(d.reason));
    case "offers": {
      const n = cfOffersOf(d).length;
      return n ? `${n} ${n === 1 ? "offer" : "offers"}` : null;
    }
    case "vkyc": return text(d.applicantType) === "2" ? "Co-applicant" : null;
    case "other": return firstText(d.message);
    default: return null;
  }
}

// ── Offers ──────────────────────────────────────────────────────────

export type CfOffer = { id: string; tenureMonths: number | null; interestRate: number | null; emi: number | null;
  totalPayable: number | null; eligibleAmount: number | null; fee: { type: string; value: number } | null;
  advance: { type: string; value: number } | null; processingFee: number | null; frequency: string | null };

/** An offer id the routes take (CF_ACTION offer: letters, digits, _ and -). */
const OFFER_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const charge = (v: unknown) => (isObj(v) && text(v.type) && num(v.value) != null ? { type: text(v.type), value: num(v.value) as number } : null);

function offerOf(o: Record<string, unknown>): CfOffer | null {
  const id = text(o.id ?? o.offer_id);
  if (!OFFER_ID_RE.test(id)) return null;
  return {
    id, tenureMonths: pos(o.tenure), interestRate: num(o.interest_rate ?? o.roi), emi: pos(o.emi_amount ?? o.emi),
    totalPayable: pos(o.total_payable), eligibleAmount: pos(o.eligible_amount), fee: charge(o.fee), advance: charge(o.advance),
    processingFee: num(o.processing_fee), frequency: text(o.payment_frequency) || null,
  };
}

/** The offers in a Get Offers reply (an array), or in a table-of-offers event's data ({offers: [...]}). */
export function cfOffersOf(data: unknown): CfOffer[] {
  const list = Array.isArray(data) ? data
    : isObj(data) && Array.isArray(data.offers) ? data.offers
    : isObj(data) && Array.isArray(data.data) ? data.data
    : isObj(data) && isObj(data.data) && Array.isArray(data.data.offers) ? data.data.offers
    : [];
  return list.filter(isObj).map(offerOf).filter((o): o is CfOffer => o !== null);
}

/** The offer to pick first: the one whose tenure (months) is the loan's tenure in years × 12; none
 *  when no offer, or more than one, has it (the team picks). */
export function cfDefaultOffer(offers: readonly CfOffer[], tenureYears: unknown): string | null {
  const years = num(tenureYears);
  if (years == null || years <= 0) return null;
  const hits = offers.filter((o) => o.tenureMonths === Math.round(years * 12));
  return hits.length === 1 ? hits[0].id : null;
}

// ── Products ────────────────────────────────────────────────────────

/** Capital Craft's Credit Fair products (given by Credit Fair on 25/12/2026): Create Customer's
 *  productName is the product id, and offerId the product's offer for the tenure in months. */
export const CF_PRODUCTS = {
  residential: { id: "264", label: "Residential Plans", offers: { 24: "45511", 36: "45512", 48: "45513", 60: "45514" } },
  commercial: { id: "265", label: "Commercial Plans", offers: { 24: "45515", 36: "45516", 48: "45517", 60: "45518" } },
} as const;
export type CfProduct = keyof typeof CF_PRODUCTS;

const CF_PRODUCT_KEYS = Object.keys(CF_PRODUCTS) as CfProduct[];
const productOffers = (p: CfProduct): [number, string][] =>
  Object.entries(CF_PRODUCTS[p].offers).map(([months, id]) => [Number(months), id]);

/** The loan's product: Residential for a residential plant, Commercial for any other use
 *  (commercial, industrial, mixed); none while the use is empty. */
export function cfProductOf(plantUseType: unknown): CfProduct | null {
  const use = text(plantUseType).toLowerCase();
  return !use ? null : use === "residential" ? "residential" : "commercial";
}

/** The product an offer id belongs to; none when it isn't one of CF_PRODUCTS' offers. */
export function cfOfferProduct(offerId: unknown): CfProduct | null {
  const id = text(offerId);
  return CF_PRODUCT_KEYS.find((p) => productOffers(p).some(([, o]) => o === id)) ?? null;
}

/** Create Customer's productName: the product id of the offer, else of the loan's product. */
export function cfProductId(offerId: unknown, plantUseType: unknown): string | null {
  const p = cfOfferProduct(offerId) ?? cfProductOf(plantUseType);
  return p ? CF_PRODUCTS[p].id : null;
}

/** The offers to pick from for a loan: Credit Fair's own (Get Offers) of the loan's product. All of
 *  Credit Fair's when the product isn't known or none of them is in CF_PRODUCTS; the product's
 *  offers from CF_PRODUCTS (tenure only) when Credit Fair gave none of the product's. */
export function cfOffersFor(offers: readonly CfOffer[], plantUseType: unknown): CfOffer[] {
  const p = cfProductOf(plantUseType);
  if (!p) return [...offers];
  const mine = offers.filter((o) => cfOfferProduct(o.id) === p);
  if (mine.length) return mine;
  if (offers.length && !offers.some((o) => cfOfferProduct(o.id))) return [...offers];
  return productOffers(p).map(([tenureMonths, id]) => ({
    id, tenureMonths, interestRate: null, emi: null, totalPayable: null, eligibleAmount: null,
    fee: null, advance: null, processingFee: null, frequency: null,
  }));
}

// ── Fetch Loan Status (Refresh) ─────────────────────────────────────

export type CfLoanStatus = { status: string | null; type: string | null; links: CfLinks; approvedAmount: number | null;
  disbursedAmount: number | null; docs: string[] };

/** A fetch-loan-status reply, either shape ({status, data:{docs}} or {returnCode, applicationNo, status,
 *  type, data:{esign, enach, approved_amount, disbursed_amount}}). */
export function cfLoanStatusOf(data: unknown): CfLoanStatus {
  const o = isObj(data) ? data : {};
  const d = isObj(o.data) ? o.data : {};
  return {
    status: norm(o.status) || null, type: text(o.type) || null, links: linksOf(d),
    approvedAmount: pos(d.approved_amount), disbursedAmount: pos(d.disbursed_amount), docs: cfDocsRequested(d),
  };
}

// ── The box's summary ───────────────────────────────────────────────

export type CfSummary = { applicationNo: string | null; status: string | null; statusAt: string | null; links: CfLinks;
  utr: string | null; approvedAmount: number | null; disbursedAmount: number | null; tenureMonths: number | null;
  /** Credit Fair's newest amount, a soft approval's too: a DA is never above it (lib/creditfair-requests cfDaBase). */
  limitAmount: number | null;
  rfdAt: string | null; nach: string | null; vkyc: string | null; agreement: string | null;
  comment: { text: string; at: string } | null };

const byId = (events: readonly CfEvent[]) => [...events].sort((a, b) => a.id - b.id);

/** An amount with `status` is past Credit Fair's hard approval: that status is "approved" or later;
 *  a status without a rank (utr, ntc, a comment) goes by the status reached so far. */
const hardApprovedAt = (status: unknown, reached: unknown) =>
  (cfStatusRank(status) ?? cfStatusRank(reached) ?? 0) >= CF_STATUS_RANK.approved;

/** The box's view: the row, then each event in id order (same rules as 0167: a status never goes
 *  backwards, links merge), then a Refresh reply. Amounts come from the events (never stored on the loan). */
export function cfSummary(row: CfAppRow | null, events: readonly CfEvent[], refreshed?: CfLoanStatus | null): CfSummary {
  const s: CfSummary = {
    applicationNo: row?.application_no ?? null,
    status: norm(row?.last_status) || null,
    statusAt: row?.last_status_at ?? null,
    links: cfCleanLinks(row?.links),
    utr: row?.utr ?? null,
    approvedAmount: null, disbursedAmount: null, tenureMonths: null, limitAmount: null,
    rfdAt: row?.rfd_at ?? null,
    nach: row?.nach_status ?? null, vkyc: row?.vkyc_status ?? null, agreement: row?.agreement_status ?? null,
    comment: row?.merchant_comment ? { text: row.merchant_comment, at: row.merchant_comment_at ?? row.updated_at } : null,
  };
  for (const ev of byId(events)) {
    const d = ev.data;
    if ((ev.type === "application-webhook" || ev.type === "") && cfAdvance(s.status, ev.status)) {
      s.status = ev.status;
      s.statusAt = ev.at;
    }
    Object.assign(s.links, linksOf(d));
    if (ev.status === "ready for disbursement") s.rfdAt = s.rfdAt ?? ev.firstAt;
    if (ev.status === "utr" && text(d.utr)) s.utr = text(d.utr).slice(0, 64);
    if (ev.status === "merchant-comment" && text(d.merchant_comment)) s.comment = { text: text(d.merchant_comment).slice(0, 1000), at: ev.at };
    if (ev.type === "nach-webhook" && ev.status && advances(CF_NACH_RANK, s.nach, ev.status)) s.nach = ev.status;
    if (ev.type === "vkyc-webhook" && ev.status && advances(CF_VKYC_RANK, s.vkyc, ev.status)) s.vkyc = ev.status;
    if (ev.type === "loan-agreement-signing-webhook" && ev.status) s.agreement = ev.status;
    // Amounts: the newest event that names one. Shown as approved only from Credit Fair's hard
    // approval on (a DA, or "approved" or later); a soft one's ("cf approved") is still the DA's limit.
    const amount = ev.kind === "da" ? pos(d.loanSanctionedAmount) : pos(d.approved_amount);
    if (amount != null) {
      s.limitAmount = amount;
      if (ev.kind === "da" || hardApprovedAt(ev.status, s.status)) s.approvedAmount = amount;
    }
    const tenure = ev.kind === "da" || ev.kind === "approved" ? pos(d.tenure) : null;
    if (tenure != null) s.tenureMonths = tenure;
    if ((ev.kind === "disbursed" || ev.kind === "utr") && pos(d.disbursed_amount) != null) s.disbursedAmount = pos(d.disbursed_amount);
  }
  if (refreshed) {
    if (refreshed.status && cfAdvance(s.status, refreshed.status)) {
      if (refreshed.status !== s.status) s.statusAt = row?.last_refreshed_at ?? s.statusAt;
      s.status = refreshed.status;
    }
    Object.assign(s.links, cfCleanLinks(refreshed.links));
    if (refreshed.approvedAmount != null) {
      s.limitAmount = refreshed.approvedAmount;
      if (hardApprovedAt(refreshed.status, s.status)) s.approvedAmount = refreshed.approvedAmount;
    }
    if (refreshed.disbursedAmount != null) s.disbursedAmount = refreshed.disbursedAmount;
  }
  return s;
}

// ── Suggestions for the team ────────────────────────────────────────

export type CfSuggestion =
  | { kind: "approval"; eventId: number; at: string; amount: number | null; tenureMonths: number | null; emi: number | null;
      roi: number | null; ntc: boolean; date: string }
  | { kind: "reject"; eventId: number; at: string; reason: string; aborted: boolean }
  | { kind: "first_disbursement"; eventId: number; at: string; amount: number; date: string }
  | { kind: "hold"; eventId: number; at: string; docs: string[] }
  | { kind: "coapp"; eventId: number; at: string }
  | { kind: "offers"; eventId: number; at: string; offers: CfOffer[] }
  | { kind: "tick"; eventId: number; at: string; key: "vkyc" | "nach" | "loan_agreement" };

// The loan statuses from approval on.
const APPROVED_ON: ReadonlySet<string> = new Set(["approved", "rfd", "sent_to_nbfc", "disbursed"]);

// The My Day reminder an event ticks (0167 creditfair_apply_event does it when applying).
function tickOf(ev: CfEvent): "vkyc" | "nach" | "loan_agreement" | null {
  if (ev.kind === "vkyc" && (ev.status === "completed" || ev.status === "approved") && (text(ev.data.applicantType) || "1") === "1") return "vkyc";
  if ((ev.kind === "nach" && (ev.status === "active" || ev.status === "accepted")) || (ev.kind === "progress" && ev.status === "nach registered")) return "nach";
  if (ev.kind === "agreement" && ev.status === "completed") return "loan_agreement";
  return null;
}

/** The buttons the box shows on its update lines (newest event of each kind; one suggestion per
 *  kind, ticks one per reminder): Fill approval, Mark rejected, Fill 1st disbursement, Put on hold,
 *  Send co-applicant, Change offer, Tick in My Day. Each is hidden once the team has acted. */
export function cfSuggestions(
  events: readonly CfEvent[],
  ctx: { loan: Record<string, any>; lender: LoanLenderRow | undefined; hasCoapp: boolean; summary: CfSummary },
): CfSuggestion[] {
  const evs = byId(events);
  const newest = (...kinds: CfEventKind[]) => {
    for (let i = evs.length - 1; i >= 0; i--) if (kinds.includes(evs[i].kind)) return evs[i];
    return null;
  };
  const later = (ev: CfEvent, ...kinds: CfEventKind[]) => evs.some((e) => e.id > ev.id && kinds.includes(e.kind));
  const { loan, lender } = ctx;
  const decided = !!(lender?.approved_at || lender?.rejected_at);
  const status = String(loan.status ?? "");
  const out: CfSuggestion[] = [];

  // Approval: the newest approved, DA and NTC events together.
  const a = newest("approved"), da = newest("da"), ntc = newest("ntc");
  if ((a || da) && loan.approval_details_filled !== true && !decided) {
    const top = [a, da, ntc].filter((e): e is CfEvent => !!e).sort((x, y) => y.id - x.id)[0];
    out.push({
      kind: "approval", eventId: top.id, at: top.at,
      amount: pos(da?.data.loanSanctionedAmount) ?? pos(a?.data.approved_amount),
      tenureMonths: pos(da?.data.tenure) ?? pos(a?.data.tenure),
      emi: pos(da?.data.installmentAmount), roi: num(da?.data.interestRate), ntc: !!ntc, date: localIsoDate(top.firstAt),
    });
  }

  // Rejected or aborted (never aborted_at: the team marks it rejected).
  const r = newest("rejected", "aborted");
  if (r && !decided) {
    const aborted = r.kind === "aborted";
    out.push({ kind: "reject", eventId: r.id, at: r.at, aborted,
      reason: aborted ? "Aborted at Credit Fair" : firstText(r.data.reason, r.data.message) ?? "Rejected by Credit Fair" });
  }

  // 1st disbursement: the newest disbursed / UTR event with an amount.
  const f = [...evs].reverse().find((e) => (e.kind === "disbursed" || e.kind === "utr") && pos(e.data.disbursed_amount) != null);
  if (f && loan.first_disbursement_amount == null && APPROVED_ON.has(status)) {
    out.push({ kind: "first_disbursement", eventId: f.id, at: f.at, amount: pos(f.data.disbursed_amount) as number, date: localIsoDate(f.firstAt) });
  }

  // Documents asked: until Credit Fair moves on.
  const h = newest("docs");
  if (h && status !== "on_hold" && !APPROVED_ON.has(status) && !later(h, "progress", "approved")) {
    out.push({ kind: "hold", eventId: h.id, at: h.at, docs: cfDocsRequested(h.data) });
  }

  // A co-applicant asked: the team adds one in the form first (the line stays in the list).
  const c = newest("coapp");
  if (c && ctx.hasCoapp && !later(c, "approved")) out.push({ kind: "coapp", eventId: c.id, at: c.at });

  // New offers.
  const o = [...evs].reverse().find((e) => e.kind === "offers" && cfOffersOf(e.data).length > 0);
  if (o && !later(o, "approved")) out.push({ kind: "offers", eventId: o.id, at: o.at, offers: cfOffersOf(o.data) });

  // My Day ticks not applied by the database (auto-apply off): one per reminder, the newest.
  const ticks = new Map<"vkyc" | "nach" | "loan_agreement", CfEvent>();
  const done = new Set<string>();
  for (const e of evs) {
    const key = tickOf(e);
    if (!key) continue;
    if (e.applied) done.add(key);
    else ticks.set(key, e);
  }
  ticks.forEach((e, key) => { if (!done.has(key)) out.push({ kind: "tick", eventId: e.id, at: e.at, key }); });
  return out;
}

/** The approval form's pre-fill from an approval suggestion (tenure months → years, 2 places). */
export function cfApprovalPrefill(s: Extract<CfSuggestion, { kind: "approval" }>): {
  approved_loan_amount: number | null; approved_tenure_years: number | null; approved_emi: number | null;
  roi: number | null; approval_date: string; credit_ntc: boolean } {
  return {
    approved_loan_amount: s.amount,
    approved_tenure_years: s.tenureMonths == null ? null : Math.round((s.tenureMonths / 12) * 100) / 100,
    approved_emi: s.emi,
    roi: s.roi,
    approval_date: s.date,
    credit_ntc: s.ntc,
  };
}
