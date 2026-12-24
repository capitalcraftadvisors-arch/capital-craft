import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// The database a build talks to (lib/supabase-config), switchable per test: TEST unless
// a test says PROD. Dummy project addresses: the PROD one stands for lib/supabase-config's own.
const db = vi.hoisted(() => ({ prod: "https://prod-project.test.invalid", url: "https://test-project.test.invalid" }));
vi.mock("../supabase-config", () => ({
  get PROD_SUPABASE_URL() { return db.prod; },
  get SUPABASE_URL() { return db.url; },
  SUPABASE_ANON: "test-anon",
  FUNCTIONS_URL: "https://test.invalid/functions/v1",
}));

import {
  CF_AUTH_TEXT_RE, CF_CONSENT_EXISTS, CF_ENDPOINTS, CF_ENVS, CF_LONGEST_CALL_MS, CF_NOT_SET_UP, CF_OK, CF_RELAY_KEY_HEADER, CF_RELAY_TIMEOUT_MS,
  CF_SECRET_KEY_ENV, CF_UAT_BASE, CF_UPLOAD_TIMEOUT_MS, CreditFairError, cfCall, cfConfig, cfCreateOpts, cfFetch, cfToken,
  isProdSupabase, isUatHost, logLenderCall, normaliseCfReply, parseLenientJson, sameSecret, type CfConfig,
} from "../creditfair";
import { CF_SENDING_STALE_MS } from "../creditfair-steps";

const PROD = "https://prod-project.test.invalid";
const TEST = "https://test-project.test.invalid";

const LIVE_BASE = "https://cf-live.test.invalid";
const base = {
  CREDITFAIR_ENV: "uat",
  CREDITFAIR_BASE_URL: CF_UAT_BASE,
  CREDITFAIR_SECRET_KEY: "test-secret",
} as unknown as NodeJS.ProcessEnv;
const withEnv = (over: Record<string, string | undefined>) => ({ ...base, ...over }) as NodeJS.ProcessEnv;
// Live: on the PROD database, at a live address.
const liveEnv = (over: Record<string, string | undefined> = {}) => {
  db.url = PROD;
  return withEnv({ CREDITFAIR_ENV: "live", CREDITFAIR_BASE_URL: LIVE_BASE, ...over });
};

afterEach(() => {
  db.url = TEST;
});

describe("cfConfig", () => {
  it("reads the settings", () => {
    expect(cfConfig(base)).toEqual({ env: "uat", baseUrl: CF_UAT_BASE, secretKey: "test-secret", tokenTtlSec: 1800 });
    expect(cfConfig(withEnv({ CREDITFAIR_ENV: " UAT ", CREDITFAIR_BASE_URL: `${CF_UAT_BASE}/// ` }))?.baseUrl).toBe(CF_UAT_BASE);
    expect(CF_ENVS).toEqual(["uat", "live"]);
    expect(CF_NOT_SET_UP).toBe("Credit Fair is not set up.");
  });

  it("is null when any setting is missing or wrong (no fallback)", () => {
    expect(cfConfig({} as NodeJS.ProcessEnv)).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_ENV: undefined }))).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_ENV: "prod" }))).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_BASE_URL: "" }))).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_BASE_URL: "http://mconnectuat.creditfair.in" }))).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_BASE_URL: "not a url" }))).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_SECRET_KEY: "   " }))).toBeNull();
  });

  it("keeps the token time within 60..86400 seconds", () => {
    expect(cfConfig(withEnv({ CREDITFAIR_TOKEN_TTL_SEC: "600" }))?.tokenTtlSec).toBe(600);
    expect(cfConfig(withEnv({ CREDITFAIR_TOKEN_TTL_SEC: "5" }))?.tokenTtlSec).toBe(60);
    expect(cfConfig(withEnv({ CREDITFAIR_TOKEN_TTL_SEC: "999999" }))?.tokenTtlSec).toBe(86400);
    expect(cfConfig(withEnv({ CREDITFAIR_TOKEN_TTL_SEC: "soon" }))?.tokenTtlSec).toBe(1800);
  });

  it("allows live only on a build that talks to the PROD database, and UAT only on another", () => {
    const live = liveEnv();
    expect(cfConfig(live)).toEqual({ env: "live", baseUrl: LIVE_BASE, secretKey: "test-secret", tokenTtlSec: 1800 });
    expect(cfConfig(base)).toBeNull();
    db.url = TEST;
    expect(cfConfig(live)).toBeNull();
    expect(cfConfig(base)?.env).toBe("uat");
  });

  it("pairs each env with its own address: live never at UAT, UAT straight only at UAT", () => {
    expect(cfConfig(liveEnv({ CREDITFAIR_BASE_URL: CF_UAT_BASE }))).toBeNull();
    expect(cfConfig(liveEnv({ CREDITFAIR_BASE_URL: "https://api-uat.test.invalid" }))).toBeNull();
    db.url = TEST;
    expect(cfConfig(withEnv({ CREDITFAIR_BASE_URL: LIVE_BASE }))).toBeNull();
    expect(isUatHost(CF_UAT_BASE)).toBe(true);
    expect(isUatHost("https://uat.test.invalid/x")).toBe(true);
    expect(isUatHost(LIVE_BASE)).toBe(false);
    expect(isUatHost("https://equator.test.invalid")).toBe(false);
  });

  it("knows the PROD project by its host", () => {
    expect(isProdSupabase(PROD)).toBe(true);
    expect(isProdSupabase(PROD + "/rest/v1 ")).toBe(true);
    expect(isProdSupabase(TEST)).toBe(false);
    expect(isProdSupabase("")).toBe(false);
    expect(isProdSupabase(null)).toBe(false);
  });
});

