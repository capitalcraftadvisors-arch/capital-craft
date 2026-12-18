// An EPC's own leads and follow-ups (epc_leads, 0127) — Partner Portal v2, phase 1.
// RLS scopes every read to the caller's company (Sales: the leads they own).
// The list is one narrow read kept for a few minutes in the tab (list-cache) and
// dropped on every save / delete. The follow-ups due feed the Leads badge from
// this browser's copy (localStorage), refreshed with any list read and at most
// once a day otherwise — no read of its own on other pages.
// Flow v3 (Sustera, 0164): its own statuses (LEAD_STATUSES_V3), the Meta source
// (gozerobils.com enquiries mirrored in by the database) and a lead moves to
// Quotations when a quotation is made from it (the database sets 'quoted').

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { getCached, invalidate, setCached, updateCached } from "./list-cache";
import { localIsoDate } from "./dates";
import { dashboardChanged } from "./dashboard-v2";

export type LeadStatus = "new" | "contacted" | "follow_up" | "quoted" | "won" | "lost";
export const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "quoted", "won", "lost"];
/** Flow v3's statuses: a quoted lead lives in Quotations, and a project comes from its documents (no Won). */
export const LEAD_STATUSES_V3: LeadStatus[] = ["new", "contacted", "follow_up", "quoted", "lost"];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New", contacted: "Contacted", follow_up: "Follow up", quoted: "Quotation sent", won: "Won", lost: "Lost",
};
export const LEAD_STATUS_PILL: Record<LeadStatus, string> = {
  new: "bg-navy-tint text-navy", contacted: "bg-[#fdf3e2] text-warn-ink", follow_up: "bg-teal-50 text-teal-700",
  quoted: "bg-[#efedff] text-[#5b3fc4]", won: "bg-cc-tint text-cc-green", lost: "bg-grey-chip text-[#475569]",
};

// Where a lead came from — Sustera Ventures only (0141); other companies leave it empty.
// Meta = a gozerobils.com enquiry, added by the database (0164); a person picks one of LEAD_SOURCES.
export type LeadSource = "cold_call" | "reference" | "meta";
export const LEAD_SOURCES: LeadSource[] = ["cold_call", "reference"];
export const LEAD_SOURCE_LABEL: Record<LeadSource, string> = { cold_call: "Cold call", reference: "Reference", meta: "Meta" };

/** What a Meta enquiry's form asked besides the customer (0164). */
export type LeadMeta = {
  pincode?: string | null; state?: string | null;
  monthly_bill?: string | null; looking_for?: string | null; timeline?: string | null;
};

export type LeadRow = {
  id: string; name: string; mobile: string | null; city: string | null;
  kw: number | null; project_cost: number | null; status: LeadStatus;
  follow_up_at: string | null; notes: string | null;
  owner_member_id: string | null; owner: { name: string } | null; // null = the owner
  application_id: string | null; // the loan applied for from this lead
  source: LeadSource | null; referred_by: string | null; // 0141 (Sustera)
  contacted_on: string | null;                           // 0164: the day the customer was reached
  gzb_lead_id: string | null; meta: LeadMeta | null;     // 0164: the Meta enquiry it mirrors
  created_at: string;
};
export type LeadInput = Pick<LeadRow, "name" | "mobile" | "city" | "kw" | "project_cost" | "status" | "follow_up_at" | "notes" | "owner_member_id" | "source" | "referred_by">
  & Partial<Pick<LeadRow, "contacted_on" | "gzb_lead_id" | "meta">>; // left out = left as it is

const COLS = "id, name, mobile, city, kw, project_cost, status, follow_up_at, notes, owner_member_id, application_id, source, referred_by, " +
  "contacted_on, gzb_lead_id, meta, created_at, owner:epc_members!epc_leads_owner_member_id_fkey(name)";
const who = () => `${getBusiness()?.id ?? ""}.${getBusiness()?.member?.id ?? ""}`;
const LIST_KEY = () => `leads.${who()}`;
const LIST_TTL = 5 * 60_000;
type Raw = Omit<LeadRow, "owner"> & { owner: { name: string } | { name: string }[] | null };
const row = (r: Raw): LeadRow => ({ ...r, owner: Array.isArray(r.owner) ? r.owner[0] ?? null : r.owner });

/** Open (not won / lost) with a follow-up today or earlier. */
export const isDue = (r: Pick<LeadRow, "status" | "follow_up_at">, today = localIsoDate(new Date())) =>
  !!r.follow_up_at && r.follow_up_at <= today && r.status !== "won" && r.status !== "lost";

