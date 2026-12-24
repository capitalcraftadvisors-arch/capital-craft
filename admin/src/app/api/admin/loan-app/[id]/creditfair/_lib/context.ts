// Credit Fair · the team's send routes (/api/admin/loan-app/<id>/creditfair/<action>):
// the parts every action shares. Each acts with the team member's own login (RLS;
// Cloud Run has no service key): the loan, its Credit Fair row (0165 / 0167), the
// step claims and results (0167 creditfair_claim_step / creditfair_save_step), and
// one Credit Fair call per request, each logged in lender_api_calls (never a body,
// never personal data). Build contract: creditfair-api/stage3-5-spec.md section 6.

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbAs, err, loadLoanRow, requireLogin } from "@/lib/api";
import type { JwtClaims } from "@/lib/jwt";
import { UUID_RE } from "@/lib/validators";
import { errText } from "@/lib/errors";
import { CF_ENDPOINTS, CF_NOT_SET_UP, CreditFairError, cfCall, cfConfig, logLenderCall, type CfConfig, type CfResult } from "@/lib/creditfair";
import { cfUniqueCustomerId } from "@/lib/creditfair-requests";
import type { CfDocRow } from "@/lib/creditfair-docs";
import { CF_APP_COLS, type CfAppRow, type CfStepReply, type CfStepResultInput } from "@/lib/creditfair-steps";
import { CF_EVENT_COLS, cfEventFilter, cfEventOf, type CfEvent, type CfEventRow } from "@/lib/creditfair-events";

export type CfCtx = {
  cfg: CfConfig;
  db: SupabaseClient;
  claims: JwtClaims;
  appId: string;
  loan: Record<string, any>;
  docs: CfDocRow[];
  epcName: string | null;
};

export const CF_LOAN_SELECT = "*, epc_business:epc_business_id(trade_name, legal_name, contact_name)";
export const CF_DOC_SELECT = "id, category, storage_path, file_name, mime_type, stored_size_bytes, created_at";

export const CF_BUSY = "Another send is running. Try again in a few minutes.";
export const CF_NO_ANSWER_LAST = "Credit Fair did not answer the last time. Check with Credit Fair before sending again.";

type RpcReply = { ok?: boolean; error?: string; row?: unknown; [k: string]: unknown };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const firstText = (...vs: unknown[]): string | null => {
  for (const v of vs) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
};

/** The login (team, or the main admin), the application id, the Credit Fair
 *  settings, the loan (and its documents when asked), then the refusals: a demo
 *  loan never goes to live, an aborted one is never sent. Answers the context,
 *  or the reply to send back. With Credit Fair not set up nothing is read. */
export async function cfContext(
  req: Request,
  appId: string,
  opts: { docs?: boolean; mainAdmin?: boolean; send?: boolean } = {},
): Promise<CfCtx | NextResponse> {
  const auth = await requireLogin(req, { role: opts.mainAdmin ? "main_admin" : "admin" });
  if (auth instanceof Response) return auth;
  if (!UUID_RE.test(appId)) return err("Invalid application id.", 400);
  const cfg = cfConfig();
  if (!cfg) return err(CF_NOT_SET_UP, 503);

  const db = dbAs(auth.token);
  const [loan, docs] = await Promise.all([
    loadLoanRow(db, appId, CF_LOAN_SELECT),
    opts.docs ? readDocs(db, appId) : Promise.resolve([] as CfDocRow[]),
  ]);
  if (loan instanceof Response) return loan;
  if (cfg.env === "live" && loan.is_demo === true) return err("Demo loans are not sent to Credit Fair live.", 403);
  if (opts.send && loan.aborted_at) return err("This application is aborted.", 409);

  const epc = isObj(loan.epc_business) ? loan.epc_business : {};
  const epcName = firstText(epc.trade_name, epc.legal_name, epc.contact_name);
  return { cfg, db, claims: auth.claims, appId, loan, docs, epcName };
}