describe("cfConfig secret key per env", () => {
  const noOld = { CREDITFAIR_SECRET_KEY: undefined };

  it("takes the env's own key first, else the old single name", () => {
    expect(CF_SECRET_KEY_ENV).toEqual({ uat: "CREDITFAIR_SECRET_KEY_UAT", live: "CREDITFAIR_SECRET_KEY_LIVE" });
    expect(cfConfig(withEnv({ CREDITFAIR_SECRET_KEY_UAT: " test-key-uat " }))?.secretKey).toBe("test-key-uat");
    expect(cfConfig(withEnv({ ...noOld, CREDITFAIR_SECRET_KEY_UAT: "test-key-uat" }))?.secretKey).toBe("test-key-uat");
    expect(cfConfig(withEnv({ CREDITFAIR_SECRET_KEY_UAT: "  " }))?.secretKey).toBe("test-secret");
    expect(cfConfig(liveEnv({ CREDITFAIR_SECRET_KEY_LIVE: "test-key-live" }))?.secretKey).toBe("test-key-live");
  });

  it("never uses the live key for UAT, nor the UAT key for live", () => {
    expect(cfConfig(withEnv({ ...noOld, CREDITFAIR_SECRET_KEY_LIVE: "test-key-live" }))).toBeNull();
    expect(cfConfig(withEnv({ CREDITFAIR_SECRET_KEY_LIVE: "test-key-live" }))?.secretKey).toBe("test-secret");
    expect(cfConfig(liveEnv({ ...noOld, CREDITFAIR_SECRET_KEY_UAT: "test-key-uat" }))).toBeNull();
  });
});

describe("cfCreateOpts", () => {
  it("reads the product name and centre id, null when unset or wrong", () => {
    expect(cfCreateOpts({} as NodeJS.ProcessEnv)).toEqual({ productName: null, centreId: null });
    expect(cfCreateOpts(withEnv({ CREDITFAIR_PRODUCT_NAME: " Test Solar Loan ", CREDITFAIR_CENTRE_ID: " 123 " }))).toEqual({ productName: "Test Solar Loan", centreId: 123 });
    expect(cfCreateOpts(withEnv({ CREDITFAIR_PRODUCT_NAME: "x".repeat(41), CREDITFAIR_CENTRE_ID: "12a" }))).toEqual({ productName: null, centreId: null });
    expect(cfCreateOpts(withEnv({ CREDITFAIR_CENTRE_ID: "1234567890" })).centreId).toBeNull();
    expect(CF_UPLOAD_TIMEOUT_MS).toBe(90_000);
  });

  it("a claimed send is never taken back while its call can still be running", () => {
    expect(CF_LONGEST_CALL_MS).toBe(2 * (CF_RELAY_TIMEOUT_MS + 30_000) * 2);
    expect(CF_SENDING_STALE_MS).toBeGreaterThan(CF_LONGEST_CALL_MS);
  });
});

