// Customer applications' quotations — the gozerobils builder (Sustera Ventures).
// One record per customer in customer_quotations (0102): the form's values in
// `data`, the PCR / agreement dates beside them; RLS scopes it to the company
// (0139). Customer applications reads the whole records once per page load and
// keeps them current from its saves (kept here). The Quotations list shows them
// too (the user, 13/12/2026): from those records when read, else one narrow read
// of a few fields — never the whole form — kept like the list's own read
// (lib/quotes) and dropped on every save.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { getCached, invalidate, setCached } from "./list-cache";
import { SARVATRA, type Segment } from "./quotation-brands";

export type CustomerDoc = "quotation" | "pcr" | "agreement";
type Dates = { created_at: string; pcr_at: string | null; agreement_at: string | null };
/** A customer's saved record; `data` = the form (Fields in CustomerApplications). */
export type CustomerRecord<D extends object = Record<string, unknown>> = Dates & { id: string; data: D };
export const CUSTOMER_COLS = "id, data, created_at, pcr_at, agreement_at";

/** When a document was first made — its date on the PDF (null = not made yet). */
export const customerDocAt = (r: Dates, doc: CustomerDoc): string | null =>
  doc === "quotation" ? r.created_at : doc === "pcr" ? r.pcr_at : r.agreement_at;

/** The request a customer's document is made from (the PDF download, email and WhatsApp routes). */
export const customerDocBody = (r: CustomerRecord<object>, doc: CustomerDoc) => ({ ...r.data, doc, date: customerDocAt(r, doc) });

/** Customer applications with a form open: one customer's quotation, or a new one (id null). */
export type CustomerFormOpen = { id: string | null };
/** Its address — one use: the dashboard drops ?edit / ?new once read. */
export const customerFormHref = (id: string | null = null) => (id ? `/dashboard?s=customers&edit=${id}` : "/dashboard?s=customers&new=1");

// ── Customer applications' records (one read per page load) ──────────────────
let records: { biz: string; rows: CustomerRecord<object>[] } | null = null;
const bizId = () => getBusiness()?.id ?? "";
// The Quotations list's narrow rows (below) — per person, as lib/quotes (a login's modules decide what it reads).
const listKey = () => `customerQuotes.${bizId()}.${getBusiness()?.member?.id ?? ""}`;

export function keptCustomerRecords<D extends object>(): CustomerRecord<D>[] | null {
  return records?.biz === bizId() ? (records.rows as CustomerRecord<D>[]) : null;
}
/** Customer applications read or saved: the Quotations list follows. */
export function keepCustomerRecords(rows: CustomerRecord<object>[]) {
  records = { biz: bizId(), rows };
  invalidate(listKey());
}

// ── The Quotations list's rows ───────────────────────────────────────────────
/** A customer's quotation in Quotations (beside epc_quotes' rows): no status — `doc` is the furthest document made. */
export type CustomerQuoteRow = {
  id: string; kind: "customer"; segment: Segment; quote_no: string;
  customer_name: string; customer_mobile: string | null; kw: number | null; total: number;
  quote_date: string; created_at: string;
  created_by: null; // no per-person owner on these rows: the owner's
  doc: "Quotation" | "PCR" | "Agreement";
};

const NARROW = "id, created_at, pcr_at, agreement_at, quote_no:data->>quote_no, customer_name:data->>customer_name, " +
  "contact:data->>contact, kw:data->>kw, price:data->>price";
type Narrow = Dates & { id: string } & Partial<Record<"quote_no" | "customer_name" | "contact" | "kw" | "price", string | null>>;
const LIST_TTL = 5 * 60_000; // as lib/quotes
const LIST_MAX = 200;
const text = (v: unknown) => (v == null ? "" : String(v)).trim();

function listRow(r: Dates & { id: string }, d: Record<string, unknown>): CustomerQuoteRow {
  return {
    id: r.id, kind: "customer", segment: "residential", quote_no: text(d.quote_no),
    customer_name: text(d.customer_name), customer_mobile: text(d.contact) || null,
    kw: SARVATRA.kwOf(d.kw) || null, total: Number(d.price) || 0, // as sarvatraTerms
    quote_date: r.created_at, created_at: r.created_at, created_by: null,
    doc: r.agreement_at ? "Agreement" : r.pcr_at ? "PCR" : "Quotation",
  };
}

/** The company's customer quotations, newest first (the latest 200). */
export async function fetchCustomerQuoteRows(): Promise<CustomerQuoteRow[]> {
  const kept = keptCustomerRecords<Record<string, unknown>>();
  if (kept) return kept.slice(0, LIST_MAX).map((r) => listRow(r, r.data));
  const hit = getCached<CustomerQuoteRow[]>(listKey(), LIST_TTL);
  if (hit) return hit;
  const { data, error } = await supabase().from("customer_quotations").select(NARROW)
    .order("created_at", { ascending: false }).limit(LIST_MAX);
  if (error) throw error;
  const rows = ((data ?? []) as unknown as Narrow[]).map((r) => listRow(r, r));
  setCached(listKey(), rows);
  return rows;
}

/** One customer's whole record (its PDF) — Customer applications' copy when read. */
export async function fetchCustomerRecord(id: string): Promise<CustomerRecord> {
  const kept = keptCustomerRecords<Record<string, unknown>>()?.find((r) => r.id === id);
  if (kept) return kept;
  const { data, error } = await supabase().from("customer_quotations").select(CUSTOMER_COLS).eq("id", id).maybeSingle();
  if (error || !data) throw error ?? new Error("This quotation was not found.");
  return data as unknown as CustomerRecord;
}
