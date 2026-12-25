// Credit Fair · the send steps of one loan: what is still to send, in what order,
// and how each Credit Fair answer is read. Pure: safe in the browser and on the
// server. The steps are saved on creditfair_applications.steps (migration 0167:
// creditfair_claim_step before each call, creditfair_save_step after it), so a Send
// that stopped carries on from the first step not done.
//
//   create → coapp (with a co-applicant) → bank → each document → ebill (grid-connected
//   with a K number) → consent
//
// Create Customer is never sent twice on its own: Credit Fair refuses the same customer
// for 3 months. A Create with no clear answer is "unknown" and blocks every further
// Create until the main admin clears it after checking with Credit Fair, or a webhook
// names the application by our uniqueCustomerId (0167 then marks it done).

import type { CfEnv, CfResult } from "./creditfair";
import type { CfDocItem } from "./creditfair-docs";
import type { CfOffer } from "./creditfair-events";
import type { CfLoan } from "./creditfair-map";
import { cfEbillApplies } from "./creditfair-requests";
import { hasCoapp } from "./loan-doc-checklist";
import { PROD_SUPABASE_URL, SUPABASE_URL } from "./supabase-config";

// ── Which Credit Fair env a database holds ──────────────────────────

/** A URL's host name, or null when it isn't a URL. */
export function urlHost(url: string | null | undefined): string | null {
  try { return new URL(String(url ?? "").trim()).hostname; } catch { return null; }
}

/** The URL is the PROD Supabase project's (lib/supabase-config), by its host. */
export function isProdSupabase(url: string | null | undefined): boolean {
  const host = urlHost(url);
  return !!host && host === urlHost(PROD_SUPABASE_URL);
}

/** The Credit Fair env whose rows this build's database holds: live on the PROD project, uat on any
 *  other (lib/creditfair cfConfig allows no other pairing). The Credit Fair box reads only that row. */
export const cfDbEnv = (): CfEnv => (isProdSupabase(SUPABASE_URL) ? "live" : "uat");

/** Credit Fair's API on the live site: off until Credit Fair's live key is saved on Cloud Run
 *  (then set true and deploy). A build on TEST (localhost, UAT) always has it. Off, the loan
 *  profile shows no Send to Credit Fair button and no Credit Fair box, and reads nothing for them. */
export const CF_LIVE_ON = false;
export const cfOnHere = (): boolean => cfDbEnv() === "uat" || CF_LIVE_ON;

export type CfStepState = "sending" | "done" | "failed" | "unknown" | "skipped";
export type CfStepRecord = { state: CfStepState; at: string; code?: string; text?: string; http?: number; by?: string; n?: number };
export type CfLinkKey = "esign" | "enach" | "vkyc" | "bank_statement" | "account_aggregator";
export type CfLinks = Partial<Record<CfLinkKey, string>>;

/** A loan's Credit Fair row (creditfair_applications, 0165 + 0167), as CF_APP_COLS reads it. */
export type CfAppRow = {
  id: number; application_id: string | null; env: CfEnv; application_no: string | null; cif: number | null; coif: number | null;
  offer_id: string | null; unique_customer_id: string | null; last_type: string | null; last_status: string | null;
  last_status_at: string | null; steps: Record<string, CfStepRecord>; links: CfLinks; utr: string | null; rfd_at: string | null;
  nach_status: string | null; vkyc_status: string | null; agreement_status: string | null; merchant_comment: string | null;
  merchant_comment_at: string | null; docs_verified: Record<string, { status: string | null; reason: string | null; at: string }>;
  last_refreshed_at: string | null; created_at: string; updated_at: string;
};
export const CF_APP_COLS = "id, application_id, env, application_no, cif, coif, offer_id, unique_customer_id, last_type, last_status, last_status_at, steps, links, utr, rfd_at, nach_status, vkyc_status, agreement_status, merchant_comment, merchant_comment_at, docs_verified, last_refreshed_at, created_at, updated_at";