describe("cfConfig relay mode (UAT from a laptop)", () => {
  const relay = { CREDITFAIR_RELAY_URL: "https://relay.test.invalid/api/creditfair/uat-relay/", CREDITFAIR_RELAY_KEY: " test-relay-key " };

  it("sends UAT calls to the relay with its key; the base URL isn't needed", () => {
    expect(cfConfig(withEnv(relay))).toEqual({
      env: "uat", baseUrl: "https://relay.test.invalid/api/creditfair/uat-relay", secretKey: "test-secret", tokenTtlSec: 1800, relayKey: "test-relay-key",
    });
    expect(cfConfig(withEnv({ ...relay, CREDITFAIR_BASE_URL: undefined }))?.baseUrl).toBe("https://relay.test.invalid/api/creditfair/uat-relay");
  });

  it("never relays live", () => {
    const c = cfConfig(liveEnv(relay));
    expect(c).toEqual({ env: "live", baseUrl: LIVE_BASE, secretKey: "test-secret", tokenTtlSec: 1800 });
    expect(c).not.toHaveProperty("relayKey");
  });

  it("goes straight to UAT when no relay URL is set (a relay key alone is the relay server's own)", () => {
    const c = cfConfig(withEnv({ CREDITFAIR_RELAY_KEY: "test-relay-key" }));
    expect(c?.baseUrl).toBe(CF_UAT_BASE);
    expect(c).not.toHaveProperty("relayKey");
  });

  it("never sends UAT from a build on the PROD database, relay or not (UAT updates are stored in TEST)", () => {
    db.url = PROD;
    expect(cfConfig(withEnv(relay))).toBeNull();
    expect(cfConfig(base)).toBeNull();
  });

  it("is null for a relay URL that isn't https or has no key", () => {
    expect(cfConfig(withEnv({ ...relay, CREDITFAIR_RELAY_KEY: "  " }))).toBeNull();
    expect(cfConfig(withEnv({ ...relay, CREDITFAIR_RELAY_URL: "http://relay.test.invalid/api/creditfair/uat-relay" }))).toBeNull();
    expect(cfConfig(withEnv({ ...relay, CREDITFAIR_RELAY_URL: "not a url" }))).toBeNull();
  });
});

describe("sameSecret", () => {
  it("matches only the same non-empty text", () => {
    expect(sameSecret("test-key", "test-key")).toBe(true);
    expect(sameSecret("test-key", "test-kez")).toBe(false);
    expect(sameSecret("test-key", "test-key-longer")).toBe(false);
    expect(sameSecret("", "")).toBe(false);
    expect(sameSecret(null, "test-key")).toBe(false);
    expect(sameSecret("test-key", undefined)).toBe(false);
  });
});

describe("CF_ENDPOINTS", () => {
  it("lists each endpoint once, as a path under the base", () => {
    const paths = Object.values(CF_ENDPOINTS).map((e) => e.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const e of Object.values(CF_ENDPOINTS)) {
      expect(e.path).toMatch(/^\/[A-Za-z0-9/-]+$/);
      expect(["GET", "POST"]).toContain(e.method);
    }
    expect(CF_ENDPOINTS.getToken).toEqual({ method: "GET", path: "/get-token" });
  });
});

describe("parseLenientJson", () => {
  it("parses valid JSON as it is", () => {
    expect(parseLenientJson('{"a":1,"b":"x"}')).toEqual({ value: { a: 1, b: "x" } });
    expect(parseLenientJson("[]")).toEqual({ value: [] });
    expect(parseLenientJson("0")).toEqual({ value: 0 });
  });

  it("keeps numbers with leading zeros as text (Credit Fair's examples)", () => {
    expect(parseLenientJson('{ "returnCode": 000000, "applicationNo": 297, "status": "approved" }'))
      .toEqual({ value: { returnCode: "000000", applicationNo: 297, status: "approved" } });
    expect(parseLenientJson('{"a":[007, 0, 0.5, -012]}')).toEqual({ value: { a: ["007", 0, 0.5, "-012"] } });
  });

  it("leaves text inside strings alone", () => {
    const v = parseLenientJson('{"returnCode": 000000, "data": {"merchant_comment": "Pay: 0123, by \\"Monday\\""}}');
    expect(v).toEqual({ value: { returnCode: "000000", data: { merchant_comment: 'Pay: 0123, by "Monday"' } } });
  });

  it("is null when it still isn't JSON", () => {
    // Credit Fair's own "Nach Submitted" example misses a comma.
    expect(parseLenientJson('{ "returnCode": 000000, "type" :"NACH-Webhook" "status": "submitted" }')).toBeNull();
    expect(parseLenientJson("")).toBeNull();
    expect(parseLenientJson("hello")).toBeNull();
    expect(parseLenientJson("{")).toBeNull();
  });
});

