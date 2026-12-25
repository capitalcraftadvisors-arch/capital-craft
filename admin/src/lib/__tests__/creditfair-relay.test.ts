import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CF_ENDPOINTS, CF_RELAY_KEY_HEADER } from "../creditfair";
import {
  CF_RELAY_KEY_ENV, CF_RELAY_MAX_BYTES, CF_RELAY_TIMEOUT_MS, CF_UAT_BASE, relayEndpoint, relayHeaders, relayKeyOk, relayUrl,
} from "../creditfair-relay";
import { DELETE, GET, OPTIONS, POST, PUT } from "@/app/api/creditfair/uat-relay/[...path]/route";

const KEY = { CREDITFAIR_RELAY_KEY: " test-relay-key\n" } as unknown as NodeJS.ProcessEnv;
const withKey = (key?: string) => new Headers(key === undefined ? {} : { [CF_RELAY_KEY_HEADER]: key });

describe("the relay's fixed settings", () => {
  it("goes to Credit Fair's UAT only, 26 MB, 60 s", () => {
    expect(CF_UAT_BASE).toBe("https://mconnectuat.creditfair.in");
    expect(CF_RELAY_KEY_ENV).toBe("CREDITFAIR_RELAY_KEY");
    expect(CF_RELAY_MAX_BYTES).toBe(26 * 1024 * 1024);
    expect(CF_RELAY_TIMEOUT_MS).toBe(60_000);
  });
});

