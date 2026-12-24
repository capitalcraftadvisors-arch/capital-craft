// Credit Fair webhook · the helpers behind
// app/api/webhooks/creditfair/[env]/[token]/route.ts (a route file may export
// only its handlers). Server-only.
//
// Each link Credit Fair was given ends in a secret token, one per Credit Fair
// system: /api/webhooks/creditfair/uat/<token>, /api/webhooks/creditfair/live/<token>.
// The tokens are Cloud Run secrets (CF_WEBHOOK_TOKEN_ENV), never in the repo.
// The route checks the token here first, then the database checks it again
// (creditfair_save_webhook, migration 0165, against its stored sha256), which
// is the real gate: that function can be called straight at Supabase.
//
// Which database stores an env's events (webhookDb, decided 23/12/2026): both links
// are on the PROD server. Live events go into its own (PROD) database. UAT events go
// into the TEST database (Cloud Run settings CF_UAT_DB_ENV, never in the repo), so
// localhost, which is on TEST, sees them. Without those settings (localhost) UAT
// events go into the app's own database, which there is TEST already; never into
// PROD, whatever keys it holds (a PROD server without them answers 500). Each
// database holds only its own env's key (one seed file each, outside the repo), so
// it refuses the other env.

import { isCfEnv, isProdSupabase, httpsBase, parseLenientJson, sameSecret, type CfEnv } from "./creditfair";
import { SUPABASE_URL } from "./supabase-config";

/** The largest webhook body kept (1 MB). */
export const CF_WEBHOOK_MAX_BYTES = 1_048_576;

/** The env var holding each link's token. */
export const CF_WEBHOOK_TOKEN_ENV: Record<CfEnv, string> = {
  uat: "CREDITFAIR_WEBHOOK_TOKEN_UAT",
  live: "CREDITFAIR_WEBHOOK_TOKEN_LIVE",
};

const expectedToken = (env: CfEnv, envVars: NodeJS.ProcessEnv) => (envVars[CF_WEBHOOK_TOKEN_ENV[env]] ?? "").trim();

/** The link's env and token are ours: false for an unknown env, an unset token
 *  var or a wrong token. Constant time (sha256 of both sides). */
export function webhookTokenOk(env: string, token: string, envVars: NodeJS.ProcessEnv = process.env): env is CfEnv {
  if (!isCfEnv(env) || typeof token !== "string" || !token) return false;
  return sameSecret(token, expectedToken(env, envVars));
}

/** A known env whose token var isn't set on this server (a deploy without its
 *  secret): the route still answers 404, and logs this so it is seen. */
export function webhookTokenUnset(env: string, envVars: NodeJS.ProcessEnv = process.env): boolean {
  return isCfEnv(env) && !expectedToken(env, envVars);
}

/** The settings naming the TEST project that stores UAT events (the PROD server's
 *  Cloud Run only). The anon key is a secret there, the URL a plain setting. */
export const CF_UAT_DB_ENV = { url: "CREDITFAIR_UAT_SUPABASE_URL", anonKey: "CREDITFAIR_UAT_SUPABASE_ANON_KEY" } as const;

/** Thrown when the UAT database settings can't be used; the route answers 500 so
 *  Credit Fair sends the event again. Names no setting's value. */
export const CF_UAT_DB_BAD = "UAT database settings missing, incomplete or not usable";

/** Where an env's events are stored: the TEST project for "uat" when both
 *  CF_UAT_DB_ENV settings are set; null (the app's own database, `ownDbUrl`) for
 *  "live" always, and for "uat" when neither is set and the app's own database
 *  isn't PROD (localhost on TEST). Throws CF_UAT_DB_BAD when neither is set on a
 *  server whose own database is PROD (a UAT event never lands in PROD), when only
 *  one is set, the URL isn't https, or it names the PROD project. */
export function webhookDb(
  env: CfEnv, envVars: NodeJS.ProcessEnv = process.env, ownDbUrl: string = SUPABASE_URL,
): { url: string; anonKey: string } | null {
  if (env !== "uat") return null;
  const rawUrl = (envVars[CF_UAT_DB_ENV.url] ?? "").trim();
  const anonKey = (envVars[CF_UAT_DB_ENV.anonKey] ?? "").trim();
  if (!rawUrl && !anonKey) {
    if (isProdSupabase(ownDbUrl)) throw new Error(CF_UAT_DB_BAD);
    return null;
  }
  const url = httpsBase(rawUrl);
  if (!url || !anonKey || isProdSupabase(url)) throw new Error(CF_UAT_DB_BAD);
  return { url, anonKey };
}

/** The body as text, or null when it is over `max` bytes: refused on its
 *  Content-Length without reading, else counted while it streams in. UTF-8;
 *  NUL characters dropped (a database text can't hold them). */
export async function readBodyCapped(req: Request, max: number = CF_WEBHOOK_MAX_BYTES): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await req.body?.cancel().catch(() => {});
    return null;
  }
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  const text = new TextDecoder("utf-8").decode(bytes).replaceAll("\u0000", "");
  // Bytes that aren't UTF-8 become U+FFFD (3 bytes each), so check the size again.
  return new TextEncoder().encode(text).byteLength > max ? null : text;
}

/** The body parsed (lenient: Credit Fair's examples send "returnCode": 000000),
 *  or null when it isn't JSON or holds text a jsonb can't (a NUL or a lone
 *  surrogate). The raw text is always kept as well. */
export function webhookPayload(raw: string): unknown {
  const parsed = parseLenientJson(raw);
  if (!parsed || parsed.value === undefined) return null;
  return /\\u0000|\\ud[89a-f][0-9a-f]{2}/i.test(JSON.stringify(parsed.value)) ? null : parsed.value;
}

export type CfWebhookFields = { application_no: string | null; type: string | null; status: string | null; unique_id_number: string | null };

const FIELD_MAX = 64;

const fieldText = (v: unknown): string | null => {
  if (typeof v !== "string" && !(typeof v === "number" && Number.isFinite(v))) return null;
  const s = String(v).trim();
  return s ? s.slice(0, FIELD_MAX) : null;
};

// `"key": "text"` or `"key": 123` in the raw body (the first one).
function rawField(raw: string, key: string): string | null {
  const m = new RegExp(`"${key}"\\s*:\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|(-?\\d+(?:\\.\\d+)?))`).exec(raw);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/** The four fields an event is found by: from the parsed object (a number
 *  becomes text), else read from the raw body (it may not be JSON). Each at most 64 characters. */
export function webhookFields(payload: unknown, raw: string): CfWebhookFields {
  const o = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  const pick = (key: string) => fieldText(o ? o[key] : rawField(String(raw ?? ""), key));
  return {
    application_no: pick("applicationNo"),
    type: pick("type"),
    status: pick("status"),
    unique_id_number: pick("uniqueIdNumber"),
  };
}