export type CfPlanKind = "create" | "coapp" | "bank" | "doc" | "ebill" | "consent";
export const CF_STEP_LABEL: Record<Exclude<CfPlanKind, "doc">, string> = {
  create: "Application", coapp: "Co-applicant", bank: "Bank details", ebill: "Electricity bill", consent: "Consent",
};
/** The route each plan kind calls: /api/admin/loan-app/<id>/creditfair/<action>. */
export const CF_ACTION_OF: Record<CfPlanKind, string> = {
  create: "create", coapp: "coapp", bank: "bank", doc: "document", ebill: "ebill", consent: "consent",
};

export type CfPlanItem = { key: string; kind: CfPlanKind; label: string; state: "todo" | CfStepState;
  text: string | null; note: string | null; ref?: string };

/** A claim older than this got no answer back (0167 creditfair_claim_step and _clear_step: 7 minutes).
 *  Longer than the longest single call (lib/creditfair CF_LONGEST_CALL_MS, a test keeps it so). */
export const CF_SENDING_STALE_MS = 7 * 60_000;

// A step's state for the plan. A "sending" left over from a call that never came back
// (older than CF_SENDING_STALE_MS): the Create may have gone through, so it is
// "unknown" (as the next claim makes it); any other step is sent again.
function stateOf(kind: CfPlanKind, rec: CfStepRecord | undefined, now: number): { state: CfPlanItem["state"]; text: string | null } {
  if (!rec?.state) return { state: "todo", text: null };
  const t = rec.text ? String(rec.text) : null;
  if (rec.state === "sending") {
    const at = Date.parse(rec.at);
    if (Number.isFinite(at) && now - at > CF_SENDING_STALE_MS) {
      return kind === "create" ? { state: "unknown", text: t } : { state: "failed", text: t };
    }
  }
  return { state: rec.state, text: t };
}

/** create, coapp (hasCoapp), bank, doc:<ref> per item, ebill (cfEbillApplies), consent; state / text from
 *  `steps`, note from `notes` (the preview's "Over 18 MB" etc., by step key or ref). */
export function cfPlan(
  l: CfLoan,
  docs: readonly CfDocItem[],
  steps: Record<string, CfStepRecord> | null | undefined,
  notes: Record<string, string> = {},
): CfPlanItem[] {
  const now = Date.now();
  const saved = steps ?? {};
  const item = (key: string, kind: CfPlanKind, label: string, ref?: string): CfPlanItem => ({
    key, kind, label, ...stateOf(kind, saved[key], now), note: notes[key] ?? (ref ? notes[ref] : undefined) ?? null, ...(ref ? { ref } : {}),
  });
  const plan: CfPlanItem[] = [item("create", "create", CF_STEP_LABEL.create)];
  if (hasCoapp(l)) plan.push(item("coapp", "coapp", CF_STEP_LABEL.coapp));
  plan.push(item("bank", "bank", CF_STEP_LABEL.bank));
  for (const d of docs) plan.push(item(`doc:${d.ref}`, "doc", d.label, d.ref));
  if (cfEbillApplies(l)) plan.push(item("ebill", "ebill", CF_STEP_LABEL.ebill));
  plan.push(item("consent", "consent", CF_STEP_LABEL.consent));
  return plan;
}

/** What stops a Send: a Create with no clear answer ("unknown"), or a step being sent now ("sending"). */
export function cfPlanBlock(plan: readonly CfPlanItem[]): "unknown" | "sending" | null {
  if (plan.some((p) => p.kind === "create" && p.state === "unknown")) return "unknown";
  return plan.some((p) => p.state === "sending") ? "sending" : null;
}

/** The steps a Send runs: not sent yet or failed, in order; none while blocked. */
export function cfToRun(plan: readonly CfPlanItem[]): CfPlanItem[] {
  return cfPlanBlock(plan) ? [] : plan.filter((p) => p.state === "todo" || p.state === "failed");
}

/** Every step is done or skipped. */
export function cfPlanDone(plan: readonly CfPlanItem[]): boolean {
  return plan.every((p) => p.state === "done" || p.state === "skipped");
}

// ── Reading Credit Fair's answers ───────────────────────────────────

export type CfResultLike = Pick<CfResult, "ok" | "httpStatus" | "returnCode" | "returnText" | "data">;

export type CfCreateOutcome =
  | { kind: "created"; applicationNo: string; cif: number | null; coif: number | null; code: string | null; text: string | null }
  | { kind: "refused"; code: string | null; text: string; http: number; dedupe: boolean }
  | { kind: "unknown"; text: string; http: number | null };

