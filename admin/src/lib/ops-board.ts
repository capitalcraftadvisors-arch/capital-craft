// Unified "Task Manager" case model. Fetches the four case sources — loan
// applications, insurance, loan leads, and in-progress EPC onboarding — and
// normalizes each into an OpsCase. Each SOURCE has its OWN column set (its own
// pipeline stages); the mixed "All" view maps every case onto a shared unified
// column set. Read-scoping is enforced by RLS (0067/0068) for the three money
// tables; epc_business is shared infra, so EPC cases are filtered to the RM
// client-side.
//
// Client-only (uses the browser supabase() client + the logged-in session).

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { isUndefinedColumn } from "./optional-column";
import { getCached, setCached, invalidate, updateCached } from "./list-cache";
import { REVIEW_COLS, loanReviews, type LoanReview } from "./review";
import { TRANCHE2_COLS, publishTranche2, tranche2Of, type Tranche2 } from "./tranche2";
import { EPC_FILED_COLS, epcFiledOf, publishEpcFiled, type EpcFiled } from "./epc-filed";

export type CaseSource = "loan" | "insurance" | "lead" | "epc";
export type ColumnDef = { key: string; label: string };

// ── Per-source column sets (the pipeline stages shown for each dashboard) ──
const EPC_COLS: ColumnDef[] = [
  { key: "unseen", label: "Application Unseen" },
  { key: "doc_uploaded", label: "Doc Uploaded" },
  { key: "docs_pending", label: "Docs Pending" },
  { key: "review_cc", label: "Review by CC" },
  { key: "send_lender", label: "Send to Lender" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];
const LOAN_COLS: ColumnDef[] = [
  { key: "ready_login", label: "Ready for Login" },
  { key: "send_lender", label: "Send to Lender" },
  { key: "docs_pending", label: "Docs Pending" },
  { key: "approved", label: "Approved" },
  { key: "phase1", label: "1st Phase" },
  { key: "phase2", label: "2nd Phase" },
  { key: "abort", label: "Abort" },
  { key: "rejected", label: "Rejected" }, // last (the user, 11/11)
];
const INSURANCE_COLS: ColumnDef[] = [
  { key: "docs", label: "Doc collection" },
  { key: "docs_pending", label: "Docs Pending" },
  { key: "review", label: "Under Review" },
  { key: "issued", label: "Issued" },
  { key: "rejected", label: "Rejected" },
];
const LEAD_COLS: ColumnDef[] = [
  { key: "new", label: "New Lead" },
  { key: "review", label: "In Review" },
  { key: "converted", label: "Converted" },
];
// Mixed "All" view (kept for overseers): a source-agnostic pipeline.
const ALL_COLS: ColumnDef[] = [
  { key: "docs", label: "Doc collection" },
  { key: "pending", label: "Docs pending" },
  { key: "review", label: "Review / decision" },
  { key: "lender", label: "Sent to lender" },
  { key: "approved", label: "Approved" },
  { key: "phase1", label: "1st phase" },
  { key: "phase2", label: "2nd phase" },
];

export function columnsFor(src: CaseSource | "all"): ColumnDef[] {
  return src === "epc" ? EPC_COLS : src === "loan" ? LOAN_COLS : src === "insurance" ? INSURANCE_COLS : src === "lead" ? LEAD_COLS : ALL_COLS;
}

export const SOURCE_META: Record<CaseSource, { label: string; color: string; tint: string }> = {
  loan:      { label: "Loan",      color: "#178a5c", tint: "#e7f5ee" },
  insurance: { label: "Solar Insurance", color: "#0e7490", tint: "#e0f2f4" },
  lead:      { label: "Lead",      color: "#4338ca", tint: "#e8e7fb" },
  epc:       { label: "EPC",       color: "#185fa5", tint: "#e8f1fb" },
};

export type OpsCase = {
  id: string;
  source: CaseSource;
  name: string;
  amount: number;
  mobile: string | null;   // applicant / lead / EPC contact number — quick-call in My Day
  ownerUserId: string | null;
  ownerName: string | null;
  leadOwnerName: string | null; // loan: epc_applications.lead_owner_name · lead: loan_leads.lead_owner_name
  epcName: string | null;       // the EPC partner, shown on the card
  lender: string | null;
  statusLabel: string;
  column: string | null;     // key within the source's own column set (null = off that board)
  allColumn: string | null;  // key within ALL_COLS (null = off the mixed board)
  outcome: "approved" | "rejected" | null; // for card tint + sinking rejected to the bottom
  stageHours: number; // hours since the case entered its CURRENT stage (drives per-column outline)
  tatDays: number;    // total days worked on this case, from "ready for login" (creation)
  idleDays: number;
  onHold: boolean;
  blocker: string | null;
  createdAt: string | null; // raw creation date
  // Which month the case is worked in, for the board's month filter. ACTIVE
  // cases compute to NOW (so they carry into the current month automatically on
  // the 1st); TERMINAL cases (rejected / aborted / 2nd-phase / issued /
  // converted / approved-EPC) freeze at the date they finished.
  boardDate: string | null;
  disbursed: number;
  disbursedThisMonthAt: string | null;
  // Each disbursement tranche (1st / 2nd) with its OWN amount + date, so a period
  // total can count each tranche in the month it was actually paid (loans only).
  tranches: { phase: 1 | 2; amount: number; date: string | null }[];
  commentCount: number;    // number of comments on the case — My Day badge
  followUpAt: string | null;      // "YYYY-MM-DD" call-back date (ops_case_touch)
  lastContactedAt: string | null; // ISO — when an RM last called / WhatsApp'd
  href: string;
  createdBy?: string | null; // loans: "epc" (the EPC's own application) | "admin"
  epcId?: string | null;      // loans: the EPC behind the file
  epcTrade?: string | null;   // loans: the EPC's business name only (never a person's — said aloud by CC Robo)
  epcMobile?: string | null;  // loans: the EPC's contact number (Tracking → Called EPC on a phone)
  attentionAt?: string | null; // loans: when the team last sent the EPC a Partner Portal message
  rawStatus?: string | null; // loans: the application's own status (a "draft" isn't submitted yet)
  reviews?: LoanReview[]; // loans: the admin's checks (approval, 1st / 2nd disbursement)
  tranche2?: Tranche2 | null; // loans: 2nd-tranche documents from the EPC, 2nd not paid (0125)
  filed?: EpcFiled | null;    // loans + insurance: submitted by the EPC in the last 14 days (0147)
};

export type TeamUser = { id: string; name: string; role: string | null; parentUserId: string | null };

const DAY = 86400000;
function daysSince(iso: string | null | undefined): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / DAY));
}
function hoursSince(iso: string | null | undefined): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return 0;
  return Math.max(0, (Date.now() - t) / 3600000);
}
const num = (v: unknown): number => (typeof v === "number" && isFinite(v) ? v : Number(v) || 0);
// Earliest / latest of some ISO timestamps (nulls skipped).
const earliest = (xs: (string | null | undefined)[]) => xs.filter(Boolean).sort()[0] ?? null;
const latest = (xs: (string | null | undefined)[]) => xs.filter(Boolean).sort().pop() ?? null;