describe("normaliseCfReply", () => {
  it("reads returnStatus", () => {
    const body = { request_id: "req-1", returnStatus: { returnCode: "000000", returnText: "Success" } };
    expect(normaliseCfReply(200, body, 12)).toEqual({
      ok: true, httpStatus: 200, returnCode: CF_OK, returnText: "Success", requestId: "req-1", data: body, durationMs: 12,
    });
  });

  it("reads a top-level code, also one sent as a plain number", () => {
    expect(normaliseCfReply(200, { returnCode: "000000", applicationNo: "NB1" }, 1).ok).toBe(true);
    expect(normaliseCfReply(200, { returnCode: 0 }, 1).returnCode).toBe("000000");
    expect(normaliseCfReply(200, { returnCode: 201002 }, 1).returnCode).toBe("201002");
  });

  it("is not ok on an error code, whatever the HTTP status", () => {
    const r = normaliseCfReply(400, { request_id: "r", returnStatus: { returnCode: "401005", returnText: "Dedupe" } }, 1);
    expect(r.ok).toBe(false);
    expect(r.returnCode).toBe("401005");
    expect(normaliseCfReply(200, { returnStatus: { returnCode: "201002", returnText: "CIF Number Not Exist" } }, 1).ok).toBe(false);
  });

  it("counts 'Consent already exists' as done", () => {
    const r = normaliseCfReply(400, { returnStatus: { returnCode: CF_CONSENT_EXISTS, returnText: "Consent already exists" } }, 1);
    expect(r.ok).toBe(true);
  });

  it("goes by the HTTP status when there is no code (get-token, Get Offers)", () => {
    expect(normaliseCfReply(200, { token: "x" }, 1).ok).toBe(true);
    expect(normaliseCfReply(200, [{ id: 1 }], 1)).toMatchObject({ ok: true, returnCode: null, data: [{ id: 1 }] });
    expect(normaliseCfReply(502, null, 1)).toMatchObject({ ok: false, data: null });
  });
});

// ── Token + calls, with fetch replaced ──────────────────────────────

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let replies: (() => Response | Promise<Response>)[] = [];

const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const raw = (status: number, text: string) => () => new Response(text, { status });
const fail = (name = "TypeError") => () => { const e = new Error("network"); e.name = name; throw e; };
const header = (c: Call, h: string) => new Headers(c.init.headers).get(h);

let n = 0;
// A config of its own per test, so the kept tokens don't carry over.
const cfg = (over: Partial<CfConfig> = {}): CfConfig =>
  ({ env: "uat", baseUrl: "https://cf.test.invalid", secretKey: `test-secret-${++n}`, tokenTtlSec: 1800, ...over });