/** Create Customer's "3 months" refusal. */
export const CF_DEDUPE_CODE = "401005";
const NO_ANSWER = "Credit Fair did not answer.";
const NOT_ACCEPTED = "Credit Fair did not accept it.";
const TEXT_MAX = 300;
const capText = (s: string) => s.slice(0, TEXT_MAX);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const idText = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
// A CIF / COIF: a whole number over 0 (their 0 = none).
const fileNo = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,18}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** How a Create Customer call went:
 *   created  a success with an applicationNo (keep it, the CIF and the COIF);
 *   refused  an error code with HTTP < 500: no application was made, so the team may fix it
 *            and Send again (never automatic). dedupe = the 3-month refusal (401005);
 *   unknown  no answer (`thrown`), HTTP ≥ 500, or a success without an applicationNo: an
 *            application may exist, so no Create goes again until it is checked. */
export function cfCreateOutcome(res: CfResultLike | null, thrown?: string | null): CfCreateOutcome {
  if (thrown || !res) return { kind: "unknown", text: capText(thrown || NO_ANSWER), http: null };
  const data = isObj(res.data) ? res.data : {};
  const inner = isObj(data.data) ? data.data : {};
  if (res.ok) {
    const applicationNo = idText(data.applicationNo) ?? idText(inner.applicationNo);
    if (!applicationNo) return { kind: "unknown", text: capText(res.returnText ?? "Credit Fair gave no application number."), http: res.httpStatus };
    return {
      kind: "created", applicationNo: applicationNo.slice(0, 64),
      cif: fileNo(data.cif ?? inner.cif), coif: fileNo(data.coif ?? inner.coif),
      code: res.returnCode, text: res.returnText ? capText(res.returnText) : null,
    };
  }
  if (res.httpStatus >= 500) return { kind: "unknown", text: capText(res.returnText ?? NO_ANSWER), http: res.httpStatus };
  const text = capText(res.returnText ?? NOT_ACCEPTED);
  return { kind: "refused", code: res.returnCode, text, http: res.httpStatus, dedupe: res.returnCode === CF_DEDUPE_CODE || /3 months/i.test(text) };
}

/** Update Application's success that still failed the e-bill name match. */
export const CF_FUZZY_FAIL_RE = /name mentioned on the e-?bill/i;

export type CfStepResultInput = { state: "done" | "failed" | "unknown"; code: string | null; text: string | null; http: number | null };

/** How any other call went. `once` (DA confirmation): no answer or HTTP ≥ 500 is "unknown" (it
 *  may have gone through and can't go twice). `coapp`: a success whose text says the name must be
 *  the one on the e-bill is "failed" (the team corrects the name and sends again). */
export function cfStepResult(res: CfResultLike | null, thrown?: string | null, opts: { once?: boolean; coapp?: boolean } = {}): CfStepResultInput {
  if (thrown || !res) return { state: opts.once ? "unknown" : "failed", code: null, text: capText(thrown || NO_ANSWER), http: null };
  const text = res.returnText ? capText(res.returnText) : null;
  if (res.ok && !(opts.coapp && CF_FUZZY_FAIL_RE.test(res.returnText ?? ""))) return { state: "done", code: res.returnCode, text, http: res.httpStatus };
  if (res.ok) return { state: "failed", code: res.returnCode, text, http: res.httpStatus };
  if (opts.once && res.httpStatus >= 500) return { state: "unknown", code: res.returnCode, text: text ?? NO_ANSWER, http: res.httpStatus };
  return { state: "failed", code: res.returnCode, text: text ?? NOT_ACCEPTED, http: res.httpStatus };
}

// ── What the routes answer ──────────────────────────────────────────

export type CfPreviewSection = { title: string; rows: [string, string][] };
export type CfPreview = { ok: true; env: CfEnv; epcApproved: boolean; row: CfAppRow | null;
  missing: { key: string; label: string; who: string }[]; problems: string[]; sections: CfPreviewSection[];
  plan: CfPlanItem[]; offers: CfOffer[]; offersError: string | null; offerId: string | null };
export type CfStepReply = { ok: true; key: string; step: CfStepRecord; row: CfAppRow };
