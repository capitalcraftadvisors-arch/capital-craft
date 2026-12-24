// Customer quotations — the gozerobils builder (Sustera Ventures, flow v3). One
// record per customer in customer_quotations (0102): the form's values in `data`,
// the PCR / agreement dates beside them; RLS scopes it to the company (0139).
// Quotations (/dashboard/quotes, 19/12/2026) reads the whole records once per
// page load and keeps them current from its saves (kept here). A Simple
// quotation (epc_quotes) gets its record from the database (0164, epc_quote_id):
// its saves are noted here, and the next Quotations visit reads only those rows.
// Each record's follow-up date (follow_up_at, 0168) is its own; one made from a lead
// starts with the lead's.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";

export type CustomerDoc = "quotation" | "pcr" | "agreement";
type Dates = { created_at: string; pcr_at: string | null; agreement_at: string | null };
/** A customer's saved record; `data` = the form (Fields in CustomerApplications).
 *  epc_quote_id: a Simple quotation's record (its quotation is that epc_quotes row).
 *  follow_up_at: its follow-up date (0168). */
export type CustomerRecord<D extends object = Record<string, unknown>> = Dates & { id: string; epc_quote_id: string | null; follow_up_at: string | null; data: D };
export const CUSTOMER_COLS = "id, epc_quote_id, data, created_at, pcr_at, agreement_at, follow_up_at";

/** When a document was first made — its date on the PDF (null = not made yet). */
export const customerDocAt = (r: Dates, doc: CustomerDoc): string | null =>
  doc === "quotation" ? r.created_at : doc === "pcr" ? r.pcr_at : r.agreement_at;

/** The request a customer's document is made from (the PDF download, email and WhatsApp routes). */
export const customerDocBody = (r: CustomerRecord<object>, doc: CustomerDoc) => ({ ...r.data, doc, date: customerDocAt(r, doc) });

const text = (v: unknown) => (v == null ? "" : String(v)).trim();

/** The customer as named on the documents: title + name. */
export const customerFullName = (d: Record<string, unknown>) => `${text(d.title)} ${text(d.customer_name)}`.trim();

/** The customer's address on one line: address, city, state, PIN code — each once. */
export function customerAddressLine(d: Record<string, unknown>): string {
  let line = "";
  for (const part of [d.address, d.city, d.state, d.pincode].map(text)) {
    if (part && !line.toLowerCase().includes(part.toLowerCase())) line = line ? `${line}, ${part}` : part;
  }
  return line;
}

/** Quotations with a customer's form open: that customer's (?edit=<id>), or a new one in
 *  the Custom template (?new=custom), filled from details handed through lib/quote-prefill. */
export const customerFormHref = (id: string | null = null) => (id ? `/dashboard/quotes?edit=${id}` : "/dashboard/quotes?new=custom");

// ── The records (one read per page load) ─────────────────────────────────────
let records: { biz: string; rows: CustomerRecord<object>[] } | null = null;
const bizId = () => getBusiness()?.id ?? "";
// Simple quotations saved since the records were read (their rows to read).
const savedSimple = new Set<string>();

export function keptCustomerRecords<D extends object>(): CustomerRecord<D>[] | null {
  return records?.biz === bizId() ? (records.rows as CustomerRecord<D>[]) : null;
}
/** Quotations read or saved: the copy every page uses. */
export function keepCustomerRecords(rows: CustomerRecord<object>[]) {
  records = { biz: bizId(), rows };
}

/** A Simple quotation saved (lib/quotes): its row is read on the next visit (none kept: the whole read brings it). */
export function simpleQuoteSaved(quoteId: string) {
  if (keptCustomerRecords()) savedSimple.add(quoteId);
}
/** A Simple quotation deleted: its row went with it (on delete cascade). */
export function simpleQuoteDeleted(quoteId: string) {
  savedSimple.delete(quoteId);
  const kept = keptCustomerRecords();
  if (kept) keepCustomerRecords(kept.filter((r) => r.epc_quote_id !== quoteId));
}

/** A record's follow-up date (0168): one narrow write; the caller keeps its copy (no re-read). */
export async function saveCustomerFollowUp(id: string, at: string | null): Promise<void> {
  const { data, error } = await supabase().from("customer_quotations").update({ follow_up_at: at }).eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("Couldn't save the follow-up date.");
}

const newestFirst = (a: Dates, b: Dates) => Date.parse(b.created_at) - Date.parse(a.created_at);

/** The company's customer records, newest first: the kept copy (plus one read of the Simple
 *  quotations saved since), else one read of them all. */
export async function fetchCustomerRecords<D extends object>(): Promise<CustomerRecord<D>[]> {
  const kept = keptCustomerRecords<D>();
  const ids = [...savedSimple];
  if (kept && !ids.length) return kept;
  const q = supabase().from("customer_quotations").select(CUSTOMER_COLS);
  const { data, error } = await (kept ? q.in("epc_quote_id", ids) : q.order("created_at", { ascending: false }));
  if (error) throw error;
  ids.forEach((id) => savedSimple.delete(id));
  const read = (data ?? []) as unknown as CustomerRecord<D>[];
  const rows = kept ? [...read, ...kept.filter((r) => !read.some((x) => x.id === r.id))].sort(newestFirst) : read;
  keepCustomerRecords(rows);
  return rows;
}

/** One customer's whole record (its PDF) — the kept copy when read. */
export async function fetchCustomerRecord(id: string): Promise<CustomerRecord> {
  const kept = keptCustomerRecords<Record<string, unknown>>()?.find((r) => r.id === id);
  if (kept) return kept;
  const { data, error } = await supabase().from("customer_quotations").select(CUSTOMER_COLS).eq("id", id).maybeSingle();
  if (error || !data) throw error ?? new Error("This quotation was not found.");
  return data as unknown as CustomerRecord;
}
