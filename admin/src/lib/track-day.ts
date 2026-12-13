// My Day's list for the day (the user, 12/12/2026) — what CC Robo tells each
// Manager / RM in the morning and what Tracking shows, fixed for the day (0156):
//
//   loan files stuck with documents pending, per stage (lib/stage-docs), 2 to 5 a
//   stage — enough that every stuck file comes up at least once a week (5 working
//   days), shared among the people who work them; most urgent first: left undone
//   yesterday, a promised date that has come, new to the stage and not chased yet,
//   then the longest without a call. Two people never get the same file on a day:
//   the database hands each file out once (track_start_day).
//
//   today's new EPCs for the monthly service call (lib/epc-calls).
//
// Requests: the first open of the day reads the member's recent days (one small
// read), the documents of the files in play (one read, ~50 files) and makes the day
// (one call). After that the day is kept in this browser — ids, stages and which
// documents are in, never names or numbers — so My Day opened again costs nothing.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { addDays } from "./dates";
import { istDay } from "./epc-calls";
import { logLoanActivity } from "./loanAudit";
import { patchOpsCase, type OpsCase, type TeamUser } from "./ops-board";
import {
  EXTRA_TRANCHE1_DOCS, TRACK_SELECT, TRACK_STAGES, missingOf, stageFor, stepLabel, stepsFor, toTrackRow,
  type TrackRow, type TrackStage, type TrackStep,
} from "./stage-docs";

export type DoneHow = "docs" | "by_call" | "by_message" | "moved" | "closed";
export type Pick = {
  id: number; member_id: string; day: string;
  case_id: string | null; epc_id: string | null;
  stage: TrackStage | null; col: string | null; rank: number; carried: boolean;
  done_at: string | null; done_how: DoneHow | null;
};
const PICK_COLS = "id, member_id, day, case_id, epc_id, stage, col, rank, carried, done_at, done_how";

/** Files a day for one stage: every stuck file at least once a week (5 working
 *  days), shared among `people`; never fewer than 2 or more than 5 (and never more
 *  than there are). */
export function stageQuota(pool: number, people: number): number {
  if (pool <= 0) return 0;
  return Math.min(5, Math.max(2, Math.ceil(pool / (5 * Math.max(1, people)))));
}

// ── This browser's copy of the day ──
type DayCache = { picks: Pick[]; rows: Record<string, TrackRow> };
const dayKey = (member: string, day: string) => `cc_track:${member}:${day}`;
export function readDay(member: string, day: string): DayCache | null {
  try { return JSON.parse(localStorage.getItem(dayKey(member, day)) || "null") as DayCache | null; } catch { return null; }
}
function trackKeys(): string[] {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith("cc_track:")) out.push(k);
  }
  return out;
}
function putDay(member: string, day: string, v: DayCache): void {
  try {
    localStorage.setItem(dayKey(member, day), JSON.stringify(v));
    window.dispatchEvent(new CustomEvent("cc-track", { detail: { member, day } }));
  } catch { /* storage blocked */ }
}
/** Keep a member's day — one day per member: an older copy goes. */
function writeDay(member: string, day: string, v: DayCache): void {
  try {
    for (const k of trackKeys()) if (k.startsWith(`cc_track:${member}:`) && k !== dayKey(member, day)) localStorage.removeItem(k);
  } catch { /* storage blocked */ }
  putDay(member, day, v);
}
function editDay(member: string, day: string, fn: (v: DayCache) => DayCache): void {
  const v = readDay(member, day);
  const next = v && fn(v);
  if (next && next !== v) putDay(member, day, next);
}
/** Every kept day (this browser): [member, day]. */
function keptDays(): [string, string][] {
  try { return trackKeys().map((k) => k.split(":").slice(1, 3) as [string, string]); } catch { return []; }
}

// ── Choosing the day ──
const STAGE_COLUMNS = new Set(["phase1", "approved", "send_lender", "docs_pending", "ready_login"]);
/** A loan file that can be on the list: in one of the five stages, not waiting on
 *  Admin's check, no later date promised, not already chased today. */
export function isTrackable(c: OpsCase, today: string): boolean {
  if (c.source !== "loan" || !STAGE_COLUMNS.has(c.column ?? "")) return false;
  if (c.reviews?.some((v) => v.status === "pending")) return false;
  if (c.followUpAt && c.followUpAt > today) return false;
  if (c.lastContactedAt && istDay(c.lastContactedAt) === today) return false;
  return true;
}
/** Most urgent first: left undone yesterday → promised date come → the team's own
 *  before an EPC's unsent draft → new to the stage and never chased → longest
 *  without a call → longest in the stage. */