// ── Per-source placement → the source's own column key ──
// Columns: ready_login → send_lender → docs_pending → approved | rejected →
// phase1 (1st disbursement) → abort. `stageSince` is when the case entered its
// current stage — My Day's "Idle" days + the per-column outline colour.
// `lenderRows` (loan_application_lenders): docs sent / approved from the loan
// profile are stamped there, not on the application — without them the stage
// fell back to updated_at, which every edit resets.
export function loanColumn(r: Record<string, any>, lenderMidDecision: boolean, lenderRows: Record<string, any>[] = []): { column: string | null; label: string; stageSince: string | null } {
  const s = r.status as string;
  // Aborted files live in their own column.
  if (r.aborted_at) return { column: "abort", label: "Aborted", stageSince: r.aborted_at };
  // Rejected cases STAY on the board (Rejected column). How far back
  // you see them is governed by the board's period dropdown (default All time),
  // not by hard month-aging — so a case rejected in a prior month is still
  // reachable by choosing that period instead of silently vanishing.
  if (s === "rejected") {
    return { column: "rejected", label: "Rejected by lender", stageSince: r.rejected_at || r.updated_at };
  }
  // Approved → stays in Approved until the 1st disbursement is recorded
  // (RFD removed). Once the 1st tranche is in → 1st Phase; drops off after the 2nd.
  if (s === "rfd" || s === "approved" || s === "sent_to_nbfc" || s === "disbursed") {
    if (r.first_disbursement_amount != null) {
      if (r.second_disbursement_amount != null) return { column: "phase2", label: "2nd disbursed", stageSince: r.second_disbursement_date };
      return { column: "phase1", label: "1st disbursed · 2nd pending", stageSince: r.first_disbursement_date };
    }
    return { column: "approved", label: "Approved by lender", stageSince: r.approved_at || latest(lenderRows.map((l) => l.approved_at)) || r.updated_at };
  }
  if (s === "docs_sent") {
    // Since the docs went to the lender(s) still deciding (else the first send).
    const waiting = lenderRows.filter((l) => l.docs_sent_at && !l.approved_at && !l.rejected_at);
    const sent = earliest(waiting.map((l) => l.docs_sent_at)) || earliest([r.docs_sent_at, ...lenderRows.map((l) => l.docs_sent_at)]);
    return { column: "send_lender", label: lenderMidDecision ? "With lender — deciding" : "Sent to lender", stageSince: sent || r.updated_at };
  }
  if (s === "on_hold") return { column: "docs_pending", label: "Docs pending", stageSince: r.hold_at || r.updated_at };
  // draft / submitted / under_review → ready for login
  return { column: "ready_login", label: "Ready for login", stageSince: r.submitted_at || r.created_at || r.updated_at };
}

