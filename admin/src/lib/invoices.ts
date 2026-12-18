// An EPC's GST invoices (epc_invoices, 0129) — Partner Portal v2, a paid feature
// (Invoices subscription). Owner / Admin / Sales issue, Owner / Admin cancel,
// Viewers read and download; Site staff never see them (RLS). The database holds
// the rules: only with the subscription, a project's only once it is at Installation
// done or later (a flow-v3 company's — Sustera — at any stage, 0164; one from an approved
// quotation, or on its own, has no project — 0145), numbered <prefix><FY>/<001> per financial year, and an issued
// invoice is never changed or deleted — only cancelled (with a reason) and
// re-issued as a new invoice that replaces it. Old invoices stay readable and
// downloadable after the subscription ends. Each carries a Ship to — the delivery
// address — and payment terms with their due date (0145).
//
// The list is one narrow read kept for a few minutes in the tab (list-cache); a
// project's invoices come from that copy when there is one, else one read of
// their own. Every issue / cancel updates the copies in place — no reload.

import { supabase } from "./supabase";
import { getBusiness, authHeaders } from "./auth";
import { getCached, setCached } from "./list-cache";
import { invoiceFigures, INVOICE_TERMS } from "./invoice-calc";
import type { QuoteDoc } from "./quote-calc";
import { customOf } from "./quotes";
import { customerAddressLine, customerFullName, fetchCustomerRecord } from "./customer-quotes";
import { sarvatraTerms } from "./quotation-brands";
import { hasModule } from "./epc-roles";
import type { ProjectRow } from "./projects";
import { lockedMsg } from "./subscription";
import { saveDownload } from "./storage";

export type InvoiceStatus = "issued" | "cancelled";
export const INVOICE_STATUSES: InvoiceStatus[] = ["issued", "cancelled"];
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = { issued: "Issued", cancelled: "Cancelled" };
export const INVOICE_STATUS_PILL: Record<InvoiceStatus, string> = {
  issued: "bg-cc-tint text-cc-green", cancelled: "bg-red-50 text-red-700",
};

export type InvoiceRow = {
  id: string; project_id: string | null; quote_id: string | null; invoice_no: string; fy: string; invoice_date: string;
  customer_name: string; total: number; status: InvoiceStatus;
  cancel_reason: string | null; cancelled_at: string | null; replaces_id: string | null; created_at: string;
  kw: number | null; // the size it was made for (an older one: its project's)
};
/** What a new invoice (or a re-issue) is made from. amount = GST-inclusive; ship_address = the delivery address; terms_days 0 = due on receipt. */
export type InvoiceInput = {
  project_id: string | null; quote_id?: string | null; invoice_date: string; kw: number | null;
  customer_name: string; customer_address: string; customer_gstin: string; customer_state: string;
  ship_address: string; terms_days: number;
  amount: number; epcState: string; replaces_id?: string | null;
};
/** A saved invoice's customer, delivery address, terms and amount (a re-issue starts from them). */
export type InvoiceStart = Pick<InvoiceInput, "customer_name" | "customer_address" | "customer_gstin" | "customer_state" | "ship_address" | "terms_days" | "amount">;

const COLS = "id, project_id, quote_id, invoice_no, fy, invoice_date, customer_name, total, status, cancel_reason, cancelled_at, replaces_id, created_at, kw, project:epc_projects(kw)";
// Per person (a Sales login sees the invoices of its own projects — RLS), so the key carries the member too.
const who = () => `${getBusiness()?.id ?? ""}.${getBusiness()?.member?.id ?? ""}`;
const listKey = () => `invoices.${who()}`;
const projectKey = (id: string) => `invoices.${who()}.p.${id}`;
const LIST_TTL = 5 * 60_000;
type Raw = InvoiceRow & { project: { kw: number | null } | { kw: number | null }[] | null };
const row = ({ project, ...r }: Raw): InvoiceRow => {
  const p = Array.isArray(project) ? project[0] ?? null : project;
  return { ...r, total: Number(r.total), kw: r.kw != null ? Number(r.kw) : p?.kw ?? null };
};

// The database's refusals (0129) in plain words.
function friendly(e: { message?: string; code?: string } | null): Error {
  const m = e?.message || "";
  if (/invoices_locked/.test(m)) return new Error(lockedMsg());
  if (/install_first/.test(m)) return new Error("Invoice after Installation done.");
  if (/invoice_final/.test(m)) return new Error("An issued invoice can't be changed. Cancel it and re-issue.");
  if (/replace_cancelled_only/.test(m)) return new Error("Only a cancelled invoice of this project can be re-issued.");
  if (/quote_not_found/.test(m)) return new Error("This quotation was not found.");
  if (e?.code === "23505") return new Error("This invoice number is already taken. Please try again.");
  if (/row-level|42501/.test(m) || e?.code === "PGRST116") return new Error("You don't have access to do this.");
  return new Error(m || "Something went wrong.");
}