beforeEach(() => {
  calls = [];
  replies = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = replies.shift();
    if (!next) throw new Error("unexpected fetch");
    return next();
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("cfToken", () => {
  it("signs in with the secret key and keeps the token", async () => {
    const c = cfg();
    replies.push(json(200, { token: "test-token-1" }));
    expect(await cfToken(c)).toBe("test-token-1");
    expect(await cfToken(c)).toBe("test-token-1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://cf.test.invalid/get-token");
    expect(calls[0].init.method).toBe("GET");
    expect(header(calls[0], "Authorization")).toBe(c.secretKey);
  });

  it("shares one sign-in between callers at the same time", async () => {
    const c = cfg();
    replies.push(json(200, { token: "test-token-1" }));
    expect(await Promise.all([cfToken(c), cfToken(c), cfToken(c)])).toEqual(["test-token-1", "test-token-1", "test-token-1"]);
    expect(calls).toHaveLength(1);
  });

  it("signs in again when asked fresh, or a little before the time is up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T05:00:00Z"));
    const c = cfg({ tokenTtlSec: 600 });
    replies.push(json(200, { token: "t1" }), json(200, { token: "t2" }), json(200, { token: "t3" }));
    expect(await cfToken(c)).toBe("t1");
    expect(await cfToken(c, { fresh: true })).toBe("t2");
    vi.setSystemTime(new Date("2026-12-23T05:08:00Z")); // 8 of 10 minutes
    expect(await cfToken(c)).toBe("t2");
    vi.setSystemTime(new Date("2026-12-23T05:09:30Z")); // inside the last minute
    expect(await cfToken(c)).toBe("t3");
    expect(calls).toHaveLength(3);
  });

  it("fails clearly when the sign-in is refused or has no token", async () => {
    replies.push(json(401, { returnStatus: { returnCode: "100001", returnText: "Invalid key" } }));
    await expect(cfToken(cfg())).rejects.toMatchObject({ name: "CreditFairError", message: "Credit Fair sign-in failed.", httpStatus: 401, returnCode: "100001" });
    replies.push(json(200, { token: "" }));
    await expect(cfToken(cfg())).rejects.toBeInstanceOf(CreditFairError);
    replies.push(fail());
    await expect(cfToken(cfg())).rejects.toMatchObject({ message: "Credit Fair did not answer.", httpStatus: null });
  });

  it("does not keep a failed sign-in", async () => {
    const c = cfg();
    replies.push(raw(500, "oops"), json(200, { token: "t2" }));
    await expect(cfToken(c)).rejects.toBeInstanceOf(CreditFairError);
    expect(await cfToken(c)).toBe("t2");
  });
});

