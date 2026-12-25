// Credit Fair UAT relay · the helpers behind
// app/api/creditfair/uat-relay/[...path]/route.ts (a route file may export only
// its handlers). Server-only.
//
// Credit Fair's UAT takes calls only from our fixed IP, the PROD server. A laptop
// in relay mode (lib/creditfair cfConfig: CREDITFAIR_RELAY_URL + CREDITFAIR_RELAY_KEY)
// sends its UAT calls to that route on the PROD server, which sends each on to the
// UAT base below and gives Credit Fair's answer back as it is.
//   - UAT only: the address is fixed here; nothing ever goes to live.
//   - Only the endpoints lib/creditfair calls (CF_ENDPOINTS), each with its method.
//   - The key: the x-relay-key header against CREDITFAIR_RELAY_KEY (a Cloud Run
//     secret, never in the repo). Not set, or wrong → 404.
//   - Passes on only Authorization, X-AUTH-TOKEN and the JSON body (at most 26 MB);
//     60 s to answer (CF_RELAY_TIMEOUT_MS; the laptop waits longer). Never logs a
//     body, a header or the query.

import { CF_ENDPOINTS, CF_RELAY_KEY_HEADER, CF_UAT_BASE, sameSecret, type CfEndpoint } from "./creditfair";

// CF_UAT_BASE: Credit Fair's UAT, the only place the relay sends to.
export { CF_RELAY_TIMEOUT_MS, CF_UAT_BASE } from "./creditfair";
/** The env var holding the relay key on the server. */
export const CF_RELAY_KEY_ENV = "CREDITFAIR_RELAY_KEY";
/** The largest body passed on: an 18 MB document as base64 (24 MB) inside the JSON, under
 *  Cloud Run's 32 MiB request limit. */
export const CF_RELAY_MAX_BYTES = 26 * 1024 * 1024;

const PASSED_HEADERS = ["authorization", "x-auth-token"] as const;

/** The request carries this server's relay key: false when CREDITFAIR_RELAY_KEY
 *  isn't set here, the header is missing or it is wrong. Constant time. */
export function relayKeyOk(headers: Headers, envVars: NodeJS.ProcessEnv = process.env): boolean {
  return sameSecret((headers.get(CF_RELAY_KEY_HEADER) ?? "").trim(), (envVars[CF_RELAY_KEY_ENV] ?? "").trim());
}

const ENDPOINTS: readonly CfEndpoint[] = Object.values(CF_ENDPOINTS);
// One plain path part: no "/" (an encoded one arrives decoded), dots or anything else.
const SEGMENT_RE = /^[A-Za-z0-9-]+$/;

/** The listed endpoint at this path (the route's [...path] segments), or null. */
export function relayEndpoint(segments: readonly string[] | null | undefined): CfEndpoint | null {
  if (!Array.isArray(segments) || segments.length === 0 || !segments.every((s) => typeof s === "string" && SEGMENT_RE.test(s))) return null;
  const path = `/${segments.join("/")}`;
  return ENDPOINTS.find((e) => e.path === path) ?? null;
}

/** Where the call goes: the UAT base, the listed path and the query as sent. */
export function relayUrl(endpoint: CfEndpoint, search: string): string {
  const q = typeof search === "string" && search.startsWith("?") && search.length > 1 ? search : "";
  return CF_UAT_BASE + endpoint.path + q;
}

/** The headers passed on: only Authorization and X-AUTH-TOKEN from the laptop,
 *  plus JSON content headers. The relay key and everything else stay here. */
export function relayHeaders(incoming: Headers, hasBody: boolean): Headers {
  const out = new Headers({ Accept: "application/json" });
  for (const name of PASSED_HEADERS) {
    const v = incoming.get(name);
    if (v) out.set(name, v);
  }
  if (hasBody) out.set("Content-Type", "application/json");
  return out;
}

/** HTTP statuses whose reply can't carry a body. */
export const NO_BODY_STATUS: ReadonlySet<number> = new Set([204, 205, 304]);
