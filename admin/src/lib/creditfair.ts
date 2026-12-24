// Credit Fair (mConnect V2) · the server side of the API: settings, sign-in
// token, one call helper, reading their replies, the call log. Server-only (API
// routes); env is read only inside functions, so tests can import it.
//
// Settings (Cloud Run; none of them in the repo):
//   CREDITFAIR_ENV              uat | live
//   CREDITFAIR_BASE_URL         https://… (UAT: https://mconnectuat.creditfair.in)
//   CREDITFAIR_SECRET_KEY_UAT   the secret key (Secret Manager, same name) swapped for a
//   CREDITFAIR_SECRET_KEY_LIVE  token at /get-token: the one of CREDITFAIR_ENV
//                               (CF_SECRET_KEY_ENV), else the old CREDITFAIR_SECRET_KEY,
//                               so a laptop set to uat never picks up a live key
//   CREDITFAIR_TOKEN_TTL_SEC    optional, how long a token is reused (default 1800, 60..86400)
//   CREDITFAIR_PRODUCT_NAME     optional, Create Customer productName (up to 40 characters)
//   CREDITFAIR_CENTRE_ID        optional, Create Customer centreID (a whole number)
// Any one of the first three missing → cfConfig() is null and a route replies 503
// CF_NOT_SET_UP. "live" works only on a build that talks to the PROD database and
// never with the UAT address; "uat" only on a build that talks to another database
// (TEST, where the UAT webhooks are stored), so each database holds one env's rows
// (lib/creditfair-steps cfDbEnv).
//
// Where each key comes from (24/12/2026, stage3-5-spec.md section 1). Never print a key:
//   localhost (UAT through the relay below; the laptop is on the TEST database, where
//   UAT webhook events are stored too): in the .env.local of the folder `npm run dev`
//   runs in, CREDITFAIR_ENV=uat, CREDITFAIR_RELAY_URL, CREDITFAIR_RELAY_KEY and
//   CREDITFAIR_SECRET_KEY_UAT, each copied from Secret Manager in PowerShell without
//   showing it, one line per secret:
//     $v = gcloud secrets versions access latest --secret=CREDITFAIR_SECRET_KEY_UAT; Add-Content -Path .env.local -Value "CREDITFAIR_SECRET_KEY_UAT=$v"; Remove-Variable v
//   (the same with CREDITFAIR_RELAY_KEY). .env.local is git-ignored; never commit it.
//   live (only on "deploy"): Cloud Run
//     "--update-secrets=CREDITFAIR_SECRET_KEY_LIVE=CREDITFAIR_SECRET_KEY_LIVE:latest"
//     "--update-env-vars=CREDITFAIR_ENV=live,CREDITFAIR_BASE_URL=<the live base Credit Fair gives>"
//   Until then the PROD server has no CREDITFAIR_ENV, so cfConfig() is null. Never set
//   the PROD server to uat: its rows would be in PROD and the UAT events in TEST.
//
// UAT from a laptop (relay mode): Credit Fair's UAT takes calls only from our fixed
// IP, the PROD server. With CREDITFAIR_ENV=uat and, in the laptop's .env.local only
//   CREDITFAIR_RELAY_URL      https://app.capitalcraft.in/api/creditfair/uat-relay
//   CREDITFAIR_RELAY_KEY      the same secret as CREDITFAIR_RELAY_KEY on Cloud Run
// every call goes to that relay (app/api/creditfair/uat-relay, sent on to the UAT
// base) with the key in the x-relay-key header; CREDITFAIR_BASE_URL isn't needed.
// A relay URL that isn't https, or one without its key, → null. Never for "live".
// The laptop then waits longer than the relay does (RELAY_WAIT_MS), so the relay's
// answer always comes back: Credit Fair's reply, or the relay's own 504.
//
// Calls: cfFetch() signs in (one token per server instance, kept in memory,
// never stored), times out, signs in again once on 401 / 403, and retries a GET
// once on a network error or 5xx. A POST is never repeated otherwise: Create
// Customer refuses the same customer for 3 months. A refusal whose words are about
// the sign-in (CF_AUTH_TEXT_RE) drops the kept token, so the next call signs in
// again; only a GET is then sent again at once.
//
// Never log or store request / reply bodies, tokens or customer details.
// Status from Credit Fair arrives only by webhook (lib/creditfair-webhook) —
// never poll; fetch-loan-status runs only on the team's Refresh click.

