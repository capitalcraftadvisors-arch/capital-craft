// Saved quotations in the partner portal (epc_quotes, 0118) — the list, one
// quotation, save / delete, and the PDF download. kind 'custom' (0146) = one made
// in the EPC's own template: its form is kept (payload.custom) so it opens again. RLS scopes every read to the
// caller's own company. The list is one narrow read (no payload), kept for a
// few minutes in the tab (list-cache) and dropped on every save / delete.

import { supabase } from "./supabase";
import { getBusiness, authHeaders } from "./auth";
import { getCached, invalidate, setCached } from "./list-cache";
import { quoteTotals, type QuoteDoc } from "./quote-calc";
import type { Segment } from "./quotation-brands";
import { saveDownload } from "./storage";
import { simpleQuoteDeleted, simpleQuoteSaved } from "./customer-quotes";

export type QuoteStatus = "draft" | "sent" | "accepted" | "declined";
export const QUOTE_STATUSES: QuoteStatus[] = ["draft", "sent", "accepted", "declined"];
export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = { draft: "Draft", sent: "Sent", accepted: "Approved", declined: "Declined" };
export const QUOTE_STATUS_PILL: Record<QuoteStatus, string> = {
  draft: "bg-grey-chip text-[#475569]", sent: "bg-navy-tint text-navy",
  accepted: "bg-cc-tint text-cc-green", declined: "bg-red-50 text-red-700",
};

export type QuoteKind = "standard" | "custom";
export type QuoteRow = {
  id: string; kind: QuoteKind; quote_no: string; status: QuoteStatus; segment: Segment;
  customer_name: string; customer_mobile: string | null; kw: number | null;
  quote_date: string; valid_till: string | null; total: number; net: number | null; created_at: string;
  created_by: { name: string } | null;   // the staff member (0119); null = the owner
  created_by_member: string | null;
};
const LIST_COLS = "id, kind, quote_no, status, segment, customer_name, customer_mobile, kw, quote_date, valid_till, total, net, created_at, created_by_member, " +
  "created_by:epc_members!epc_quotes_created_by_member_fk(name)";
// Per person (a staff login sees its own set — RLS), so the cache key carries the member too.
const listKey = () => `quotes.${getBusiness()?.id ?? ""}.${getBusiness()?.member?.id ?? ""}`;
const LIST_TTL = 5 * 60_000;
// The embedded creator comes back as an object or a one-item list.
type Raw = Omit<QuoteRow, "created_by"> & { created_by: { name: string } | { name: string }[] | null };
const row = (r: Raw): QuoteRow => ({ ...r, created_by: Array.isArray(r.created_by) ? r.created_by[0] ?? null : r.created_by });

/** The list as this tab keeps it, with no read (null = not kept). */
export const cachedQuotes = () => getCached<QuoteRow[]>(listKey(), LIST_TTL);

/** The company's quotations, newest first (the latest 200). */
export async function fetchQuotes(): Promise<QuoteRow[]> {
  const hit = cachedQuotes();
  if (hit) return hit;
  const { data, error } = await supabase().from("epc_quotes").select(LIST_COLS).order("created_at", { ascending: false }).limit(200);
  if (error) throw error;
  const rows = ((data ?? []) as unknown as Raw[]).map(row);
  setCached(listKey(), rows);
  return rows;
}

export async function fetchQuote(id: string): Promise<{ row: QuoteRow; doc: QuoteDoc }> {
  const { data, error } = await supabase().from("epc_quotes").select(`${LIST_COLS}, payload`).eq("id", id).maybeSingle();
  if (error || !data) throw error ?? new Error("This quotation was not found.");
  const { payload, ...rest } = data as unknown as Raw & { payload: QuoteDoc };
  return { row: row(rest), doc: payload };
}

/** Saves a quotation (a new one gets its number from the series) → the saved row.
 *  leadId: a new one made from that lead (flow v3: the database moves the lead to Quotations, 0164). */
export async function saveQuote(id: string | null, doc: QuoteDoc, status: QuoteStatus, epcState: string, leadId: string | null = null): Promise<QuoteRow> {
  const t = quoteTotals(doc, epcState);
  const cols = {
    status, segment: doc.segment, customer_name: doc.customer.name.trim(), customer_mobile: doc.customer.mobile || null,
    kw: doc.kw || null, quote_date: doc.date, valid_till: doc.valid_till || null,
    total: t.total, net: doc.segment === "residential" && t.eligible ? t.net : null,
    payload: doc, updated_at: new Date().toISOString(),
  };
  const q = id
    ? supabase().from("epc_quotes").update(cols).eq("id", id).select(LIST_COLS).single()
    : supabase().from("epc_quotes").insert({ ...cols, lead_id: leadId ?? undefined }).select(LIST_COLS).single();
  const { data, error } = await q;
  if (error) throw error;
  invalidate(listKey());
  const saved = row(data as unknown as Raw);
  simpleQuoteSaved(saved.id); // flow v3: its Quotations row follows
  return saved;
}

/** A custom-template quotation as saved: its form as it was, the request its PDF is made from, and the customer. */
export type CustomQuote = {
  state: { f: Record<string, unknown>; cells?: Record<string, string> };
  body: Record<string, unknown>;
  customer: { name: string; mobile: string; address: string };
};
/** The custom-template part of a saved quotation's payload (null = a standard quotation). */
export const customOf = (payload: unknown): CustomQuote | null =>
  payload && typeof payload === "object" && "custom" in payload ? (payload as { custom: CustomQuote }).custom : null;

/** Saves a custom-template quotation (a new one: its own serial no., else the next of the series) → the saved row. */
export async function saveCustomQuote(id: string | null, q: { segment: Segment; quote_no: string; kw: number; total: number; custom: CustomQuote }): Promise<QuoteRow> {
  const cols = {
    kind: "custom", segment: q.segment, customer_name: q.custom.customer.name.trim(), customer_mobile: q.custom.customer.mobile || null,
    kw: q.kw || null, total: Math.round(q.total * 100) / 100, net: null, payload: { custom: q.custom }, updated_at: new Date().toISOString(),
    ...(q.quote_no.trim() ? { quote_no: q.quote_no.trim() } : {}),
  };
  const { data, error } = await (id
    ? supabase().from("epc_quotes").update(cols).eq("id", id).select(LIST_COLS).single()
    : supabase().from("epc_quotes").insert(cols).select(LIST_COLS).single());
  if (error) throw error.code === "23505" ? new Error("This quotation number is already used. Change the serial no.") : error;
  invalidate(listKey());
  return row(data as unknown as Raw);
}

export async function setQuoteStatus(id: string, status: QuoteStatus) {
  const { error } = await supabase().from("epc_quotes").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  invalidate(listKey());
}

export async function deleteQuote(id: string) {
  const { data, error } = await supabase().from("epc_quotes").delete().eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("You can't delete this quotation.");
  invalidate(listKey());
  simpleQuoteDeleted(id);
}

/** Builds the PDF on the server and saves it. */
export async function downloadQuotePdf(id: string) {
  const res = await fetch(`/api/epc/quotes/${id}/pdf`, { headers: authHeaders() });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j?.error || "Couldn't make the PDF."); }
  await saveDownload(res, "quotation.pdf");
}
