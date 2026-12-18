// EPC service calls (0155): every month the Capital Craft team calls every live EPC
// partner and each of its people (the owner + every active team member). Not
// urgent work: to ask about any issue with our team and why their business with us
// isn't growing (the user, 10/12/2026). Each EPC has one caller, a Manager or an RM
// (Manish, Malvika), kept in the database; each gets 3 new EPCs a day (all their
// people), fixed for the day in My Day's list (0156), plus the follow-ups of calls
// nobody picked up (12/12/2026: fewer calls a day, every EPC still called each
// month). Kept separate in the database too: an RM only ever receives her own EPCs
// and calls. One read a day (team_epc_call_board, kept in the tab until midnight);
// a logged call joins the copy in hand, no reload.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { getCached, setCached } from "./list-cache";

export const CALL_OUTCOMES = ["connected", "no_answer", "busy", "switched_off", "call_back", "wrong_number"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = {
  connected: "Spoke to them", no_answer: "Didn't pick up", busy: "Busy", switched_off: "Switched off",
  call_back: "Asked to call back", wrong_number: "Wrong number",
};
/** The follow-up a call suggests, in days (null = none). */
export const CALL_NEXT_IN: Record<CallOutcome, number | null> = {
  connected: null, no_answer: 1, busy: 1, switched_off: 1, call_back: 1, wrong_number: null,
};

/** Any issue with our team (asked on every call that connects). */
export const CALL_ISSUES = {
  none: "No issue", slow_response: "Slow response", docs: "Too many documents", approval_time: "Approval takes long",
  rejections: "Loans rejected", disbursement: "Disbursement delay", reach: "Hard to reach us", portal: "Partner Portal", other: "Other",
} as const;
/** Why their business with us isn't growing. */
export const CALL_REASONS = {
  growing: "Business is growing", few_customers: "Few customers now", cash: "Customers pay cash",
  other_financier: "Using another financier", rate: "Interest rate", process: "Our process is slow",
  eligibility: "Customers don't qualify", season: "Slow season", support: "Wants more support", other: "Other",
} as const;
export type CallIssue = keyof typeof CALL_ISSUES;
export type CallReason = keyof typeof CALL_REASONS;

/** New EPCs a caller gets a day (each with all its people). */
export const NEW_EPCS_A_DAY = 3;

export type CallRole = "OWNER" | "CEO" | "ADMIN" | "SALES" | "VIEWER" | "SITE";
export const CALL_ROLE_LABEL: Record<CallRole, string> = { OWNER: "Owner", CEO: "CEO", ADMIN: "Manager", SALES: "Sales", VIEWER: "Viewer", SITE: "Site staff" };
export type CallPerson = { memberId: string | null; name: string; mobile: string | null; role: CallRole };
export type CallEpc = {
  id: string; name: string; city: string | null; callerId: string;
  loans90d: number; loansTotal: number; lastLoanAt: string | null; people: CallPerson[];
};
export type EpcCall = {
  id: string; businessId: string; memberId: string | null; personName: string; personRole: CallRole;
  outcome: CallOutcome; calledBy: string; calledAt: string; followUpOn: string | null;
  issues: string[]; reasons: string[]; note: string | null;
};
/** What the signed-in member may see (team_epc_call_board): the callers, their EPCs and calls. */
export type CallBoard = { month: string; callers: { id: string; name: string }[]; epcs: CallEpc[]; calls: EpcCall[] };

const TTL = 24 * 3600_000;
const boardKey = () => `epccalls.${getBusiness()?.id ?? ""}.${istDay(new Date().toISOString())}`;

/** The EPC Calls tab's data (one read a day, kept in the tab; your own calls join it). */
let inFlight: Promise<CallBoard> | null = null; // My Day's list and the calls tab ask at once: one read
export async function fetchCallBoard(force = false): Promise<CallBoard> {
  if (!force) {
    const hit = getCached<CallBoard>(boardKey(), TTL);
    if (hit) return hit;
    if (inFlight) return inFlight;
  }
  inFlight = (async () => {
    const { data, error } = await supabase().rpc("team_epc_call_board");
    if (error) throw new Error(error.message);
    const board = data as CallBoard;
    setCached(boardKey(), board);
    return board;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

/** The board with a call just logged (kept in the tab like the read). */
export function withCall(board: CallBoard, call: EpcCall): CallBoard {
  const next = { ...board, calls: [...board.calls, call] };
  setCached(boardKey(), next);
  return next;
}

export type NewCall = {
  epcId: string; person: CallPerson; outcome: CallOutcome;
  issues: string[]; reasons: string[]; note: string; followUpOn: string | null;
};
/** Save a call as the signed-in team member. */
export async function logEpcCall(n: NewCall): Promise<EpcCall> {
  const by = getBusiness()?.id;
  if (!by) throw new Error("Please log in again.");
  const note = n.note.trim() || null;
  const { data, error } = await supabase().from("epc_service_calls").insert({
    business_id: n.epcId, member_id: n.person.memberId, person_name: n.person.name, person_mobile: n.person.mobile,
    person_role: n.person.role, called_by: by, outcome: n.outcome, issues: n.issues, reasons: n.reasons,
    note, follow_up_on: n.followUpOn,
  }).select("id, called_at").single();
  if (error) throw new Error(error.message);
  const row = data as { id: string; called_at: string };
  return {
    id: row.id, businessId: n.epcId, memberId: n.person.memberId, personName: n.person.name, personRole: n.person.role,
    outcome: n.outcome, calledBy: by, calledAt: row.called_at, followUpOn: n.followUpOn,
    issues: n.issues, reasons: n.reasons, note,
  };
}

// ── Today's list ─────────────────────────────────────────────────────────────
export const personKey = (epcId: string, memberId: string | null) => `${epcId}:${memberId ?? "owner"}`;
// A call's person: a member, the owner, or someone no longer on the team (matches nobody).
const callKey = (c: EpcCall) =>
  c.memberId ? personKey(c.businessId, c.memberId) : c.personRole === "OWNER" ? personKey(c.businessId, null) : `${c.businessId}:gone:${c.id}`;
/** The India-time date ("YYYY-MM-DD") of a timestamp. */
export const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));

export type CallTask = {
  key: string; epc: CallEpc; person: CallPerson; caller: string; kind: "followup" | "new";
  prev: EpcCall | null;   // the last call before today
  last: EpcCall | null;   // the last call (today's, once called)
  calledToday: boolean;
};
export type CallDay = {
  followUps: CallTask[];  // didn't pick up / asked to call back, due today or before (ticked once called today)
  batch: CallTask[];      // today's new EPCs, all their people (fixed for the day)
  doneToday: number;      // calls logged today
  people: number; reached: number; epcs: number; epcsReached: number; // this month
  monthCalls: EpcCall[];  // this month's calls
};

/** EPCs that most need a call first: had loans but none in 90 days, then never
 *  filed one, then the active ones; the longest-quiet first. */
function epcOrder(a: CallEpc, b: CallEpc): number {
  const r = (e: CallEpc) => (e.loans90d > 0 ? 2 : e.loansTotal > 0 ? 0 : 1);
  return r(a) - r(b) || (a.lastLoanAt ?? "").localeCompare(b.lastLoanAt ?? "") || a.name.localeCompare(b.name);
}

/** Today's new EPCs for a caller, in order — what My Day's list keeps for the day. */
export function newEpcIds(board: CallBoard, scope: string, today: string): string[] {
  return [...new Set(buildCallDay(board, scope, today).batch.map((t) => t.epc.id))];
}

/** The day for one caller (or every EPC: `scope` null). The lists come from the
 *  calls made before today, so they hold all day; today's calls only tick them.
 *  `fixed`: today's new EPCs as kept in My Day's list (0156) — else the first
 *  NEW_EPCS_A_DAY in order. */
export function buildCallDay(board: CallBoard, scope: string | null, today: string, fixed?: string[] | null): CallDay {
  const month = board.month.slice(0, 10);
  const epcs = board.epcs.filter((e) => scope == null || e.callerId === scope).sort(epcOrder);
  const inScope = new Set(epcs.map((e) => e.id));
  const calls = board.calls.filter((c) => inScope.has(c.businessId));
  const byPerson = new Map<string, EpcCall[]>();
  for (const c of calls) {
    const k = callKey(c);
    const list = byPerson.get(k);
    if (list) list.push(c); else byPerson.set(k, [c]);
  }

  const followUps: CallTask[] = [];
  const fresh: CallTask[][] = []; // per EPC, in order: people not tried yet this month
  let people = 0, reached = 0, epcsReached = 0;
  for (const epc of epcs) {
    const chunk: CallTask[] = [];
    let all = epc.people.length > 0;
    for (const person of epc.people) {
      people++;
      const key = personKey(epc.id, person.memberId);
      const mine = byPerson.get(key) ?? [];
      const before = mine.filter((c) => istDay(c.calledAt) < today);
      const prev = before[before.length - 1] ?? null;
      const last = mine[mine.length - 1] ?? null;
      if (mine.some((c) => c.outcome === "connected" && istDay(c.calledAt) >= month)) reached++; else all = false;
      const task: CallTask = {
        key, epc, person, caller: epc.callerId, kind: "new", prev, last,
        calledToday: mine.some((c) => istDay(c.calledAt) === today),
      };
      const owed = prev && prev.outcome !== "connected" ? prev.followUpOn : null;
      if (owed && owed <= today) followUps.push({ ...task, kind: "followup" });
      else if (!owed && !before.some((c) => istDay(c.calledAt) >= month)) chunk.push(task);
    }
    if (all) epcsReached++;
    if (chunk.length) fresh.push(chunk);
  }

  const batch = (fixed
    ? fixed.map((id) => fresh.find((ch) => ch[0].epc.id === id)).filter((ch): ch is CallTask[] => !!ch)
    : fresh.slice(0, NEW_EPCS_A_DAY)).flat();
  const monthCalls = calls.filter((c) => istDay(c.calledAt) >= month);
  return {
    followUps: followUps.sort((a, b) => (a.prev?.followUpOn ?? "").localeCompare(b.prev?.followUpOn ?? "")),
    batch,
    doneToday: monthCalls.filter((c) => istDay(c.calledAt) === today).length,
    people, reached, epcs: epcs.length, epcsReached, monthCalls,
  };
}

/** How many times each tag was said on this month's calls that connected, most first. */
export function tagCounts(calls: EpcCall[], field: "issues" | "reasons"): { key: string; n: number }[] {
  const m = new Map<string, number>();
  for (const c of calls) if (c.outcome === "connected") for (const t of c[field]) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
}