function urgency(a: OpsCase, b: OpsCase, today: string, carried: Set<string>): number {
  const key = (c: OpsCase) => [
    carried.has(c.id) ? 0 : 1,
    c.followUpAt && c.followUpAt <= today ? 0 : 1,
    c.createdBy === "epc" && c.rawStatus === "draft" ? 1 : 0,
    c.stageHours < 48 && !c.lastContactedAt ? 0 : 1,
    c.lastContactedAt ? new Date(c.lastContactedAt).getTime() : 0,
    -c.stageHours,
  ];
  const ka = key(a), kb = key(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return 0;
}
// Which stages each board column can feed (the documents decide between them).
const COLUMN_STAGES: Record<string, TrackStage[]> = {
  phase1: ["second"], approved: ["approval", "first"], send_lender: ["lender"],
  docs_pending: ["lender", "login"], ready_login: ["login"],
};

/** The people who share a member's files: a Manager + his RMs. */
function sharers(me: { id: string; role: string | null }, users: TeamUser[]): { people: number; rms: Set<string> } {
  if (me.role === "MANAGER") {
    const rms = new Set(users.filter((u) => u.role === "OPERATIONS_USER" && u.parentUserId === me.id).map((u) => u.id));
    return { people: 1 + rms.size, rms };
  }
  const mine = users.find((u) => u.id === me.id);
  const hasManager = !!mine?.parentUserId && users.some((u) => u.id === mine.parentUserId && u.role === "MANAGER");
  return { people: hasManager ? 2 : 1, rms: new Set() };
}

async function readRows(ids: string[]): Promise<Record<string, TrackRow>> {
  if (!ids.length) return {};
  const { data, error } = await supabase().from("epc_applications").select(TRACK_SELECT).in("id", ids);
  if (error) throw new Error(error.message);
  return Object.fromEntries(((data ?? []) as unknown as Record<string, any>[]).map((r) => [r.id, toTrackRow(r)]));
}

/** The member's day: this browser's copy, else the one made today on another
 *  device, else made now (`epcIds`: today's new EPCs to call, lib/epc-calls). */
export async function loadMyDay(o: {
  me: { id: string; role: string | null }; cases: OpsCase[]; users: TeamUser[]; today: string;
  epcIds: () => Promise<string[]>;
}): Promise<DayCache> {
  const { me, cases, users, today } = o;
  // A kept copy counts only with something in it — this browser may hold an empty
  // one from an earlier version, or from someone else's login looking at this day.
  const kept = readDay(me.id, today);
  if (kept?.picks.length) return kept;

  const { data: recent, error } = await supabase().from("ops_track_picks").select(PICK_COLS)
    .eq("member_id", me.id).gte("day", addDays(today, -7)).order("day", { ascending: false }).limit(120);
  if (error) throw new Error(error.message);
  const rows = (recent ?? []) as Pick[];
  const todays = rows.filter((p) => p.day === today);
  if (todays.length) {
    const day = { picks: todays.sort((a, b) => a.rank - b.rank), rows: await readRows(todays.flatMap((p) => (p.case_id ? [p.case_id] : []))) };
    writeDay(me.id, today, day);
    return day;
  }

  // Yesterday's (the last working day's) files left undone come first.
  const lastDay = rows.find((p) => p.day < today)?.day;
  const carried = new Set(rows.filter((p) => p.day === lastDay && p.case_id && !p.done_at).map((p) => p.case_id!));

  const { people, rms } = sharers(me, users);
  const open = cases.filter((c) => (c.ownerUserId === me.id || (!!c.ownerUserId && rms.has(c.ownerUserId))) && isTrackable(c, today));
  const pool = (cols: string[]) => open.filter((c) => cols.includes(c.column ?? "")).length;
  const quota: Record<TrackStage, number> = {
    second: stageQuota(pool(["phase1"]), people),
    first: stageQuota(pool(["approved"]), people),
    approval: stageQuota(pool(["approved"]), people),
    lender: stageQuota(pool(["send_lender", "docs_pending"]), people),
    login: stageQuota(pool(["ready_login", "docs_pending"]), people),
  };
  // Per column, the most urgent few — a Manager leaves his RMs' most urgent to them.
  const inPlay: OpsCase[] = [];
  for (const [col, stages] of Object.entries(COLUMN_STAGES)) {
    const want = stages.reduce((n, s) => n + quota[s], 0);
    const ranked = open.filter((c) => c.column === col).sort((a, b) => urgency(a, b, today, carried));
    const own = ranked.filter((c) => c.ownerUserId === me.id);
    const theirs = ranked.filter((c) => c.ownerUserId !== me.id);
    inPlay.push(...[...own, ...theirs.slice(Math.min(theirs.length, want))].slice(0, want * 2 + 4));
  }
  const docRows = await readRows([...new Set(inPlay.map((c) => c.id))]);
  const candidates = inPlay
    .sort((a, b) => urgency(a, b, today, carried))
    .flatMap((c) => {
      const row = docRows[c.id];
      const stage = row ? stageFor(c, row) : null;
      if (!stage || !missingOf(stepsFor(stage, row, c.onHold)).length) return [];
      return [{ case_id: c.id, stage, col: c.column, carried: carried.has(c.id) }];
    });
  const epcs = await o.epcIds().catch(() => [] as string[]);
  const { data: made, error: e2 } = await supabase().rpc("track_start_day", { p_loans: candidates, p_quota: quota, p_epcs: epcs });
  if (e2) throw new Error(e2.message);
  const picks = ((made ?? []) as Pick[]).sort((a, b) => a.rank - b.rank);
  // A day made on another device a moment earlier comes back as is — its files may be outside this read.
  const missingRows = picks.flatMap((p) => (p.case_id && !docRows[p.case_id] ? [p.case_id] : []));
  const extra = missingRows.length ? await readRows(missingRows) : {};
  const day = { picks, rows: Object.fromEntries(picks.flatMap((p) => (p.case_id ? [[p.case_id, docRows[p.case_id] ?? extra[p.case_id]]] : [])).filter(([, r]) => !!r)) };
  // An empty day isn't kept: the next open tries again.
  if (picks.length) writeDay(me.id, today, day);
  return day;
}

/** Someone else's day (a Manager looking at his RM's, the boss at anyone's) — read
 *  only; kept in this browser for the day once it exists (not before: until the
 *  member opens My Day there is no day yet, and it must show when they do). */
export async function loadTheirDay(member: string, today: string): Promise<DayCache> {
  const kept = readDay(member, today);
  if (kept?.picks.length) return kept;
  const { data, error } = await supabase().from("ops_track_picks").select(PICK_COLS).eq("member_id", member).eq("day", today).order("rank");
  if (error) throw new Error(error.message);
  const picks = (data ?? []) as Pick[];
  const day = { picks, rows: await readRows(picks.flatMap((p) => (p.case_id ? [p.case_id] : []))) };
  if (picks.length) writeDay(member, today, day);
  return day;
}

// ── Done: the work shows ──
/** A file's work is done for the day when its documents are all in (or received by
 *  hand), the EPC was called or messaged today, or it moved on / closed. */
export function doneOf(p: Pick, c: OpsCase | null, steps: TrackStep[], today: string): DoneHow | null {
  if (p.done_how) return p.done_how;
  if (!c || c.column === "rejected" || c.column === "abort") return "closed";
  if (p.col && c.column !== p.col) return "moved";
  if (steps.length && !missingOf(steps).length) return "docs";
  if (c.lastContactedAt && istDay(c.lastContactedAt) === today) return "by_call";
  if (c.attentionAt && istDay(c.attentionAt) === today) return "by_message";
  return null;
}
/** Keep a done mark (the member's own day only). */
export async function saveDone(member: string, today: string, p: Pick, how: DoneHow): Promise<void> {
  editDay(member, today, (v) => ({ ...v, picks: v.picks.map((x) => (x.id === p.id ? { ...x, done_at: x.done_at ?? new Date().toISOString(), done_how: x.done_how ?? how } : x)) }));
  if (getBusiness()?.id !== member || p.done_at) return;
  await supabase().from("ops_track_picks").update({ done_at: new Date().toISOString(), done_how: how }).eq("id", p.id).is("done_at", null);
}

// ── Documents received by hand ──
/** Tick / untick a document received by hand (0156) — everyone on the team sees it
 *  on the file; it's a reminder to upload, never a gate. */
export async function setByHand(caseId: string, key: string, on: boolean): Promise<void> {
  const me = getBusiness()?.id;
  if (!me) throw new Error("Please log in again.");
  const db = supabase().from("loan_doc_by_hand");
  const { error } = on
    ? await db.insert({ application_id: caseId, doc_key: key, marked_by: me })
    : await db.delete().eq("application_id", caseId).eq("doc_key", key);
  if (error && !(on && error.code === "23505")) throw new Error(error.message);
  const reminder = EXTRA_TRANCHE1_DOCS.some((d) => d.category === key);
  void logLoanActivity(caseId, "doc_by_hand", {
    detail: `${stepLabel(key)} ${reminder ? (on ? "done" : "— done mark removed") : on ? "received by hand" : "— by hand mark removed"}`,
  });
  for (const [member, day] of keptDays()) {
    editDay(member, day, (v) => {
      const r = v.rows[caseId];
      if (!r) return v;
      const hand = on ? [...new Set([...r.hand, key])] : r.hand.filter((h) => h !== key);
      return { ...v, rows: { ...v.rows, [caseId]: { ...r, hand } } };
    });
  }
}

// ── Kept fresh from the loan's own pages, no request ──
/** The loan profile saw this file's documents: refresh its bar in today's list. */
export function noteTrackDocs(raw: Record<string, any>, categories: string[]): void {
  for (const [member, day] of keptDays()) {
    editDay(member, day, (v) => {
      const r = v.rows[raw.id];
      return r ? { ...v, rows: { ...v.rows, [raw.id]: toTrackRow(raw, categories, r.hand) } } : v;
    });
  }
}
/** A Partner Portal message went to the EPC about this file. */
export function noteMessaged(caseId: string): void {
  patchOpsCase("loan", caseId, { attentionAt: new Date().toISOString() });
}
/** "Called EPC for documents" — the trail on the file. */
export function logEpcCalled(caseId: string): void {
  void logLoanActivity(caseId, "epc_called", { detail: "Called EPC for documents" });
}

export { TRACK_STAGES };