import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./supabase-config";
import { isProdSupabase, urlHost } from "./creditfair-steps";
import { errText } from "./errors";

export { isProdSupabase };

export type CfEnv = "uat" | "live";
export const CF_ENVS: readonly CfEnv[] = ["uat", "live"];
export const isCfEnv = (v: unknown): v is CfEnv => typeof v === "string" && (CF_ENVS as readonly string[]).includes(v);

/** `relayKey`: set only in relay mode (baseUrl is then the UAT relay). */
export type CfConfig = { env: CfEnv; baseUrl: string; secretKey: string; tokenTtlSec: number; relayKey?: string };

export type CfEndpoint = { method: "GET" | "POST"; path: string };

/** Every Credit Fair endpoint this app calls, with its method (mConnect V2,
 *  D:/capital craft/creditfair-api/creditfair-api-docs.md). Calls use these paths;
 *  the UAT relay passes on nothing else. */
export const CF_ENDPOINTS = {
  getToken:            { method: "GET",  path: "/get-token" },
  createCustomer:      { method: "POST", path: "/customerRest/customerSrv/createCustomer" },
  updateApplication:   { method: "POST", path: "/customerRest/customerSrv/updateApplication" },
  uploadDocument:      { method: "POST", path: "/customerRest/documentSrv/uploadDocument" },
  bankDetails:         { method: "POST", path: "/customerRest/customerSrv/bankDetails" },
  saveConsent:         { method: "POST", path: "/customerRest/customerSrv/save-consent" },
  saveElectricityBill: { method: "POST", path: "/customerRest/customerSrv/save-electricity-bill-details" },
  addReference:        { method: "POST", path: "/customerRest/customerSrv/add-reference" },
  fetchLoanStatus:     { method: "GET",  path: "/customerRest/customerSrv/fetch-loan-status" },
  getOffers:           { method: "GET",  path: "/merchantRest/merchantSrv/getOffers" },
  sendDaConfirmation:  { method: "POST", path: "/merchantRest/merchantSrv/send-da-confirmation" },
  updateTableOfOffers: { method: "POST", path: "/merchantRest/merchantSrv/update-table-of-offers" },
} as const satisfies Record<string, CfEndpoint>;

/** The header a laptop's calls carry the relay key in (lib/creditfair-relay checks it). */
export const CF_RELAY_KEY_HEADER = "x-relay-key";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** A secret given in a request is the expected one: constant time (sha256 of
 *  both sides). False when either is empty. */
export function sameSecret(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (typeof given !== "string" || typeof expected !== "string" || !given || !expected) return false;
  return timingSafeEqual(sha256(given), sha256(expected));
}

/** The reply text for a route when Credit Fair isn't set up (503). */
export const CF_NOT_SET_UP = "Credit Fair is not set up.";
/** Credit Fair's success code. */
export const CF_OK = "000000";
/** The code Save Consent answers with "Consent already exists" — a success for us.
 *  The same code means other errors too, so only that text counts. */
export const CF_CONSENT_EXISTS = "201002";

const TOKEN_TTL_DEFAULT = 1800;
const TOKEN_TIMEOUT_MS = 15000;
const CALL_TIMEOUT_MS = 30000;
/** How long the UAT relay gives Credit Fair to answer (lib/creditfair-relay). */
export const CF_RELAY_TIMEOUT_MS = 60_000;
// How long a call in relay mode waits: the relay's limit, plus time to carry the body
// (up to 20 MB) to the relay and the reply back. Never less, or a slow POST could be
// done at Credit Fair while the laptop reports no answer.
const RELAY_WAIT_MS = CF_RELAY_TIMEOUT_MS + 30_000;