// Keep the tab's copies current after an issue / cancel (no re-read).
function patch(fn: (rows: InvoiceRow[]) => InvoiceRow[], projectId: string | null) {
  for (const key of [listKey(), ...(projectId ? [projectKey(projectId)] : [])]) {
    const hit = getCached<InvoiceRow[]>(key, LIST_TTL);
    if (hit) setCached(key, fn(hit));
  }
}
const upsertRow = (r: InvoiceRow) => (rows: InvoiceRow[]) =>
  rows.some((x) => x.id === r.id) ? rows.map((x) => (x.id === r.id ? r : x)) : [r, ...rows];

/** The company's invoices (Sales: those of their projects), newest first (the latest 500). */
export async function fetchInvoices(): Promise<InvoiceRow[]> {
  const hit = getCached<InvoiceRow[]>(listKey(), LIST_TTL);
  if (hit) return hit;
  const { data, error } = await supabase().from("epc_invoices").select(COLS)
    .order("invoice_date", { ascending: false }).order("created_at", { ascending: false }).limit(500);
  if (error) throw friendly(error);
  const rows = ((data ?? []) as unknown as Raw[]).map(row);
  setCached(listKey(), rows);
  return rows;
}

/** One project's invoices — from the tab's list copy when there is one. */
export async function fetchProjectInvoices(projectId: string): Promise<InvoiceRow[]> {
  const all = getCached<InvoiceRow[]>(listKey(), LIST_TTL);
  if (all) return all.filter((r) => r.project_id === projectId);
  const hit = getCached<InvoiceRow[]>(projectKey(projectId), LIST_TTL);
  if (hit) return hit;
  const { data, error } = await supabase().from("epc_invoices").select(COLS).eq("project_id", projectId).order("created_at", { ascending: false });
  if (error) throw friendly(error);
  const rows = ((data ?? []) as unknown as Raw[]).map(row);
  setCached(projectKey(projectId), rows);
  return rows;
}

/** A saved invoice's customer, delivery address, terms and amount (read when it is re-issued). */
export async function fetchInvoiceStart(id: string): Promise<InvoiceStart> {
  const { data, error } = await supabase().from("epc_invoices")
    .select("customer_name, customer_address, customer_gstin, customer_state, ship_address, terms_days, total").eq("id", id).maybeSingle();
  if (error) throw friendly(error);
  if (!data) throw new Error("This invoice was not found.");
  const d = data as Record<string, string | number | null>;
  return {
    customer_name: String(d.customer_name ?? ""), customer_address: String(d.customer_address ?? ""),
    customer_gstin: String(d.customer_gstin ?? ""), customer_state: String(d.customer_state ?? ""),
    ship_address: String(d.ship_address ?? ""), terms_days: Number(d.terms_days) || 0, amount: Number(d.total) || 0,
  };
}

/** An approved quotation's customer, site and amount — where its invoice starts (a custom-template one: its customer). */
export function invoiceStartOfQuote(doc: QuoteDoc, total: number): InvoiceStart {
  const cq = customOf(doc);
  if (cq) return { customer_name: cq.customer.name, customer_address: cq.customer.address, customer_gstin: "", customer_state: "", ship_address: "", terms_days: 0, amount: total };
  const c = doc.customer;
  return {
    customer_name: c.name, customer_address: c.billing, customer_gstin: c.gstin, customer_state: c.state,
    ship_address: c.shipping.trim(), terms_days: 0, amount: total,
  };
}

/** A customer's quotation record (customer_quotations.data, flow v3): its full name, address line,
 *  state, price (GST incl.) and size — where its project's invoice starts. */
export function invoiceStartOfCustomer(data: Record<string, unknown>): InvoiceStart & { kw: number | null } {
  const { kw, price } = sarvatraTerms(data);
  return {
    customer_name: customerFullName(data), customer_address: customerAddressLine(data), customer_gstin: "",
    customer_state: String(data.state ?? "").trim(), ship_address: "", terms_days: 0, amount: price, kw: kw || null,
  };
}

/** Where a project's invoice pop-up starts: the customer, the size, and whether the Bill to and amount are known. */
export type InvoicePrefill = { start: Partial<InvoiceStart>; kw: number | null; known: boolean };

/** Where a project's invoice starts: the customer's quotation when the project was made from one (read
 *  on open — the kept copy when there is one; `known` = it gives the whole Bill to and the amount), else
 *  (or without Quotations) the project's own name, city, cost and size. */
