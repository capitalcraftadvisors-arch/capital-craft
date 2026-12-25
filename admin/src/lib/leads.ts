// An EPC's own leads and follow-ups (epc_leads, 0127) — Partner Portal v2, phase 1.
// RLS scopes every read to the caller's company (Sales: the leads they own).
// The list is one narrow read kept for a few minutes in the tab (list-cache) and
// dropped on every save / delete. The follow-ups due feed the Leads badge from
// this browser's copy (localStorage), refreshed with any list read and at most
// once a day otherwise — no read of its own on other pages.
// Flow v3 (Sustera, 0164 / 0168): its own statuses (LEAD_STATUSES_V3), the Meta source
// (gozerobils.com enquiries mirrored in by the database). A quotation made from a lead marks
// it Quotation sent and it stays here; Quotation won moves it to Quotations 5 minutes later
// (won_at, the database's; inLeads).
// Flow v3's notes (0169): every note is kept (notes_log, the database's); a new one is
// written as note_add (addLeadNote, saveLead), never over notes.
// Site details (0171, every company): the connection and the panel / inverter brands the
// customer prefers, all optional; its files are lib/lead-docs.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { getCached, invalidate, setCached, updateCached } from "./list-cache";
import { localIsoDate } from "./dates";
import { dashboardChanged } from "./dashboard-v2";
import type { NoteEntry } from "./notes-log";

export type LeadStatus = "new" | "contacted" | "follow_up" | "quoted" | "won" | "lost";
export const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "quoted", "won", "lost"];
/** Flow v3's statuses: Won is called "Quotation won" (leadStatusLabel), and a project comes from the quotation's documents. */
export const LEAD_STATUSES_V3: LeadStatus[] = ["new", "contacted", "follow_up", "quoted", "won", "lost"];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New", contacted: "Contacted", follow_up: "Follow up", quoted: "Quotation sent", won: "Won", lost: "Lost",
};
/** A status's name: flow v3 calls Won "Quotation won" (24/12/2026). */
export const leadStatusLabel = (s: LeadStatus, v3: boolean): string => (v3 && s === "won" ? "Quotation won" : LEAD_STATUS_LABEL[s]);
export const LEAD_STATUS_PILL: Record<LeadStatus, string> = {
  new: "bg-navy-tint text-navy", contacted: "bg-[#fdf3e2] text-warn-ink", follow_up: "bg-teal-50 text-teal-700",
  quoted: "bg-[#efedff] text-[#5b3fc4]", won: "bg-cc-tint text-cc-green", lost: "bg-grey-chip text-[#475569]",
};

// Where a lead came from — Sustera Ventures only (0141); other companies leave it empty.
// Meta = a gozerobils.com enquiry, added by the database (0164); a person picks one of LEAD_SOURCES.
export type LeadSource = "cold_call" | "reference" | "meta";
export const LEAD_SOURCES: LeadSource[] = ["cold_call", "reference"];
export const LEAD_SOURCE_LABEL: Record<LeadSource, string> = { cold_call: "Cold call", reference: "Reference", meta: "Meta" };

/** The customer's electricity connection (0171). */
export type ConnectionPhase = "single" | "three";
export const CONNECTION_PHASES: ConnectionPhase[] = ["single", "three"];
export const CONNECTION_LABEL: Record<ConnectionPhase, string> = { single: "Single phase", three: "Three phase" };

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
  won_at: string | null; // 0168: flow v3's Quotation won time (the database's); null = none, or waiting for its quotation
  notes_log: NoteEntry[] | null; // 0169: flow v3's every note, oldest first (the database's); null = none yet
  connection_phase: ConnectionPhase | null; panel_brand: string | null; inverter_brand: string | null; // 0171
  created_at: string;
};
export type LeadInput = Pick<LeadRow, "name" | "mobile" | "city" | "kw" | "status" | "follow_up_at" | "owner_member_id" | "source" | "referred_by"
    | "connection_phase" | "panel_brand" | "inverter_brand">
  & Partial<Pick<LeadRow, "notes" | "contacted_on" | "gzb_lead_id" | "meta">> // left out = left as it is
  & { note_add?: string };                                                     // flow v3: a note to add (0169)

const COLS = "id, name, mobile, city, kw, project_cost, status, follow_up_at, notes, notes_log, owner_member_id, application_id, source, referred_by, " +
  "contacted_on, gzb_lead_id, meta, won_at, connection_phase, panel_brand, inverter_brand, created_at, owner:epc_members!epc_leads_owner_member_id_fkey(name)";
const who = () => `${getBusiness()?.id ?? ""}.${getBusiness()?.member?.id ?? ""}`;
const LIST_KEY = () => `leads.${who()}`;
const LIST_TTL = 5 * 60_000;
type Raw = Omit<LeadRow, "owner"> & { owner: { name: string } | { name: string }[] | null };
const row = (r: Raw): LeadRow => ({ ...r, owner: Array.isArray(r.owner) ? r.owner[0] ?? null : r.owner });

/** Open (not won / lost) with a follow-up today or earlier. */
export const isDue = (r: Pick<LeadRow, "status" | "follow_up_at">, today = localIsoDate(new Date())) =>
  !!r.follow_up_at && r.follow_up_at <= today && r.status !== "won" && r.status !== "lost";

// ── Flow v3: Quotation won moves the lead to Quotations (0168) ───────────────
/** How long a Quotation won lead stays in Leads (its status can still change back). */
export const WON_MOVE_MS = 5 * 60_000;
/** Ms until the lead leaves Leads (≤ 0: it has, and is in Quotations); null: it stays (any other
 *  status, another company's Won, or Quotation won still waiting for its quotation). */