/** Credit Fair's UAT (the relay's only address; a "uat" server without the relay calls it straight). */
export const CF_UAT_BASE = "https://mconnectuat.creditfair.in";
const UAT_HOST = urlHost(CF_UAT_BASE);

/** How long one document upload may take (the relay's own limit still applies there). */
export const CF_UPLOAD_TIMEOUT_MS = 90_000;

/** How long one claimed step's call can run at most: a POST in relay mode signs in and is sent,
 *  then once more after a 401 / 403 (each wait at least RELAY_WAIT_MS). 0167's 7 minutes
 *  (lib/creditfair-steps CF_SENDING_STALE_MS) must stay longer. */
export const CF_LONGEST_CALL_MS = 2 * (RELAY_WAIT_MS + Math.max(RELAY_WAIT_MS, CF_UPLOAD_TIMEOUT_MS));

/** An https address with no login, query or #part, without its trailing "/"; else null. */
export function httpsBase(v: string | undefined): string | null {
  const s = (v ?? "").trim().replace(/\/+$/, "");
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash ? s : null;
  } catch {
    return null;
  }
}

function ttlOf(v: string | undefined): number {
  const s = (v ?? "").trim();
  const n = s ? Number(s) : NaN;
  if (!Number.isFinite(n)) return TOKEN_TTL_DEFAULT;
  return Math.min(86400, Math.max(60, Math.round(n)));
}

// The laptop's UAT relay (see the top): none when CREDITFAIR_RELAY_URL is blank (the
// PROD server holds only the key, to check it), "bad" when it isn't https or has no key.
function relayOf(envVars: NodeJS.ProcessEnv): { url: string; key: string } | null | "bad" {
  if (!(envVars.CREDITFAIR_RELAY_URL ?? "").trim()) return null;
  const url = httpsBase(envVars.CREDITFAIR_RELAY_URL);
  const key = (envVars.CREDITFAIR_RELAY_KEY ?? "").trim();
  return url && key ? { url, key } : "bad";
}

/** The env var holding each env's secret key (the Secret Manager name too). */
export const CF_SECRET_KEY_ENV: Record<CfEnv, string> = { uat: "CREDITFAIR_SECRET_KEY_UAT", live: "CREDITFAIR_SECRET_KEY_LIVE" };

/** The Credit Fair settings, or null when any is missing or they don't pair: live only on
 *  the PROD database and never at the UAT address; uat only on another database, and
 *  straight (no relay) only at the UAT address. The secret key is the env's own
 *  (CF_SECRET_KEY_ENV), else the old CREDITFAIR_SECRET_KEY. */
export function cfConfig(envVars: NodeJS.ProcessEnv = process.env): CfConfig | null {
  const env = (envVars.CREDITFAIR_ENV ?? "").trim().toLowerCase();
  if (!isCfEnv(env)) return null;
  const secretKey = (envVars[CF_SECRET_KEY_ENV[env]] ?? "").trim() || (envVars.CREDITFAIR_SECRET_KEY ?? "").trim();
  if (!secretKey) return null;
  // Each database holds one env's rows: the UAT webhooks are stored in TEST.
  if ((env === "live") !== isProdSupabase(SUPABASE_URL)) return null;
  const tokenTtlSec = ttlOf(envVars.CREDITFAIR_TOKEN_TTL_SEC);
  if (env === "uat") {
    const relay = relayOf(envVars);
    if (relay === "bad") return null;
    if (relay) return { env, baseUrl: relay.url, secretKey, tokenTtlSec, relayKey: relay.key };
  }
  const baseUrl = httpsBase(envVars.CREDITFAIR_BASE_URL);
  if (!baseUrl) return null;
  // An env label with the other env's address would file one env's applications as the other's.
  if ((env === "uat") !== isUatHost(baseUrl)) return null;
  return { env, baseUrl, secretKey, tokenTtlSec };
}