export function epcColumn(r: Record<string, any>, lender: { docs: boolean; approved: boolean; rejected: boolean }): { column: string | null; label: string } {
  const s = r.status as string;
  if (s === "rejected" || lender.rejected) return { column: "rejected", label: "Rejected" };
  if (s === "approved" || lender.approved) return { column: "approved", label: "Approved" };
  if (lender.docs) return { column: "send_lender", label: "Sent to lender" };
  if (s === "on_hold") return { column: "docs_pending", label: "Docs pending" };
  if (s === "under_review") return { column: "review_cc", label: "Review by CC" };
  // draft: early = unseen, advanced (docs uploaded) = doc_uploaded
  if (s === "draft") return num(r.current_step) > 1 ? { column: "doc_uploaded", label: "Doc uploaded" } : { column: "unseen", label: "Application unseen" };
  return { column: "unseen", label: "Application unseen" };
}

function insuranceColumn(status: string): { column: string | null; label: string } {
  switch (status) {
    case "draft": return { column: "docs", label: "Draft" };
    case "under_review": return { column: "review", label: "Under review" };
    case "hold": return { column: "docs_pending", label: "Docs pending" };
    case "issued": return { column: "issued", label: "Policy issued" };
    case "rejected": return { column: "rejected", label: "Rejected" };
    default: return { column: "docs", label: status || "—" };
  }
}

function leadColumn(status: string): { column: string | null; label: string } {
  switch (status) {
    case "draft": return { column: "new", label: "New lead" };
    case "under_review": return { column: "review", label: "In review" };
    case "converted": return { column: "converted", label: "Converted to loan" };
    default: return { column: "new", label: status || "—" };
  }
}