export async function invoiceStartOfProject(p: ProjectRow): Promise<InvoicePrefill> {
  const own = { customer_name: p.customer_name ?? "", customer_address: p.city ?? "", amount: p.project_cost ?? 0 };
  const rec = p.customer_quotation_id && hasModule(getBusiness(), "quotes")
    ? await fetchCustomerRecord(p.customer_quotation_id).catch(() => null) : null;
  if (!rec) return { start: own, kw: p.kw, known: false };
  const { kw, ...q } = invoiceStartOfCustomer(rec.data);
  return {
    start: { ...q, customer_name: q.customer_name || own.customer_name, customer_address: q.customer_address || own.customer_address, amount: q.amount || own.amount },
    kw: kw ?? p.kw, known: !!(q.customer_name && q.customer_address && q.amount > 0),
  };
}

/** The Invoices page's "To invoice" (flow v3): projects made from a customer's quotation with no
 *  issued invoice yet — from the two cached lists, no read of its own. */
export function projectsToInvoice(projects: ProjectRow[], invoices: InvoiceRow[]): ProjectRow[] {
  const issued = new Set(invoices.filter((r) => r.status === "issued").map((r) => r.project_id));
  return projects.filter((p) => p.customer_quotation_id && !issued.has(p.id));
}

/** A loan project's site address (its loan's), read when an invoice form opens; null when there is none. */
export async function fetchSiteAddress(applicationId: string): Promise<{ address: string; state: string } | null> {
  const { data } = await supabase().from("epc_applications")
    .select("install_address, install_city, install_state, install_pincode").eq("id", applicationId).maybeSingle();
  const d = data as Record<string, string | null> | null;
  if (!d) return null;
  const street = (d.install_address ?? "").trim();
  const rest = [d.install_city, [d.install_state, d.install_pincode].filter(Boolean).join(" ")]
    .filter((v): v is string => !!v && !street.toLowerCase().includes(v.toLowerCase()));
  return { address: [street, ...rest].filter(Boolean).join(", "), state: (d.install_state ?? "").trim() };
}

/** Issues an invoice (a re-issue: replaces_id = the cancelled one) → the saved row with its number. */
export async function issueInvoice(v: InvoiceInput): Promise<InvoiceRow> {
  if (!v.customer_name.trim()) throw new Error("Enter the customer's name.");
  if (!(v.amount > 0)) throw new Error("Enter the amount.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.invoice_date)) throw new Error("Enter the invoice date.");
  if (!INVOICE_TERMS.includes(v.terms_days)) throw new Error("Pick the terms.");
  const gstin = v.customer_gstin.trim().toUpperCase();
  if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) throw new Error("Enter a valid 15-character GSTIN.");
  const f = invoiceFigures(v.amount, v.customer_state, v.epcState, v.kw);
  const { data, error } = await supabase().from("epc_invoices").insert({
    business_id: getBusiness()?.id, project_id: v.project_id, quote_id: v.quote_id ?? null, kw: v.kw, invoice_date: v.invoice_date,
    customer_name: v.customer_name.trim(), customer_address: v.customer_address.trim() || null,
    customer_gstin: gstin || null, customer_state: v.customer_state || null, place_of_supply: v.customer_state || null,
    ship_address: v.ship_address.trim() || null, terms_days: v.terms_days,
    lines: f.lines, taxable: f.taxable, cgst: f.cgst, sgst: f.sgst, igst: f.igst, total: f.total,
    replaces_id: v.replaces_id ?? null,
  }).select(COLS).single();
  if (error) throw friendly(error);
  const saved = row(data as unknown as Raw);
  patch(upsertRow(saved), saved.project_id);
  return saved;
}

/** Cancels an issued invoice (Owner / Admin) — it stays, marked cancelled with the reason. */
export async function cancelInvoice(r: InvoiceRow, reason: string): Promise<InvoiceRow> {
  if (!reason.trim()) throw new Error("Enter the reason.");
  const { data, error } = await supabase().from("epc_invoices")
    .update({ status: "cancelled", cancel_reason: reason.trim() }).eq("id", r.id).select(COLS).single();
  if (error) throw friendly(error);
  const saved = row(data as unknown as Raw);
  patch(upsertRow(saved), saved.project_id);
  return saved;
}

/** A cancelled invoice that no other invoice replaces yet. */
export const canReissue = (r: InvoiceRow, all: InvoiceRow[]) => r.status === "cancelled" && !all.some((x) => x.replaces_id === r.id);

/** Builds the PDF on the server and saves it. */
export async function downloadInvoicePdf(id: string) {
  const res = await fetch(`/api/epc/invoices/${id}/pdf`, { headers: authHeaders() });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j?.error || "Couldn't make the PDF."); }
  await saveDownload(res, "invoice.pdf");
}