async function readDocs(db: SupabaseClient, appId: string): Promise<CfDocRow[]> {
  const { data, error } = await db
    .from("user_application_docs")
    .select(CF_DOC_SELECT)
    .eq("application_id", appId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as CfDocRow[];
}

const APP_KEYS = CF_APP_COLS.split(",").map((s) => s.trim()).filter(Boolean);

// A row the database functions answer (to_jsonb of the whole row) in the shape
// the window and the box read (CF_APP_COLS): the same as readRow gives.
function appRowOf(v: unknown): CfAppRow {
  if (!isObj(v) || v.id == null) throw new Error("Credit Fair record not read.");
  const out: Record<string, unknown> = {};
  for (const k of APP_KEYS) out[k] = v[k] ?? null;
  out.steps = isObj(v.steps) ? v.steps : {};
  out.links = isObj(v.links) ? v.links : {};
  out.docs_verified = isObj(v.docs_verified) ? v.docs_verified : {};
  return out as unknown as CfAppRow;
}

async function rpcReply(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<RpcReply> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return (isObj(data) ? data : {}) as RpcReply;
}

/** A team function of 0167 that answers `{ ok, row }` (save_refresh, clear_step):
 *  the row, or the function's refusal. A database error throws. */
export async function rpcRow(
  ctx: CfCtx, fn: string, args: Record<string, unknown>,
): Promise<{ ok: true; row: CfAppRow } | { ok: false; error: string }> {
  const r = await rpcReply(ctx.db, fn, args);
  return r.ok ? { ok: true, row: appRowOf(r.row) } : { ok: false, error: r.error ?? "not_saved" };
}

/** The loan's Credit Fair row for this env, or null (nothing sent yet). */
export async function readRow(ctx: CfCtx): Promise<CfAppRow | null> {
  const { data, error } = await ctx.db
    .from("creditfair_applications")
    .select(CF_APP_COLS)
    .eq("application_id", ctx.appId)
    .eq("env", ctx.cfg.env)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? appRowOf(data) : null;
}

/** The loan's Credit Fair row for this env, made when missing (creditfair_open). */
export async function openRow(ctx: CfCtx): Promise<CfAppRow> {
  const r = await rpcReply(ctx.db, "creditfair_open", {
    p_application_id: ctx.appId,
    p_env: ctx.cfg.env,
    p_unique_customer_id: cfUniqueCustomerId(ctx.loan),
  });
  if (!r.ok) throw new Error(r.error ?? "Credit Fair record not made.");
  return appRowOf(r.row);
}

/** Takes a step before its call, so it is never sent twice at once. Answers the
 *  row, `{ done: row }` (Create already made, or the step already sent: a Send
 *  window opened before another finished), or the refusal: another send running,
 *  or no answer last time. `again`: an after-approval action sent as often as
 *  asked (co-applicant again, change offer, references). */
export async function claimStep(
  ctx: CfCtx, rowId: number, step: string, once = false, again = false,
): Promise<CfAppRow | { done: CfAppRow } | NextResponse> {
  const r = await rpcReply(ctx.db, "creditfair_claim_step", { p_id: rowId, p_step: step, p_once: once, p_again: again });
  if (r.ok) return appRowOf(r.row);
  switch (r.error) {
    case "busy": return err(CF_BUSY, 409);
    case "unknown": return err(CF_NO_ANSWER_LAST, 409);
    case "done": return { done: appRowOf(r.row) };
    case "not_found": return err("Not found.", 404);
    default: throw new Error(r.error ?? "Step not started.");
  }
}

/** What a step ended in: Credit Fair's answer (cfStepResult), or skipped (nothing to send). */
export type CfSaveResult = Omit<CfStepResultInput, "state"> & { state: CfStepResultInput["state"] | "skipped"; n?: number };

/** A step's result (and what Credit Fair gave back: number, CIF, offer). Tried a
 *  second time on a database error: saving the same result twice changes nothing,
 *  and a lost result would leave the step "sending". */
export async function saveStep(
  ctx: CfCtx, rowId: number, step: string, result: CfSaveResult, fields: Record<string, unknown> = {},
): Promise<CfAppRow> {
  const args = {
    p_id: rowId,
    p_step: step,
    p_result: { state: result.state, code: result.code, text: result.text, http: result.http, ...(result.n != null ? { n: result.n } : {}) },
    p_fields: fields,
  };
  let reply: RpcReply;
  try {
    reply = await rpcReply(ctx.db, "creditfair_save_step", args);
  } catch {
    reply = await rpcReply(ctx.db, "creditfair_save_step", args);
  }
  if (!reply.ok) throw new Error(reply.error ?? "Step not saved.");
  return appRowOf(reply.row);
}

// The loan's own personal values Credit Fair's words may repeat (a validation error often
// quotes the value it refuses): never logged (lender_api_calls holds no personal data) or kept
// on a step. PANs, Aadhaar numbers, mobiles, emails, names, the account and K numbers.
const LOAN_PERSONAL_COLS = [
  "borrower_pan", "coapp_pan", "aadhaar_number", "coapp_aadhaar_number", "borrower_mobile", "coapp_mobile",
  "aadhaar_linked_mobile", "borrower_email", "coapp_email", "borrower_name", "aadhaar_name", "coapp_name",
  "coapp_aadhaar_name", "bank_account_holder", "borrower_father_name", "coapp_father_name", "bank_account_no", "ca_number",
] as const;

export function loanPersonalValues(loan: Record<string, unknown>): string[] {
  return LOAN_PERSONAL_COLS.map((c) => loan[c]).filter((v): v is string | number => typeof v === "string" || typeof v === "number")
    .map((v) => String(v).trim()).filter((v) => v.length >= 3);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Typed values (the loan's own, reference names / phones) taken out of Credit Fair's words
// before they are logged or kept, in case their reply repeats them. A number anywhere, also
// written with spaces or dashes (an Aadhaar as 1234 5678 9012, a mobile after +91); any other
// value as a whole word, so a short name never cuts into another word. The longest first, so a
// name inside a longer one goes whole.
export function redactText(s: string | null, values: readonly string[] | undefined): string | null {
  if (s == null || !values?.length) return s;
  let out = s;
  for (const v of [...new Set(values.map((x) => x.trim()))].sort((a, b) => b.length - a.length)) {
    if (v.length < 3) continue;
    const digits = v.replace(/[\s-]/g, "");
    const pattern = /^\d{6,}$/.test(digits)
      ? digits.split("").join("[\\s-]?")
      : `(?<![A-Za-z0-9])${escapeRe(v).replace(/\s+/g, "\\s+")}(?![A-Za-z0-9])`;
    out = out.replace(new RegExp(pattern, "gi"), "***");
  }
  return out;
}

export type CfCallOutcome<T> = {
  res: CfResult<T> | null;
  /** The reason there was no reply (safe to show), else null. */
  thrown: string | null;
  /** The sign-in failed with an answer, so the call itself was never made (a
   *  Create / DA in that case is not "no answer": nothing reached Credit Fair). */
  notSent: boolean;
};

/** One Credit Fair call (cfCall) and its line in the call log: action = the
 *  endpoint key (or `action`, e.g. "uploadDocument:PAN"), the status, code and
 *  text, request id, time taken, who; never the body. The loan's own personal
 *  values (loanPersonalValues) and `redact` are taken out of Credit Fair's text
 *  first, so neither the log nor a step keeps them. Never throws for Credit Fair's sake. */
export async function callCf<T = unknown>(
  ctx: CfCtx,
  key: keyof typeof CF_ENDPOINTS,
  opts: { body?: unknown; query?: Record<string, string>; timeoutMs?: number; action?: string; redact?: readonly string[] } = {},
): Promise<CfCallOutcome<T>> {
  const started = Date.now();
  let res: CfResult<T> | null = null;
  let thrown: string | null = null;
  let notSent = false;
  let errHttp: number | null = null, errCode: string | null = null, errReq: string | null = null;
  try {
    res = await cfCall<T>(ctx.cfg, CF_ENDPOINTS[key], { body: opts.body, query: opts.query, timeoutMs: opts.timeoutMs });
  } catch (e) {
    thrown = errText(e) || "Credit Fair did not answer.";
    if (e instanceof CreditFairError) {
      errHttp = e.httpStatus;
      errCode = e.returnCode;
      errReq = e.requestId;
      // cfFetch throws with an http status only when the sign-in answered with a refusal.
      notSent = e.httpStatus != null;
    }
  }
  const redact = [...loanPersonalValues(ctx.loan), ...(opts.redact ?? [])];
  if (res) res = { ...res, returnText: redactText(res.returnText, redact) };
  thrown = redactText(thrown, redact);
  await logLenderCall(ctx.db, {
    env: ctx.cfg.env,
    application_id: ctx.appId,
    direction: "out",
    action: opts.action ?? key,
    http_status: res ? res.httpStatus : errHttp,
    return_code: res ? res.returnCode : errCode,
    return_text: res ? res.returnText : null,
    request_id: res ? res.requestId : errReq,
    ok: res?.ok === true,
    duration_ms: res ? res.durationMs : Date.now() - started,
    actor_id: ctx.claims.business_id ?? null,
    error: thrown,
  });
  return { res, thrown, notSent };
}

/** Credit Fair has approved this loan's EPC (Stakeholders → EPC lender status). */
export async function epcApprovedForCf(ctx: CfCtx): Promise<boolean> {
  const businessId = ctx.loan.epc_business_id;
  if (!businessId) return false;
  const { data, error } = await ctx.db
    .from("epc_lender_status")
    .select("approved")
    .eq("business_id", businessId)
    .eq("lender", "creditfair")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { approved?: unknown } | null)?.approved === true;
}

export type CfLenderRow = { docs_sent_at: string | null; approved_at: string | null; rejected_at: string | null };

/** Credit Fair's lender row on this loan (loan_application_lenders): sent, approved, rejected; null when none. */
export async function readCfLender(ctx: CfCtx): Promise<CfLenderRow | null> {
  const { data, error } = await ctx.db
    .from("loan_application_lenders")
    .select("docs_sent_at, approved_at, rejected_at")
    .eq("application_id", ctx.appId)
    .eq("lender_key", "creditfair")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as CfLenderRow | null) ?? null;
}

/** The row's Credit Fair updates, newest first (the last 50). */
export async function readEvents(ctx: CfCtx, row: CfAppRow): Promise<CfEvent[]> {
  const { data, error } = await ctx.db
    .from("creditfair_webhook_events")
    .select(CF_EVENT_COLS)
    .eq("env", row.env)
    .or(cfEventFilter(row))
    .order("id", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as CfEventRow[]).map(cfEventOf);
}

/** Links this row's events and applies what is still to apply (0167
 *  creditfair_apply_pending, under the auto_apply switch). Best effort: the row
 *  as it was on any failure; read again only when something was applied. */
export async function applyPending(ctx: CfCtx, row: CfAppRow): Promise<CfAppRow> {
  try {
    const r = await rpcReply(ctx.db, "creditfair_apply_pending", { p_cf_app_id: row.id });
    if (r.ok && Number(r.applied) > 0) return (await readRow(ctx)) ?? row;
  } catch (e) {
    console.warn("[creditfair] apply_pending:", errText(e));
  }
  return row;
}

/** A step's reply: always 200 with the step and the row, so the window shows
 *  Credit Fair's own words for a failed step. */
export function stepReply(key: string, row: CfAppRow): NextResponse {
  const body: CfStepReply = { ok: true, key, step: row.steps[key], row };
  return NextResponse.json(body);
}

/** Refuses a step that needs Credit Fair's application number before there is one. */
export const needNumber = (row: CfAppRow | null): NextResponse | null =>
  row?.application_no ? null : err("Send the application first.", 409);