// ── Unified "All" placement (mixed view) — off-board for terminal states ──
function allColumnFor(source: CaseSource, srcCol: string | null, r: Record<string, any>): string | null {
  if (srcCol == null) return null;
  if (source === "loan") {
    if (r.status === "rejected" || r.aborted_at) return null;
    return { ready_login: "docs", docs_pending: "pending", send_lender: "lender", approved: "approved", phase1: "phase1", phase2: "phase2" }[srcCol] ?? "docs";
  }
  if (source === "epc") {
    if (srcCol === "rejected") return null;
    return { unseen: "docs", doc_uploaded: "docs", docs_pending: "pending", review_cc: "review", send_lender: "lender", approved: "approved" }[srcCol] ?? "docs";
  }
  if (source === "insurance") {
    if (srcCol === "rejected") return null;
    return { docs: "docs", docs_pending: "pending", review: "review", issued: "phase2" }[srcCol] ?? "docs";
  }
  if (source === "lead") {
    if (srcCol === "converted") return null;
    return { new: "docs", review: "review" }[srcCol] ?? "docs";
  }
  return "docs";
}

function loanLenderLabel(rows: Record<string, any>[]): string | null {
  if (!rows.length) return null;
  const pick = rows.find((r) => r.approved_at) || rows.find((r) => r.docs_sent_at) || rows[0];
  return (pick.lender_label || pick.lender_key || null) as string | null;
}

// `force` bypasses the cache — the board passes it after a stage move so the user
// sees fresh data immediately; plain navigation (Back from a file) reuses a result
// up to 10 minutes old, and small writes patch it in place (patchOpsCase).
// After a loan's state changes (approve / reject / abort / docs-sent / hold…),
// clear EVERY cached view that shows it — the Task Manager board and the admin
// Loans list (the KPI tiles are worked out from that list) — so all of them
// re-read fresh the next time they open.
// No background polling: just one fresh read on next open, so the whole portal
// stays consistent with the change you just made.
export function invalidateLoanBoards(): void {
  invalidate(`opscases.${getBusiness()?.id ?? "anon"}`); // Task Manager board
  invalidate("dash.apps");                               // admin Loans list
}

// The rows loadOpsCases reads. The wide case rows stay loose (Row, the shape
// loanColumn / epcColumn / loanReviews / tranche2Of take); the small ones are spelled out.
type Row = Record<string, any>;
type TeamRow = { id: string; contact_name: string | null; role: string | null; parent_user_id: string | null };
type EpcLenderRow = { business_id: string; docs_given: boolean | null; approved: boolean | null; rejected: boolean | null };
type TouchRow = { source: string; case_id: string; follow_up_at: string | null; last_contacted_at: string | null };

/** How long My Day reuses its read (Back from a file, another tab of My Day). */
const OPS_TTL = 10 * 60_000;

/** Change one case where it is already held — the page's list and the cached copy —
 *  after a small write (contact stamp, follow-up date, comment), instead of reading
 *  every table again. */
export function patchOpsCase(source: CaseSource, id: string, patch: Partial<OpsCase>): void {
  updateCached<{ cases: OpsCase[]; users: TeamUser[] }>(`opscases.${getBusiness()?.id ?? "anon"}`, (v) => ({
    ...v, cases: v.cases.map((c) => (c.source === source && c.id === id ? { ...c, ...patch } : c)),
  }));
}