/** Credit Fair's UAT address (CF_UAT_BASE), or another of theirs named "uat" (api-uat.…). */
export function isUatHost(url: string): boolean {
  const host = urlHost(url);
  return !!host && (host === UAT_HOST || /(^|[.-])uat([.-]|$)/i.test(host));
}

/** Create Customer's productName and centreID: plain settings (not secrets), null
 *  when blank or not usable (Credit Fair hasn't given them yet). */
export type CfCreateOpts = { productName: string | null; centreId: number | null };

const PRODUCT_NAME_MAX = 40;

export function cfCreateOpts(envVars: NodeJS.ProcessEnv = process.env): CfCreateOpts {
  const product = (envVars.CREDITFAIR_PRODUCT_NAME ?? "").trim();
  const centre = (envVars.CREDITFAIR_CENTRE_ID ?? "").trim();
  return {
    productName: product && product.length <= PRODUCT_NAME_MAX ? product : null,
    centreId: /^\d{1,9}$/.test(centre) ? Number(centre) : null,
  };
}

// The relay key on every call in relay mode; nothing otherwise.
const relayKeyHeader = (cfg: CfConfig): Record<string, string> =>
  cfg.relayKey ? { [CF_RELAY_KEY_HEADER]: cfg.relayKey } : {};

/** A Credit Fair failure with what they answered (any part may be missing). `message` is safe to show. */
export class CreditFairError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number | null,
    readonly returnCode: string | null,
    readonly requestId: string | null,
  ) {
    super(message);
    this.name = "CreditFairError";
  }
}

export type CfResult<T = unknown> = {
  ok: boolean;
  httpStatus: number;
  returnCode: string | null;
  returnText: string | null;
  requestId: string | null;
  /** The whole reply, parsed (null when it wasn't JSON). */
  data: T | null;
  durationMs: number;
};

// ── Reading their JSON ──────────────────────────────────────────────

const NUMBER_AT = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

// Quotes every number written with a leading zero (": 000000," → ": \"000000\","),
// outside strings only — Credit Fair's own examples send returnCode that way.
function quoteLeadingZeroNumbers(s: string): string {
  const out: string[] = [];
  let prev = "";  // the last character outside a string that isn't a space
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
      out.push(s.slice(i, j + 1));
      i = j + 1;
      prev = '"';
      continue;
    }
    if ((c === "-" || (c >= "0" && c <= "9")) && (prev === "" || prev === ":" || prev === "," || prev === "[")) {
      NUMBER_AT.lastIndex = i;
      const m = NUMBER_AT.exec(s);
      if (m) {
        out.push(/^-?0\d/.test(m[0]) ? `"${m[0]}"` : m[0]);
        i += m[0].length;
        prev = "0";
        continue;
      }
    }
    out.push(c);
    if (c.trim()) prev = c;
    i++;
  }
  return out.join("");
}

/** JSON.parse that also takes numbers with leading zeros (kept as text, e.g.
 *  "returnCode": 000000 → "000000"). Null when it still isn't JSON. */