describe("cfFetch", () => {
  it("sends the token in both headers and reads the reply", async () => {
    const c = cfg();
    replies.push(json(200, { token: "test-token-1" }), raw(200, '{"returnCode": 000000, "applicationNo": "NB1", "status": "approved"}'));
    const r = await cfFetch(c, "customerRest/customerSrv/fetch-loan-status?applicationNo=NB1");
    expect(calls[1].url).toBe("https://cf.test.invalid/customerRest/customerSrv/fetch-loan-status?applicationNo=NB1");
    expect(header(calls[1], "Authorization")).toBe("test-token-1");
    expect(header(calls[1], "X-AUTH-TOKEN")).toBe("test-token-1");
    expect(calls[1].init.signal).toBeInstanceOf(AbortSignal);
    expect(r).toMatchObject({ ok: true, httpStatus: 200, returnCode: "000000", data: { applicationNo: "NB1", status: "approved" } });
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("posts JSON", async () => {
    replies.push(json(200, { token: "t" }), json(200, { request_id: "r", returnStatus: { returnCode: "000000", returnText: "Success" } }));
    const r = await cfFetch(cfg(), "/customerRest/customerSrv/bankDetails", { method: "POST", body: { cif: 1 } });
    expect(calls[1].init.method).toBe("POST");
    expect(calls[1].init.body).toBe('{"cif":1}');
    expect(header(calls[1], "Content-Type")).toBe("application/json");
    expect(r).toMatchObject({ ok: true, requestId: "r", returnText: "Success" });
  });

  it("signs in again once on 401 / 403 and repeats the call", async () => {
    replies.push(json(200, { token: "old" }), json(401, {}), json(200, { token: "new" }), json(200, { returnCode: "000000" }));
    const r = await cfFetch(cfg(), "/x", { method: "POST", body: {} });
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual(["https://cf.test.invalid/get-token", "https://cf.test.invalid/x", "https://cf.test.invalid/get-token", "https://cf.test.invalid/x"]);
    expect(header(calls[3], "X-AUTH-TOKEN")).toBe("new");
  });

  it("drops the kept token on a refusal about it that isn't 401 / 403; sends only a GET again at once", async () => {
    const c = cfg();
    const expired = json(200, { returnStatus: { returnCode: "100002", returnText: "Token expired" } });
    // A POST: given back, never repeated; the next call signs in again.
    replies.push(json(200, { token: "old" }), expired);
    expect(await cfFetch(c, "/x", { method: "POST", body: {} })).toMatchObject({ ok: false, returnText: "Token expired" });
    expect(calls).toHaveLength(2);
    replies.push(json(200, { token: "new" }), json(200, { returnCode: "000000" }));
    expect((await cfFetch(c, "/x", { method: "POST", body: {} })).ok).toBe(true);
    expect(calls.map((x) => x.url)).toEqual(["https://cf.test.invalid/get-token", "https://cf.test.invalid/x", "https://cf.test.invalid/get-token", "https://cf.test.invalid/x"]);
    expect(header(calls[3], "X-AUTH-TOKEN")).toBe("new");
    // A GET: signs in again and is sent again once.
    calls = [];
    replies.push(json(200, { token: "t1" }), expired, json(200, { token: "t2" }), json(200, { returnCode: "000000" }));
    expect((await cfFetch(cfg(), "/y")).ok).toBe(true);
    expect(calls).toHaveLength(4);
    expect(CF_AUTH_TEXT_RE.test("Unauthorized access")).toBe(true);
    expect(CF_AUTH_TEXT_RE.test("Invalid PAN")).toBe(false);
  });

  it("gives the 403 back when the second sign-in is refused too", async () => {
    replies.push(json(200, { token: "a" }), json(403, {}), json(200, { token: "b" }), json(403, {}));
    const r = await cfFetch(cfg(), "/x");
    expect(r).toMatchObject({ ok: false, httpStatus: 403 });
    expect(calls).toHaveLength(4);
  });

  it("repeats a GET once on a 5xx or a network error", async () => {
    replies.push(json(200, { token: "t" }), raw(503, ""), json(200, [{ id: 1 }]));
    expect(await cfFetch(cfg(), "/merchantRest/merchantSrv/getOffers")).toMatchObject({ ok: true, data: [{ id: 1 }] });
    expect(calls).toHaveLength(3);

    calls = [];
    replies.push(json(200, { token: "t" }), fail(), json(200, []));
    expect((await cfFetch(cfg(), "/y")).ok).toBe(true);
    expect(calls).toHaveLength(3);

    calls = [];
    replies.push(json(200, { token: "t" }), raw(502, "bad gateway"), raw(502, "bad gateway"));
    expect(await cfFetch(cfg(), "/z")).toMatchObject({ ok: false, httpStatus: 502, data: null });
    expect(calls).toHaveLength(3);
  });

  it("never repeats a POST on a 5xx or a network error", async () => {
    replies.push(json(200, { token: "t" }), raw(500, ""));
    expect(await cfFetch(cfg(), "/customerRest/customerSrv/createCustomer", { method: "POST", body: {} })).toMatchObject({ ok: false, httpStatus: 500 });
    expect(calls).toHaveLength(2);

    calls = [];
    replies.push(json(200, { token: "t" }), fail("TimeoutError"));
    await expect(cfFetch(cfg(), "/customerRest/customerSrv/createCustomer", { method: "POST", body: {} }))
      .rejects.toMatchObject({ name: "CreditFairError", message: "Credit Fair took too long to answer." });
    expect(calls).toHaveLength(2);
  });

  it("in relay mode sends the sign-in and every call to the relay, with the relay key", async () => {
    const c = cfg({ baseUrl: "https://relay.test.invalid/api/creditfair/uat-relay", relayKey: "test-relay-key" });
    replies.push(json(200, { token: "t" }), json(200, { returnCode: "000000" }));
    expect((await cfFetch(c, CF_ENDPOINTS.saveConsent.path, { method: "POST", body: {} })).ok).toBe(true);
    expect(calls.map((x) => x.url)).toEqual([
      "https://relay.test.invalid/api/creditfair/uat-relay/get-token",
      "https://relay.test.invalid/api/creditfair/uat-relay/customerRest/customerSrv/save-consent",
    ]);
    expect(calls.map((x) => header(x, CF_RELAY_KEY_HEADER))).toEqual(["test-relay-key", "test-relay-key"]);
    expect(header(calls[0], "Authorization")).toBe(c.secretKey);
    expect(header(calls[1], "X-AUTH-TOKEN")).toBe("t");
  });

  it("in relay mode waits longer than the relay gives Credit Fair, for the sign-in and every call", async () => {
    const waits = vi.spyOn(AbortSignal, "timeout");
    try {
      const c = cfg({ baseUrl: "https://relay.test.invalid/api/creditfair/uat-relay", relayKey: "test-relay-key" });
      replies.push(json(200, { token: "t" }), json(200, { returnCode: "000000" }));
      await cfFetch(c, CF_ENDPOINTS.createCustomer.path, { method: "POST", body: {}, timeoutMs: 5000 });
      const relayed = waits.mock.calls.map(([ms]) => ms);
      expect(relayed).toHaveLength(2);
      expect(relayed.every((ms) => ms > CF_RELAY_TIMEOUT_MS)).toBe(true);

      waits.mockClear();
      replies.push(json(200, { token: "t" }), json(200, { returnCode: "000000" }));
      await cfFetch(cfg(), CF_ENDPOINTS.getOffers.path);
      expect(waits.mock.calls.map(([ms]) => ms).every((ms) => ms < CF_RELAY_TIMEOUT_MS)).toBe(true);
    } finally {
      waits.mockRestore();
    }
  });

  it("sends no relay key outside relay mode", async () => {
    replies.push(json(200, { token: "t" }), json(200, { returnCode: "000000" }));
    await cfFetch(cfg(), CF_ENDPOINTS.getOffers.path);
    expect(calls.map((x) => header(x, CF_RELAY_KEY_HEADER))).toEqual([null, null]);
  });

  it("throws when a GET gets no answer twice", async () => {
    replies.push(json(200, { token: "t" }), fail(), fail());
    await expect(cfFetch(cfg(), "/y")).rejects.toMatchObject({ message: "Credit Fair did not answer." });
  });
});

describe("logLenderCall", () => {
  const fakeDb = (insert: (row: Record<string, unknown>) => Promise<{ error: { message: string } | null }>) =>
    ({ from: vi.fn(() => ({ insert })) }) as unknown as SupabaseClient;

  it("writes one capped row, with the defaults", async () => {
    const insert = vi.fn(async () => ({ error: null }));
    const d = fakeDb(insert);
    await logLenderCall(d, { env: "uat", direction: "out", action: "create_customer", ok: false, http_status: 400.2,
      return_text: "x".repeat(800), duration_ms: 1234.6, error: "e".repeat(600) });
    expect((d.from as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe("lender_api_calls");
    const row = (insert.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(row).toMatchObject({ env: "uat", lender_key: "creditfair", application_id: null, direction: "out", action: "create_customer",
      http_status: 400, return_code: null, request_id: null, ok: false, duration_ms: 1235, actor_id: null });
    expect(String(row.return_text)).toHaveLength(500);
    expect(String(row.error)).toHaveLength(500);
  });

  it("never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(logLenderCall(fakeDb(async () => ({ error: { message: "denied" } })), { env: "live", direction: "in", action: "a", ok: true })).resolves.toBeUndefined();
    await expect(logLenderCall(fakeDb(async () => { throw new Error("down"); }), { env: "live", direction: "in", action: "a", ok: true })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("cfCall", () => {
  it("adds the query, encoded, and uses the endpoint's method", async () => {
    replies.push(json(200, { token: "t" }), json(200, { returnCode: "000000", applicationNo: "NB0000001", status: "approved" }));
    const c = cfg();
    const r = await cfCall(c, CF_ENDPOINTS.fetchLoanStatus, { query: { applicationNo: "NB0000001" } });
    expect(calls[1].url).toBe("https://cf.test.invalid/customerRest/customerSrv/fetch-loan-status?applicationNo=NB0000001");
    expect(calls[1].init.method).toBe("GET");
    expect(r.ok).toBe(true);
    replies.push(json(200, []));
    await cfCall(c, CF_ENDPOINTS.fetchLoanStatus, { query: { applicationNo: "NB 1&x=2" } });
    expect(calls[2].url).toBe("https://cf.test.invalid/customerRest/customerSrv/fetch-loan-status?applicationNo=NB+1%26x%3D2");
  });

  it("posts the body with no query", async () => {
    replies.push(json(200, { token: "t" }), json(200, { returnStatus: { returnCode: "000000", returnText: "Success" } }));
    await cfCall(cfg(), CF_ENDPOINTS.saveConsent, { body: { applicationNo: "NB0000001" }, query: {} });
    expect(calls[1].url).toBe(`https://cf.test.invalid${CF_ENDPOINTS.saveConsent.path}`);
    expect(calls[1].init.method).toBe("POST");
    expect(calls[1].init.body).toBe('{"applicationNo":"NB0000001"}');
  });
});