describe("relayKeyOk", () => {
  it("takes the server's key (trimmed)", () => {
    expect(relayKeyOk(withKey("test-relay-key"), KEY)).toBe(true);
    expect(relayKeyOk(withKey(" test-relay-key "), KEY)).toBe(true);
  });

  it("refuses a wrong, missing or empty key, and any key when the server has none", () => {
    expect(relayKeyOk(withKey("test-relay-kez"), KEY)).toBe(false);
    expect(relayKeyOk(withKey("test-relay-key-2"), KEY)).toBe(false);
    expect(relayKeyOk(withKey(""), KEY)).toBe(false);
    expect(relayKeyOk(withKey(), KEY)).toBe(false);
    expect(relayKeyOk(withKey("test-relay-key"), {} as NodeJS.ProcessEnv)).toBe(false);
    expect(relayKeyOk(withKey(""), { CREDITFAIR_RELAY_KEY: "  " } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe("relayEndpoint", () => {
  it("finds every endpoint lib/creditfair calls, with its method", () => {
    for (const e of Object.values(CF_ENDPOINTS)) {
      expect(relayEndpoint(e.path.slice(1).split("/"))).toEqual(e);
    }
    expect(relayEndpoint(["get-token"])).toEqual({ method: "GET", path: "/get-token" });
    expect(relayEndpoint(["customerRest", "customerSrv", "createCustomer"])?.method).toBe("POST");
  });

  it("is null for any other path", () => {
    expect(relayEndpoint([])).toBeNull();
    expect(relayEndpoint(undefined)).toBeNull();
    expect(relayEndpoint(["customerRest"])).toBeNull();
    expect(relayEndpoint(["customerRest", "customerSrv"])).toBeNull();
    expect(relayEndpoint(["customerRest", "customerSrv", "createcustomer"])).toBeNull();
    expect(relayEndpoint(["customerRest", "customerSrv", "createCustomer", "x"])).toBeNull();
    expect(relayEndpoint(["get-token", ""])).toBeNull();
    expect(relayEndpoint(["..", "get-token"])).toBeNull();
    expect(relayEndpoint(["customerRest/customerSrv/createCustomer"])).toBeNull();
    expect(relayEndpoint(["admin", "users"])).toBeNull();
  });
});

describe("relayUrl", () => {
  it("is the UAT base, the listed path and the query as sent", () => {
    expect(relayUrl(CF_ENDPOINTS.getToken, "")).toBe("https://mconnectuat.creditfair.in/get-token");
    expect(relayUrl(CF_ENDPOINTS.fetchLoanStatus, "?applicationNo=NB1"))
      .toBe("https://mconnectuat.creditfair.in/customerRest/customerSrv/fetch-loan-status?applicationNo=NB1");
    expect(relayUrl(CF_ENDPOINTS.getOffers, "?")).toBe("https://mconnectuat.creditfair.in/merchantRest/merchantSrv/getOffers");
    expect(relayUrl(CF_ENDPOINTS.getOffers, "@evil.test.invalid")).toBe("https://mconnectuat.creditfair.in/merchantRest/merchantSrv/getOffers");
  });
});

describe("relayHeaders", () => {
  it("passes on only Authorization and X-AUTH-TOKEN, plus JSON headers", () => {
    const h = relayHeaders(new Headers({
      Authorization: "test-token", "X-AUTH-TOKEN": "test-token", [CF_RELAY_KEY_HEADER]: "test-relay-key",
      Cookie: "a=b", "X-Forwarded-For": "1.2.3.4", Host: "relay.test.invalid",
    }), true);
    expect([...h.entries()].sort()).toEqual([
      ["accept", "application/json"], ["authorization", "test-token"], ["content-type", "application/json"], ["x-auth-token", "test-token"],
    ]);
    expect(relayHeaders(new Headers(), false).get("content-type")).toBeNull();
  });
});

// ── The route, with fetch replaced ──────────────────────────────────

const RELAY = "https://relay.test.invalid/api/creditfair/uat-relay";
type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let reply: () => Response | Promise<Response>;

const call = (handler: typeof GET, method: string, path: string, init: { key?: string; body?: string; headers?: Record<string, string> } = {}) => {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.key !== undefined) headers[CF_RELAY_KEY_HEADER] = init.key;
  const segments = path.split("?")[0].slice(1).split("/");
  return handler(new Request(`${RELAY}${path}`, { method, headers, body: init.body }), { params: { path: segments } })
    .then((r) => ({ r }));
};

describe("/api/creditfair/uat-relay/[...path]", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    calls = [];
    reply = () => new Response('{"token":"t"}', { status: 200, headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return reply();
    }));
    vi.stubEnv("CREDITFAIR_RELAY_KEY", "test-relay-key");
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    errors.mockRestore();
  });

  it("passes a GET on to UAT and gives the answer back as it is", async () => {
    reply = () => new Response('{"status": "approved"}', { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
    const { r } = await call(GET, "GET", "/customerRest/customerSrv/fetch-loan-status?applicationNo=NB1", {
      key: "test-relay-key", headers: { Authorization: "test-token", "X-AUTH-TOKEN": "test-token" },
    });
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('{"status": "approved"}');
    expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://mconnectuat.creditfair.in/customerRest/customerSrv/fetch-loan-status?applicationNo=NB1");
    const sent = new Headers(calls[0].init.headers);
    expect(sent.get("authorization")).toBe("test-token");
    expect(sent.get("x-auth-token")).toBe("test-token");
    expect(sent.get(CF_RELAY_KEY_HEADER)).toBeNull();
    expect(calls[0].init.body).toBeUndefined();
    expect(calls[0].init.redirect).toBe("manual");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it("passes a POST's JSON body on, and Credit Fair's error status as it is", async () => {
    reply = () => new Response('{"returnStatus":{"returnCode":"201002"}}', { status: 400 });
    const { r } = await call(POST, "POST", "/customerRest/customerSrv/save-consent", { key: "test-relay-key", body: '{"cif":1}' });
    expect(r.status).toBe(400);
    expect(await r.text()).toBe('{"returnStatus":{"returnCode":"201002"}}');
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.body).toBe('{"cif":1}');
    expect(new Headers(calls[0].init.headers).get("content-type")).toBe("application/json");
  });

  it("is 404 with no body for a missing or wrong key, or no key on this server, before anything else", async () => {
    for (const key of [undefined, "", "nope"]) {
      const { r } = await call(GET, "GET", "/get-token", { key });
      expect(r.status).toBe(404);
      expect(await r.text()).toBe("");
    }
    vi.stubEnv("CREDITFAIR_RELAY_KEY", "");
    expect((await call(GET, "GET", "/get-token", { key: "" })).r.status).toBe(404);
    expect((await call(PUT, "PUT", "/admin/x", { key: "nope" })).r.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("checks the key on OPTIONS too: 404 without it (no method list), 405 with it", async () => {
    let { r } = await call(OPTIONS, "OPTIONS", "/get-token");
    expect(r.status).toBe(404);
    expect(r.headers.get("Allow")).toBeNull();
    expect(await r.text()).toBe("");
    ({ r } = await call(OPTIONS, "OPTIONS", "/customerRest/customerSrv/createCustomer", { key: "test-relay-key" }));
    expect(r.status).toBe(405);
    expect(r.headers.get("Allow")).toBe("POST");
    expect(calls).toHaveLength(0);
  });

  it("is 404 for a path lib/creditfair doesn't call", async () => {
    const { r } = await call(GET, "GET", "/customerRest/customerSrv/somethingElse", { key: "test-relay-key" });
    expect(r.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("is 405 for a method that path isn't called with", async () => {
    let { r } = await call(POST, "POST", "/get-token", { key: "test-relay-key", body: "{}" });
    expect(r.status).toBe(405);
    expect(r.headers.get("Allow")).toBe("GET");
    ({ r } = await call(GET, "GET", "/customerRest/customerSrv/createCustomer", { key: "test-relay-key" }));
    expect(r.status).toBe(405);
    expect(r.headers.get("Allow")).toBe("POST");
    ({ r } = await call(DELETE, "DELETE", "/get-token", { key: "test-relay-key" }));
    expect(r.status).toBe(405);
    expect(calls).toHaveLength(0);
  });

  it("is 413 for a body over 26 MB", async () => {
    const { r } = await call(POST, "POST", "/customerRest/documentSrv/uploadDocument", {
      key: "test-relay-key", body: "x", headers: { "content-length": String(CF_RELAY_MAX_BYTES + 1) },
    });
    expect(r.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it("is 504 / 502 when Credit Fair takes too long or doesn't answer; logs only the path", async () => {
    reply = () => { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; };
    let { r } = await call(GET, "GET", "/customerRest/customerSrv/fetch-loan-status?applicationNo=NB1", { key: "test-relay-key", headers: { Authorization: "test-token" } });
    expect(r.status).toBe(504);
    reply = () => { throw new TypeError("fetch failed"); };
    ({ r } = await call(POST, "POST", "/customerRest/customerSrv/bankDetails", { key: "test-relay-key", body: '{"acno":"123"}' }));
    expect(r.status).toBe(502);
    const logged = errors.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("/customerRest/customerSrv/fetch-loan-status");
    expect(logged).not.toContain("NB1");
    expect(logged).not.toContain("test-token");
    expect(logged).not.toContain("123");
  });
});