export function parseLenientJson(text: string): { value: unknown } | null {
  if (typeof text !== "string") return null;
  try {
    return { value: JSON.parse(text) };
  } catch {
    /* try once more below */
  }
  const fixed = quoteLeadingZeroNumbers(text);
  if (fixed === text) return null;
  try {
    return { value: JSON.parse(fixed) };
  } catch {
    return null;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const textOf = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s : null;
};

// A return code as text; a number (000000 sent as a plain number) gets its 6 digits back.
const codeOf = (v: unknown): string | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? String(v).padStart(6, "0") : textOf(v);

/** One reply in one shape. returnCode / returnText from returnStatus, else the top
 *  level. ok: the code is CF_OK (or "Consent already exists"); a reply with no
 *  code at all (get-token, Get Offers) is ok on a 2xx. */
export function normaliseCfReply<T>(httpStatus: number, body: unknown, durationMs: number): CfResult<T> {
  const o = isObj(body) ? body : null;
  const rs = o && isObj(o.returnStatus) ? o.returnStatus : null;
  const returnCode = codeOf(rs?.returnCode ?? o?.returnCode);
  const returnText = textOf(rs?.returnText ?? o?.returnText);
  const requestId = textOf(o?.request_id ?? o?.requestId);
  const ok = returnCode === null
    ? httpStatus >= 200 && httpStatus < 300
    : returnCode === CF_OK || (returnCode === CF_CONSENT_EXISTS && /consent already exists/i.test(returnText ?? ""));
  return { ok, httpStatus, returnCode, returnText, requestId, data: body == null ? null : (body as T), durationMs };
}

// ── Sign-in token ───────────────────────────────────────────────────

const tokens = new Map<string, { token: string; expiresAt: number }>();
const signingIn = new Map<string, Promise<string>>();

const tokenKey = (cfg: CfConfig) =>
  `${cfg.env}|${cfg.baseUrl}|${createHash("sha256").update(cfg.secretKey).digest("hex").slice(0, 16)}`;

/** A fetch that gave up on its AbortSignal.timeout. */
export const isTimeout = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

const noAnswer = (e: unknown) =>
  new CreditFairError(isTimeout(e) ? "Credit Fair took too long to answer." : "Credit Fair did not answer.", null, null, null);

async function fetchToken(cfg: CfConfig): Promise<string> {
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(cfg.baseUrl + CF_ENDPOINTS.getToken.path, {
      method: CF_ENDPOINTS.getToken.method,
      headers: { Authorization: cfg.secretKey, Accept: "application/json", ...relayKeyHeader(cfg) },
      signal: AbortSignal.timeout(cfg.relayKey ? RELAY_WAIT_MS : TOKEN_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    throw noAnswer(e);
  }
  const body = parseLenientJson(await res.text().catch(() => ""))?.value ?? null;
  const reply = normaliseCfReply<{ token?: unknown }>(res.status, body, Date.now() - started);
  const token = isObj(reply.data) && typeof reply.data.token === "string" ? reply.data.token.trim() : "";
  if (!res.ok || !token) throw new CreditFairError("Credit Fair sign-in failed.", res.status, reply.returnCode, reply.requestId);
  return token;
}

/** The sign-in token: kept in memory per server instance until a little before
 *  its time is up; one sign-in at a time is shared by every caller. `fresh`
 *  drops the kept one first (after a 401 / 403). */
export async function cfToken(cfg: CfConfig, opts: { fresh?: boolean } = {}): Promise<string> {
  const key = tokenKey(cfg);
  if (opts.fresh) tokens.delete(key);
  const kept = tokens.get(key);
  if (kept && kept.expiresAt > Date.now()) return kept.token;
  const running = signingIn.get(key);
  if (running) return running;
  const ttlMs = cfg.tokenTtlSec * 1000;
  const p = fetchToken(cfg)
    .then((token) => {
      tokens.set(key, { token, expiresAt: Date.now() + ttlMs - Math.min(60000, ttlMs / 10) });
      return token;
    })
    .finally(() => signingIn.delete(key));
  signingIn.set(key, p);
  return p;
}

// ── Calls ───────────────────────────────────────────────────────────

/** Credit Fair's words for a refused sign-in token (their HTTP status may still be 200 / 400). */
export const CF_AUTH_TEXT_RE = /\btoken\b|unauthori[sz]|not authori[sz]|authenticat/i;

/** One Credit Fair call. Answers their reply in one shape (ok false on an error
 *  reply); throws CreditFairError only when there was no reply at all or the
 *  sign-in failed. */
export async function cfFetch<T = unknown>(
  cfg: CfConfig,
  path: string,
  opts: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<CfResult<T>> {
  const method = opts.method ?? "GET";
  const url = cfg.baseUrl + (path.startsWith("/") ? path : `/${path}`);
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const timeoutMs = cfg.relayKey ? Math.max(opts.timeoutMs ?? 0, RELAY_WAIT_MS) : opts.timeoutMs ?? CALL_TIMEOUT_MS;
  const started = Date.now();
  let signedInAgain = false, retried = false, fresh = false;
  for (;;) {
    const token = await cfToken(cfg, { fresh });
    fresh = false;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: token,
          "X-AUTH-TOKEN": token,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...relayKeyHeader(cfg),
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      if (method === "GET" && !retried) { retried = true; continue; }
      throw noAnswer(e);
    }
    if ((res.status === 401 || res.status === 403) && !signedInAgain) {
      signedInAgain = true;
      fresh = true;
      await res.body?.cancel().catch(() => {});
      continue;
    }
    if (res.status >= 500 && method === "GET" && !retried) {
      retried = true;
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const parsed = parseLenientJson(await res.text().catch(() => ""));
    const reply = normaliseCfReply<T>(res.status, parsed?.value ?? null, Date.now() - started);
    // A refusal about the sign-in that didn't come as 401 / 403 (an expired token answered
    // with a returnCode): the kept token goes, so the next call signs in again. Only a GET
    // is sent again now; a POST is never repeated on its own.
    if (!reply.ok && CF_AUTH_TEXT_RE.test(reply.returnText ?? "")) {
      const key = tokenKey(cfg);
      if (tokens.get(key)?.token === token) tokens.delete(key);
      if (method === "GET" && !signedInAgain) {
        signedInAgain = true;
        fresh = true;
        continue;
      }
    }
    return reply;
  }
}

/** One call to a listed endpoint: its method, the query appended (URLSearchParams,
 *  so every value is encoded), cfFetch underneath. */
export function cfCall<T = unknown>(
  cfg: CfConfig,
  endpoint: CfEndpoint,
  opts: { body?: unknown; query?: Record<string, string>; timeoutMs?: number } = {},
): Promise<CfResult<T>> {
  const query = opts.query && Object.keys(opts.query).length ? `?${new URLSearchParams(opts.query).toString()}` : "";
  return cfFetch<T>(cfg, endpoint.path + query, { method: endpoint.method, body: opts.body, timeoutMs: opts.timeoutMs });
}

// ── Call log (lender_api_calls, migration 0165) ─────────────────────

export type LenderApiCallRow = {
  env: CfEnv;
  lender_key?: string;
  application_id?: string | null;
  direction: "out" | "in";
  action: string;
  http_status?: number | null;
  return_code?: string | null;
  return_text?: string | null;
  request_id?: string | null;
  ok: boolean;
  duration_ms?: number | null;
  actor_id?: string | null;
  error?: string | null;
};

const LOG_TEXT_MAX = 500;
const cap = (v: string | null | undefined): string | null => (v == null ? null : String(v).slice(0, LOG_TEXT_MAX));
const whole = (v: number | null | undefined): number | null => (v == null || !Number.isFinite(v) ? null : Math.round(v));

/** One line in the call log — what was called and how it went, never the data.
 *  Best effort: a failed write is only a warning; it never throws. `db` is the
 *  team member's own client (only the team may write it). */
export async function logLenderCall(db: SupabaseClient, row: LenderApiCallRow): Promise<void> {
  try {
    const { error } = await db.from("lender_api_calls").insert({
      env: row.env,
      lender_key: cap(row.lender_key) ?? "creditfair",
      application_id: row.application_id ?? null,
      direction: row.direction,
      action: cap(row.action) ?? "",
      http_status: whole(row.http_status),
      return_code: cap(row.return_code),
      return_text: cap(row.return_text),
      request_id: cap(row.request_id),
      ok: row.ok === true,
      duration_ms: whole(row.duration_ms),
      actor_id: row.actor_id ?? null,
      error: cap(row.error),
    });
    if (error) console.warn("[creditfair] call log not saved:", error.message);
  } catch (e) {
    console.warn("[creditfair] call log not saved:", errText(e));
  }
}