// ── Follow-ups due (the badge) ───────────────────────────────────────────────
const DUE_KEY = () => `cc_leads_due:${who()}`;
const DUE_EVENT = "cc-leads-due";
function keepDue(rows: LeadRow[]) {
  const dates = rows.filter((r) => r.follow_up_at && r.status !== "won" && r.status !== "lost").map((r) => r.follow_up_at as string);
  try { localStorage.setItem(DUE_KEY(), JSON.stringify({ day: localIsoDate(new Date()), dates })); } catch { /* best effort */ }
  window.dispatchEvent(new Event(DUE_EVENT));
}
/** Follow-ups due now from this browser's copy; null when there is none from today. */
function dueFromCopy(): number | null {
  try {
    const c = JSON.parse(localStorage.getItem(DUE_KEY()) || "null") as { day: string; dates: string[] } | null;
    const today = localIsoDate(new Date());
    return c && c.day === today ? c.dates.filter((d) => d <= today).length : null;
  } catch { return null; }
}
/** The badge count: the copy, else one list read (at most once a day). Calls back on every change. */
export function watchDue(cb: (n: number) => void): () => void {
  const update = () => { const n = dueFromCopy(); if (n !== null) cb(n); };
  window.addEventListener(DUE_EVENT, update);
  if (dueFromCopy() === null) fetchLeads().catch(() => keepDue([])); else update(); // a failed read isn't retried until tomorrow
  return () => window.removeEventListener(DUE_EVENT, update);
}

// ── Reads / writes ───────────────────────────────────────────────────────────
/** The company's leads (Sales: their own), newest first (the latest 500). */
export async function fetchLeads(): Promise<LeadRow[]> {
  const key = LIST_KEY();
  const hit = getCached<LeadRow[]>(key, LIST_TTL);
  if (hit) return hit;
  const { data, error } = await supabase().from("epc_leads").select(COLS).order("created_at", { ascending: false }).limit(500);
  if (error) throw error;
  const rows = ((data ?? []) as unknown as Raw[]).map(row);
  setCached(key, rows);
  keepDue(rows);
  return rows;
}

export async function saveLead(id: string | null, v: LeadInput): Promise<LeadRow> {
  const cols = { ...v, name: v.name.trim(), mobile: v.mobile || null, city: v.city?.trim() || null, notes: v.notes?.trim() || null,
    referred_by: v.source === "reference" ? v.referred_by?.trim() || null : null };
  const q = id
    ? supabase().from("epc_leads").update(cols).eq("id", id).select(COLS).single()
    : supabase().from("epc_leads").insert({ ...cols, business_id: getBusiness()?.id }).select(COLS).single();
  const { data, error } = await q;
  if (error) throw error;
  invalidate(LIST_KEY()); dashboardChanged();
  return row(data as unknown as Raw);
}

export async function deleteLead(id: string) {
  const { data, error } = await supabase().from("epc_leads").delete().eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("You can't delete this lead.");
  invalidate(LIST_KEY()); dashboardChanged();
}

/** The loan chat started an application from this lead (/dashboard/apply/chat?lead=<id>). */
export async function linkLeadLoan(id: string, applicationId: string) {
  await supabase().from("epc_leads").update({ application_id: applicationId }).eq("id", id);
  invalidate(LIST_KEY()); dashboardChanged();
}

/** The list changed on this page (a save / delete) — refresh the badge from it. */
export const leadsChanged = (rows: LeadRow[]) => keepDue(rows);

/**
 * A quotation was made from this lead (flow v3): the database has moved it to
 * Quotations ('quoted', no follow-up — 0164). The tab's copy of the list and the
 * badge follow without a read.
 */
export function leadQuoted(leadId: string): void {
  let next = null as LeadRow[] | null;
  updateCached<LeadRow[]>(LIST_KEY(), (rows) =>
    (next = rows.map((r) => (r.id === leadId ? { ...r, status: "quoted" as const, follow_up_at: null } : r))));
  if (next) keepDue(next);
  dashboardChanged();
}

/** Has another EPC already filed a loan for this mobile? (yes / no only — 0127) */
export async function filedElsewhere(mobile: string): Promise<boolean> {
  const { data } = await supabase().rpc("epc_customer_taken", { p_mobile: mobile, p_pan: null });
  return !!(data as { mobile?: boolean } | null)?.mobile;
}