export function wonMoveIn(r: Pick<LeadRow, "status" | "won_at">, now = Date.now()): number | null {
  if (r.status !== "won" || !r.won_at) return null;
  const at = Date.parse(r.won_at);
  return Number.isNaN(at) ? null : at + WON_MOVE_MS - now;
}
/** Is the lead on the Leads page (its list, counts and tabs)? */
export function inLeads(r: Pick<LeadRow, "status" | "won_at">, now = Date.now()): boolean {
  const ms = wonMoveIn(r, now);
  return ms === null || ms > 0;
}
/** Ms until the next of these leads leaves Leads (the page's one timer); null: none will. */
export function nextLeadMove(rows: Pick<LeadRow, "status" | "won_at">[], now = Date.now()): number | null {
  let next: number | null = null;
  for (const r of rows) {
    const ms = wonMoveIn(r, now);
    if (ms !== null && ms > 0 && (next === null || ms < next)) next = ms;
  }
  return next;
}
/** "<name> moves to Quotations in 5 minutes." (ms: the time left, in whole minutes, at least 1). */
export function wonMoveText(name: string, ms = WON_MOVE_MS): string {
  const n = Math.max(1, Math.ceil(ms / 60_000));
  return `${name.trim() || "The lead"} moves to Quotations in ${n} minute${n === 1 ? "" : "s"}.`;
}
/** A follow-up date's colour in a list (Leads, Quotations): earlier than today red, today amber,
 *  later plain; none, or a closed lead, muted. */
export const followUpTone = (at: string | null, today: string, closed = false): string =>
  !at || closed ? "text-text-mid"
    : at < today ? "text-red-600 font-semibold" : at === today ? "text-amber-700 font-semibold" : "text-text";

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
/** The company's leads (Sales: their own), newest first (the latest 500 that show: flow v3's moved ones are in Quotations). */
export async function fetchLeads(): Promise<LeadRow[]> {
  const key = LIST_KEY();
  const hit = getCached<LeadRow[]>(key, LIST_TTL);
  if (hit) return hit;
  // Flow v3: a lead 5 minutes past Quotation won is in Quotations, so it isn't read (won_at is null for every other company).
  const gone = new Date(Date.now() - WON_MOVE_MS).toISOString();
  const { data, error } = await supabase().from("epc_leads").select(COLS)
    .or(`status.neq.won,won_at.is.null,won_at.gt."${gone}"`)
    .order("created_at", { ascending: false }).limit(500);
  if (error) throw error;
  const rows = ((data ?? []) as unknown as Raw[]).map(row);
  setCached(key, rows);
  keepDue(rows);
  return rows;
}

export async function saveLead(id: string | null, v: LeadInput): Promise<LeadRow> {
  const cols = { ...v, name: v.name.trim(), mobile: v.mobile || null, city: v.city?.trim() || null,
    ...(v.notes !== undefined ? { notes: v.notes?.trim() || null } : {}),
    referred_by: v.source === "reference" ? v.referred_by?.trim() || null : null };
  const q = id
    ? supabase().from("epc_leads").update(cols).eq("id", id).select(COLS).single()
    : supabase().from("epc_leads").insert({ ...cols, business_id: getBusiness()?.id }).select(COLS).single();
  const { data, error } = await q;
  if (error) throw error;
  invalidate(LIST_KEY()); dashboardChanged();
  return row(data as unknown as Raw);
}

/** Flow v3: adds a note to a saved lead (Enter in its Notes, 0169). The database dates it, names
 *  who wrote it and keeps every earlier one; the lead comes back with it in the same request, and
 *  the tab's copy of the list follows, with no read. */
export async function addLeadNote(id: string, text: string): Promise<LeadRow> {
  const { data, error } = await supabase().from("epc_leads").update({ note_add: text.trim() }).eq("id", id).select(COLS).single();
  // No row back: the lead was given to someone else or deleted (PGRST116), or the database refused it.
  if (error) throw new Error(/PGRST116|42501|row-level/.test(`${error.code} ${error.message}`) ? "You can't change this lead." : "Couldn't save the note.");
  const r = row(data as unknown as Raw);
  updateCached<LeadRow[]>(LIST_KEY(), (rows) => rows.map((x) => (x.id === r.id ? r : x)));
  return r;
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
 * A quotation was made from this lead (flow v3, 0164 / 0168): the database marks it Quotation
 * sent, keeping its follow-up date, or, when it is Quotation won waiting for its quotation,
 * starts its 5 minutes. The tab's copy of the list and the badge follow without a read.
 */
export function leadQuoted(leadId: string): void {
  let next = null as LeadRow[] | null;
  updateCached<LeadRow[]>(LIST_KEY(), (rows) => (next = rows.map((r) => (r.id !== leadId ? r
    : r.status === "won" ? (r.won_at ? r : { ...r, won_at: new Date().toISOString() })
    : { ...r, status: "quoted" as const }))));
  if (next) keepDue(next);
  dashboardChanged();
}

/** Has another EPC already filed a loan for this mobile? (yes / no only — 0127) */
export async function filedElsewhere(mobile: string): Promise<boolean> {
  const { data } = await supabase().rpc("epc_customer_taken", { p_mobile: mobile, p_pan: null });
  return !!(data as { mobile?: boolean } | null)?.mobile;
}