/** failed: a read went wrong — the list is NOT "nothing to do" and isn't cached. */
export async function loadOpsCases(opts: { force?: boolean } = {}): Promise<{ cases: OpsCase[]; users: TeamUser[]; failed?: boolean }> {
  const db = supabase();
  const nowISO = new Date().toISOString(); // active cases → current month
  const me = getBusiness();
  const isRm = me?.role === "OPERATIONS_USER";
  const myId = me?.id ?? null;

  const cacheKey = `opscases.${myId ?? "anon"}`;
  if (!opts.force) {
    const cached = getCached<{ cases: OpsCase[]; users: TeamUser[] }>(cacheKey, OPS_TTL);
    if (cached) return cached;
  }

  const [loans, lenders, insurance, leads, epcs, epcLenders, team, loanComments, epcComments, leadComments, touches] = await Promise.all([
    // lead_owner_name arrives with migration 0074. Until it exists in prod the
    // select must not fail (42703 = undefined column) — retry without it.
    (async () => {
      const LOAN_COLS = `id, borrower_name, aadhaar_name, borrower_mobile, loan_amount, loan_amount_required, status, created_by, approved_lender, attention_raised_at, created_at, submitted_at, docs_sent_at, hold_at, approved_at, rejected_at, rfd_at, first_disbursement_amount, second_disbursement_amount, first_disbursement_date, second_disbursement_date, aborted_at, updated_at, review_notes, assigned_to_user_id, epc_business_id, ${REVIEW_COLS}`;
      const sel = (cols: string) => db.from("epc_applications").select(cols);
      // tranche2_* (0125) and epc_submitted_at (0147) — same fallback until they are everywhere.
      const withT2 = await sel(`${LOAN_COLS}, lead_owner_name, ${TRANCHE2_COLS}, ${EPC_FILED_COLS}`);
      if (!isUndefinedColumn(withT2.error, "tranche2_") && !isUndefinedColumn(withT2.error, "epc_submitted_at")) return withT2;
      const withCol = await sel(`${LOAN_COLS}, lead_owner_name`);
      if (isUndefinedColumn(withCol.error, "lead_owner_name")) return await sel(LOAN_COLS);
      return withCol;
    })(),
    db.from("loan_application_lenders").select("application_id, lender_key, lender_label, docs_sent_at, approved_at, rejected_at"),
    (async () => {
      const INS_COLS = "id, aadhaar_name, sum_insured, invoice_confirmed_amount, invoice_amount, insurance_partner, status, created_at, updated_at, assigned_to_user_id, epc_business_id";
      const withFiled = await db.from("insurance_applications").select(`${INS_COLS}, epc_submitted_at`);
      return isUndefinedColumn(withFiled.error, "epc_submitted_at") ? await db.from("insurance_applications").select(INS_COLS) : withFiled;
    })(),
    db.from("loan_leads").select("id, name, mobile, loan_amount, status, created_at, reviewed_at, epc_name_custom, epc_business_id, assigned_to_user_id, lead_owner_name, dead_at, aborted_at"),
    db.from("epc_business").select("id, trade_name, legal_name, contact_name, contact_mobile, status, current_step, created_at, updated_at, business_type, assigned_to_user_id").neq("business_type", "admin").in("status", ["draft", "under_review", "on_hold", "approved", "rejected"]),
    db.from("epc_lender_status").select("business_id, docs_given, approved, rejected"),
    db.rpc("team_accounts"), // CC team, owner accounts left out (0096)
    // Comment counts (My Day badge) — one tiny key-column select per table.
    db.from("loan_comments").select("application_id"),
    db.from("epc_comments").select("business_id"),
    db.from("lead_comments").select("lead_id"),
    // Per-case follow-up + last-contacted (0077). Resilient if not yet migrated.
    db.from("ops_case_touch").select("source, case_id, follow_up_at, last_contacted_at"),
  ]);

  if ([loans, lenders, insurance, leads, epcs, epcLenders, team, loanComments, epcComments, leadComments, touches].some((r) => r.error)) {
    return { cases: [], users: [], failed: true };
  }

  const users: TeamUser[] = ((team.data ?? []) as TeamRow[]).map((u) => ({ id: u.id, name: u.contact_name || "(unnamed)", role: u.role, parentUserId: u.parent_user_id ?? null }));
  const nameOf = new Map(users.map((u) => [u.id, u.name]));

  const lenderByApp = new Map<string, Record<string, any>[]>();
  for (const r of (lenders.data ?? []) as Row[]) {
    const arr = lenderByApp.get(r.application_id) ?? [];
    arr.push(r); lenderByApp.set(r.application_id, arr);
  }
  // EPC id → display name (reused from the epc_business fetch above; approved
  // EPCs that own loans are included, so no extra query needed).
  const epcNameById = new Map<string, string>();
  const epcInfoById = new Map<string, { trade: string | null; mobile: string | null }>();
  for (const r of (epcs.data ?? []) as Row[]) {
    const nm = r.trade_name || r.legal_name || r.contact_name;
    if (nm) epcNameById.set(r.id, nm);
    epcInfoById.set(r.id, { trade: r.trade_name || null, mobile: r.contact_mobile || null });
  }
  const epcLenderBy = new Map<string, { docs: boolean; approved: boolean; rejected: boolean }>();
  for (const r of (epcLenders.data ?? []) as EpcLenderRow[]) {
    const cur = epcLenderBy.get(r.business_id) ?? { docs: false, approved: false, rejected: false };
    cur.docs = cur.docs || !!r.docs_given; cur.approved = cur.approved || !!r.approved; cur.rejected = cur.rejected || !!r.rejected;
    epcLenderBy.set(r.business_id, cur);
  }

  // Comment counts keyed by `${source}:${id}` (insurance has no comment table).
  const commentCount = new Map<string, number>();
  const bump = (k: string) => commentCount.set(k, (commentCount.get(k) ?? 0) + 1);
  for (const r of (loanComments.data ?? []) as { application_id: string | null }[]) if (r.application_id) bump(`loan:${r.application_id}`);
  for (const r of (epcComments.data ?? []) as { business_id: string | null }[]) if (r.business_id) bump(`epc:${r.business_id}`);
  for (const r of (leadComments.data ?? []) as { lead_id: string | null }[]) if (r.lead_id) bump(`lead:${r.lead_id}`);

  // Follow-up / last-contacted keyed by `${source}:${case_id}`.
  const touchBy = new Map<string, { followUpAt: string | null; lastContactedAt: string | null }>();
  for (const r of (touches.data ?? []) as TouchRow[]) {
    touchBy.set(`${r.source}:${r.case_id}`, { followUpAt: r.follow_up_at ?? null, lastContactedAt: r.last_contacted_at ?? null });
  }

  const cases: OpsCase[] = [];

  for (const r of (loans.data ?? []) as Row[]) {
    const lrows = lenderByApp.get(r.id) ?? [];
    const midDecision = lrows.some((l) => l.docs_sent_at && !l.approved_at && !l.rejected_at);
    const { column, label, stageSince } = loanColumn(r, midDecision, lrows);
    const epcName = (r.epc_business_id ? epcNameById.get(r.epc_business_id) : null) ?? null;
    cases.push({
      id: r.id, source: "loan",
      // Verified KYC (Aadhaar) name first — matches the list/profile/emails.
      // borrower_name can be a stale lead name from a converted lead.
      name: r.aadhaar_name || r.borrower_name || "—",
      amount: num(r.loan_amount_required) || num(r.loan_amount),
      mobile: r.borrower_mobile ?? null,
      ownerUserId: r.assigned_to_user_id ?? null,
      ownerName: r.assigned_to_user_id ? nameOf.get(r.assigned_to_user_id) ?? null : null,
      leadOwnerName: r.lead_owner_name ?? null,
      epcName,
      lender: loanLenderLabel(lrows),
      statusLabel: label, column, allColumn: allColumnFor("loan", column, r),
      outcome: r.status === "rejected" ? "rejected" : (column === "approved" || column === "phase1") ? "approved" : null,
      // A case can't have sat in its CURRENT stage longer than it has existed in
      // the system. User-entered event dates (rejection / disbursement dates) can
      // predate the record's own created_at, which would otherwise render a "37d
      // in stage" badge on a file only 15 days old. Cap stage-time at the file's
      // total lifetime so the two stats stay coherent.
      stageHours: Math.min(hoursSince(stageSince || r.updated_at), hoursSince(r.created_at || r.submitted_at || r.updated_at)),
      tatDays: daysSince(r.created_at || r.submitted_at || r.updated_at),
      // Aborted cases are terminal — never flag "On hold" on them even if the
      // hold status lingered when they were aborted.
      idleDays: daysSince(r.updated_at), onHold: r.status === "on_hold" && !r.aborted_at,
      blocker: r.review_notes || null,
      createdAt: r.created_at ?? null,
      // Terminal loans (2nd-phase / abort / rejected) freeze at their finish date;
      // active loans carry into the current month.
      boardDate: (column === "phase2" || column === "abort" || r.status === "rejected") ? (stageSince ?? r.updated_at ?? nowISO) : nowISO,
      disbursed: num(r.first_disbursement_amount) + num(r.second_disbursement_amount),
      disbursedThisMonthAt: r.first_disbursement_date || r.second_disbursement_date || null,
      tranches: [
        { phase: 1 as const, amount: num(r.first_disbursement_amount),  date: r.first_disbursement_date ?? null },
        { phase: 2 as const, amount: num(r.second_disbursement_amount), date: r.second_disbursement_date ?? null },
      ].filter((t) => t.amount > 0),
      commentCount: commentCount.get(`loan:${r.id}`) ?? 0,
      followUpAt: touchBy.get(`loan:${r.id}`)?.followUpAt ?? null,
      lastContactedAt: touchBy.get(`loan:${r.id}`)?.lastContactedAt ?? null,
      href: `/admin/app/${r.id}/view`,
      createdBy: r.created_by ?? null,
      epcId: r.epc_business_id ?? null,
      epcTrade: (r.epc_business_id ? epcInfoById.get(r.epc_business_id)?.trade : null) ?? null,
      epcMobile: (r.epc_business_id ? epcInfoById.get(r.epc_business_id)?.mobile : null) ?? null,
      attentionAt: r.attention_raised_at ?? null,
      rawStatus: r.status ?? null,
      reviews: loanReviews(r),
      tranche2: tranche2Of(r, r.aadhaar_name || r.borrower_name || "—", epcName),
      filed: epcFiledOf(r, "loan", r.aadhaar_name || r.borrower_name || "—", epcName),
    });
  }

  for (const r of (insurance.data ?? []) as Row[]) {
    const { column, label } = insuranceColumn(r.status);
    cases.push({
      id: r.id, source: "insurance",
      name: r.aadhaar_name || "—",
      amount: num(r.sum_insured) || num(r.invoice_confirmed_amount) || num(r.invoice_amount),
      mobile: null,
      ownerUserId: r.assigned_to_user_id ?? null,
      ownerName: r.assigned_to_user_id ? nameOf.get(r.assigned_to_user_id) ?? null : null,
      leadOwnerName: null,
      epcName: (r.epc_business_id ? epcNameById.get(r.epc_business_id) : null) ?? null,
      lender: r.insurance_partner || null,
      statusLabel: label, column, allColumn: allColumnFor("insurance", column, r),
      outcome: column === "issued" ? "approved" : column === "rejected" ? "rejected" : null,
      stageHours: hoursSince(r.updated_at),
      tatDays: daysSince(r.updated_at),
      idleDays: daysSince(latest([r.updated_at, touchBy.get(`insurance:${r.id}`)?.lastContactedAt])), onHold: r.status === "hold", blocker: null,
      createdAt: r.created_at ?? r.updated_at ?? null,
      boardDate: (column === "issued" || column === "rejected") ? (r.updated_at ?? nowISO) : nowISO,
      disbursed: 0, disbursedThisMonthAt: null, tranches: [],
      commentCount: 0,
      followUpAt: touchBy.get(`insurance:${r.id}`)?.followUpAt ?? null,
      lastContactedAt: touchBy.get(`insurance:${r.id}`)?.lastContactedAt ?? null,
      href: `/admin/insurance/${r.id}/view`,
      filed: epcFiledOf(r, "insurance", r.aadhaar_name || "—", (r.epc_business_id ? epcNameById.get(r.epc_business_id) : null) ?? null),
    });
  }

  for (const r of (leads.data ?? []) as Row[]) {
    if (r.dead_at || r.aborted_at) continue; // dead/aborted leads are written off — off the Task Manager entirely
    // Abandoned blank drafts ("+ Add lead" creates a nameless draft; if the RM
    // never fills it, it has no name and can't be acted on). Keep these off My Day
    // / the board so they don't clutter the "Act today" review and inflate counts.
    if (r.status === "draft" && !(r.name && String(r.name).trim())) continue;
    const { column, label } = leadColumn(r.status);
    cases.push({
      id: r.id, source: "lead",
      name: r.name || "—", amount: num(r.loan_amount),
      mobile: r.mobile ?? null,
      ownerUserId: r.assigned_to_user_id ?? null,
      ownerName: r.assigned_to_user_id ? nameOf.get(r.assigned_to_user_id) ?? null : null,
      leadOwnerName: r.lead_owner_name ?? null,
      epcName: r.epc_name_custom || (r.epc_business_id ? epcNameById.get(r.epc_business_id) : null) || null,
      lender: null,
      statusLabel: label, column, allColumn: allColumnFor("lead", column, r),
      outcome: column === "converted" ? "approved" : null,
      stageHours: hoursSince(r.reviewed_at || r.created_at),
      tatDays: daysSince(r.created_at),
      idleDays: daysSince(latest([r.reviewed_at || r.created_at, touchBy.get(`lead:${r.id}`)?.lastContactedAt])), onHold: false, blocker: null,
      createdAt: r.created_at ?? null,
      boardDate: column === "converted" ? (r.reviewed_at ?? r.created_at ?? nowISO) : nowISO,
      disbursed: 0, disbursedThisMonthAt: null, tranches: [],
      commentCount: commentCount.get(`lead:${r.id}`) ?? 0,
      followUpAt: touchBy.get(`lead:${r.id}`)?.followUpAt ?? null,
      lastContactedAt: touchBy.get(`lead:${r.id}`)?.lastContactedAt ?? null,
      href: `/admin/lead/${r.id}/view`,
    });
  }

  for (const r of (epcs.data ?? []) as Row[]) {
    if (isRm && r.assigned_to_user_id !== myId) continue; // epc_business isn't RLS-scoped
    const { column, label } = epcColumn(r, epcLenderBy.get(r.id) ?? { docs: false, approved: false, rejected: false });
    cases.push({
      id: r.id, source: "epc",
      name: r.trade_name || r.legal_name || r.contact_name || "—", amount: 0,
      mobile: r.contact_mobile ?? null,
      ownerUserId: r.assigned_to_user_id ?? null,
      ownerName: r.assigned_to_user_id ? nameOf.get(r.assigned_to_user_id) ?? null : null,
      leadOwnerName: null,
      epcName: null, // the card name IS the EPC
      lender: null,
      statusLabel: label, column, allColumn: allColumnFor("epc", column, r),
      outcome: column === "approved" ? "approved" : column === "rejected" ? "rejected" : null,
      stageHours: hoursSince(r.updated_at),
      tatDays: daysSince(r.updated_at),
      idleDays: daysSince(latest([r.updated_at, touchBy.get(`epc:${r.id}`)?.lastContactedAt])), onHold: r.status === "on_hold", blocker: null,
      createdAt: r.created_at ?? r.updated_at ?? null,
      boardDate: (column === "approved" || column === "rejected") ? (r.updated_at ?? nowISO) : nowISO,
      disbursed: 0, disbursedThisMonthAt: null, tranches: [],
      commentCount: commentCount.get(`epc:${r.id}`) ?? 0,
      followUpAt: touchBy.get(`epc:${r.id}`)?.followUpAt ?? null,
      lastContactedAt: touchBy.get(`epc:${r.id}`)?.lastContactedAt ?? null,
      href: `/admin/epc/${r.id}/view`,
    });
  }

  const result = { cases, users };
  setCached(cacheKey, result);
  // Skipped when tranche2_* aren't there yet (pre-0125), so a stored list isn't wiped.
  if (((loans.data ?? []) as Row[]).some((r) => "tranche2_epc_at" in r)) {
    publishTranche2(cases.map((c) => c.tranche2).filter((t): t is Tranche2 => !!t));
  }
  if (((loans.data ?? []) as Row[]).some((r) => "epc_submitted_at" in r)) {
    publishEpcFiled(cases.map((c) => c.filed).filter((f): f is EpcFiled => !!f));
  }
  return result;
}
