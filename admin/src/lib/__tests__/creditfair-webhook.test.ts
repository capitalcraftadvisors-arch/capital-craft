import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The anon database client the route uses: only its rpc() is needed. publicDb
// is a spy, to see which database an env's events go to.
const rpc = vi.hoisted(() => vi.fn());
const publicDb = vi.hoisted(() => vi.fn((_project?: { url: string; anonKey: string }) => ({ rpc })));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), publicDb }));
// The database this server is on (lib/supabase-config SUPABASE_URL), switchable per
// test: a dummy TEST project by default, as on localhost.
const own = vi.hoisted(() => ({ url: "https://test-project.test.invalid" }));
vi.mock("@/lib/supabase-config", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/supabase-config")>();
  return { ...real, get SUPABASE_URL() { return own.url; } };
});

import { PROD_SUPABASE_URL } from "@/lib/supabase-config";
import {
  CF_UAT_DB_BAD, CF_UAT_DB_ENV, CF_WEBHOOK_MAX_BYTES, CF_WEBHOOK_TOKEN_ENV, readBodyCapped, webhookDb, webhookFields, webhookPayload,
  webhookTokenOk, webhookTokenUnset,
} from "../creditfair-webhook";
import { DELETE, GET, OPTIONS, PATCH, POST, PUT } from "@/app/api/webhooks/creditfair/[env]/[token]/route";

const TOKENS = { CREDITFAIR_WEBHOOK_TOKEN_UAT: "test-token-uat", CREDITFAIR_WEBHOOK_TOKEN_LIVE: " test-token-live\n" } as unknown as NodeJS.ProcessEnv;

describe("webhookTokenOk", () => {
  it("names each link's env var", () => {
    expect(CF_WEBHOOK_TOKEN_ENV).toEqual({ uat: "CREDITFAIR_WEBHOOK_TOKEN_UAT", live: "CREDITFAIR_WEBHOOK_TOKEN_LIVE" });
  });

  it("takes the right token for each env (the env var trimmed)", () => {
    expect(webhookTokenOk("uat", "test-token-uat", TOKENS)).toBe(true);
    expect(webhookTokenOk("live", "test-token-live", TOKENS)).toBe(true);
  });

  it("refuses a wrong token, the other env's token, an unknown env or an unset var", () => {
    expect(webhookTokenOk("uat", "test-token-live", TOKENS)).toBe(false);
    expect(webhookTokenOk("live", "test-token-uat", TOKENS)).toBe(false);
    expect(webhookTokenOk("uat", "test-token-ua", TOKENS)).toBe(false);
    expect(webhookTokenOk("uat", "", TOKENS)).toBe(false);
    expect(webhookTokenOk("UAT", "test-token-uat", TOKENS)).toBe(false);
    expect(webhookTokenOk("prod", "test-token-uat", TOKENS)).toBe(false);
    expect(webhookTokenOk("uat", "test-token-uat", {} as NodeJS.ProcessEnv)).toBe(false);
    expect(webhookTokenOk("uat", "", { CREDITFAIR_WEBHOOK_TOKEN_UAT: "   " } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });

  it("tells a known env whose token isn't set on this server", () => {
    expect(webhookTokenUnset("uat", TOKENS)).toBe(false);
    expect(webhookTokenUnset("live", { CREDITFAIR_WEBHOOK_TOKEN_LIVE: "  " } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(webhookTokenUnset("prod", {} as NodeJS.ProcessEnv)).toBe(false);
  });
});

// Dummy TEST project settings (never a real project).
const UAT_DB = { CREDITFAIR_UAT_SUPABASE_URL: "https://uat-db.test.invalid/", CREDITFAIR_UAT_SUPABASE_ANON_KEY: " test-anon-uat " } as unknown as NodeJS.ProcessEnv;

describe("webhookDb", () => {
  it("names the TEST project's settings", () => {
    expect(CF_UAT_DB_ENV).toEqual({ url: "CREDITFAIR_UAT_SUPABASE_URL", anonKey: "CREDITFAIR_UAT_SUPABASE_ANON_KEY" });
  });

  it("stores UAT events in the TEST project when both settings are set", () => {
    expect(webhookDb("uat", UAT_DB)).toEqual({ url: "https://uat-db.test.invalid", anonKey: "test-anon-uat" });
  });

  it("uses the app's own database for live always, and for UAT without the settings (localhost)", () => {
    expect(webhookDb("live", UAT_DB)).toBeNull();
    expect(webhookDb("uat", {} as NodeJS.ProcessEnv)).toBeNull();
    expect(webhookDb("uat", { CREDITFAIR_UAT_SUPABASE_URL: " ", CREDITFAIR_UAT_SUPABASE_ANON_KEY: "" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(webhookDb("uat", {} as NodeJS.ProcessEnv, "https://test-project.test.invalid")).toBeNull();
  });

  it("never stores a UAT event in PROD: a server on PROD without the settings refuses it", () => {
    const none = {} as NodeJS.ProcessEnv;
    expect(() => webhookDb("uat", none, PROD_SUPABASE_URL)).toThrow(CF_UAT_DB_BAD);
    expect(() => webhookDb("uat", { CREDITFAIR_UAT_SUPABASE_URL: " " } as unknown as NodeJS.ProcessEnv, `${PROD_SUPABASE_URL}/`)).toThrow(CF_UAT_DB_BAD);
    expect(webhookDb("uat", UAT_DB, PROD_SUPABASE_URL)).toEqual({ url: "https://uat-db.test.invalid", anonKey: "test-anon-uat" });
    expect(webhookDb("live", none, PROD_SUPABASE_URL)).toBeNull();
  });

  it("refuses settings half set, not https, or naming the PROD project", () => {
    const bad = (over: Record<string, string>) => () => webhookDb("uat", { ...UAT_DB, ...over } as NodeJS.ProcessEnv);
    expect(bad({ CREDITFAIR_UAT_SUPABASE_ANON_KEY: "" })).toThrow(CF_UAT_DB_BAD);
    expect(bad({ CREDITFAIR_UAT_SUPABASE_URL: "" })).toThrow(CF_UAT_DB_BAD);
    expect(bad({ CREDITFAIR_UAT_SUPABASE_URL: "http://uat-db.test.invalid" })).toThrow(CF_UAT_DB_BAD);
    expect(bad({ CREDITFAIR_UAT_SUPABASE_URL: "not a url" })).toThrow(CF_UAT_DB_BAD);
    expect(bad({ CREDITFAIR_UAT_SUPABASE_URL: PROD_SUPABASE_URL })).toThrow(CF_UAT_DB_BAD);
  });
});

const streamOf = (parts: string[]) => {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) { for (const p of parts) c.enqueue(enc.encode(p)); c.close(); },
  });
};
const streamed = (parts: string[], headers: Record<string, string> = {}) =>
  new Request("https://app.test.invalid/x", { method: "POST", body: streamOf(parts), headers, duplex: "half" } as RequestInit);

describe("readBodyCapped", () => {
  it("reads the body as text", async () => {
    expect(await readBodyCapped(new Request("https://app.test.invalid/x", { method: "POST", body: '{"a":"₹ ok"}' }))).toBe('{"a":"₹ ok"}');
    expect(await readBodyCapped(streamed(['{"a":', '"b"}']))).toBe('{"a":"b"}');
    expect(await readBodyCapped(new Request("https://app.test.invalid/x", { method: "POST" }))).toBe("");
  });

  it("drops NUL characters", async () => {
    expect(await readBodyCapped(streamed(["a\u0000b"]))).toBe("ab");
  });

  it("refuses a body over the cap by its Content-Length, without reading it", async () => {
    const req = streamed(["small"], { "content-length": String(CF_WEBHOOK_MAX_BYTES + 1) });
    expect(await readBodyCapped(req)).toBeNull();
  });

  it("refuses a body that grows past the cap while it streams", async () => {
    expect(await readBodyCapped(streamed(["12345", "67890"]), 8)).toBeNull();
    expect(await readBodyCapped(streamed(["1234", "5678"]), 8)).toBe("12345678");
  });
});

describe("webhookPayload", () => {
  it("parses leniently", () => {
    expect(webhookPayload('{ "returnCode": 000000, "applicationNo": 297 }')).toEqual({ returnCode: "000000", applicationNo: 297 });
  });

  it("is null when it isn't JSON or a jsonb can't hold it", () => {
    expect(webhookPayload("not json")).toBeNull();
    expect(webhookPayload('{"a":"x\\u0000y"}')).toBeNull();
    expect(webhookPayload('{"a":"\\ud800"}')).toBeNull();
    expect(webhookPayload('{"a":"\\ud83d\\ude00"}')).toEqual({ a: "😀" });
  });
});

describe("webhookFields", () => {
  it("reads the four fields from the parsed event, numbers as text", () => {
    const raw = '{ "returnCode": 000000, "applicationNo": 297, "status": "approved", "type": "Application-Webhook", "uniqueIdNumber": "TFR00033453" }';
    expect(webhookFields(webhookPayload(raw), raw))
      .toEqual({ application_no: "297", type: "Application-Webhook", status: "approved", unique_id_number: "TFR00033453" });
  });

  it("reads them from the raw text when it isn't JSON (Credit Fair's NACH example misses a comma)", () => {
    const raw = '{ "returnCode": 000000, "applicationNo": 297, "type" :"NACH-Webhook" "uniqueIdNumber" : "TFR00033453", "status": "submitted", "data": {} }';
    expect(webhookPayload(raw)).toBeNull();
    expect(webhookFields(null, raw))
      .toEqual({ application_no: "297", type: "NACH-Webhook", status: "submitted", unique_id_number: "TFR00033453" });
  });

  it("is null for missing or blank fields, and caps each at 64", () => {
    expect(webhookFields({ applicationNo: "  ", status: true, type: "x".repeat(80) }, ""))
      .toEqual({ application_no: null, type: "x".repeat(64), status: null, unique_id_number: null });
    expect(webhookFields(null, "")).toEqual({ application_no: null, type: null, status: null, unique_id_number: null });
  });

  it("never reads a nested key from a parsed event", () => {
    const p = { status: "approved", data: { applicationNo: "NB9", type: "x" } };
    expect(webhookFields(p, JSON.stringify(p))).toEqual({ application_no: null, type: null, status: "approved", unique_id_number: null });
  });
});

// ── The route ───────────────────────────────────────────────────────

const URL_OF = (env: string, token: string) => `https://app.test.invalid/api/webhooks/creditfair/${env}/${token}`;
const post = (env: string, token: string, body: string, headers: Record<string, string> = {}) =>
  POST(new Request(URL_OF(env, token), { method: "POST", body, headers }), { params: { env, token } });

const APPROVED = '{ "returnCode": 000000, "applicationNo": 297, "status": "approved", "type": "Application-Webhook", "uniqueIdNumber": "TFR00033453", "data": { "approved_amount": 50000 } }';

describe("POST /api/webhooks/creditfair/[env]/[token]", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    rpc.mockReset();
    publicDb.mockClear();
    vi.stubEnv("CREDITFAIR_UAT_SUPABASE_URL", "");
    vi.stubEnv("CREDITFAIR_UAT_SUPABASE_ANON_KEY", "");
    vi.stubEnv("CREDITFAIR_WEBHOOK_TOKEN_UAT", "test-token-uat");
    vi.stubEnv("CREDITFAIR_WEBHOOK_TOKEN_LIVE", "test-token-live");
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    errors.mockRestore();
    own.url = "https://test-project.test.invalid";
  });

  it("stores the event once and answers OK", async () => {
    rpc.mockResolvedValue({ data: { ok: true, id: 1, duplicate: false }, error: null });
    const res = await post("uat", "test-token-uat", APPROVED, { "Credit-Fair-Signature": "sig-123" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "OK" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("creditfair_save_webhook", {
      p_env: "uat",
      p_token: "test-token-uat",
      p_raw_body: APPROVED,
      p_payload: { returnCode: "000000", applicationNo: 297, status: "approved", type: "Application-Webhook", uniqueIdNumber: "TFR00033453", data: { approved_amount: 50000 } },
      p_signature: "sig-123",
      p_application_no: "297",
      p_type: "Application-Webhook",
      p_status: "approved",
      p_unique_id_number: "TFR00033453",
    });
  });

  it("stores UAT events in the TEST project when this server has its settings, live in its own", async () => {
    rpc.mockResolvedValue({ data: { ok: true, id: 1, duplicate: false }, error: null });
    expect((await post("uat", "test-token-uat", APPROVED)).status).toBe(200);
    expect(publicDb).toHaveBeenLastCalledWith(undefined);

    vi.stubEnv("CREDITFAIR_UAT_SUPABASE_URL", "https://uat-db.test.invalid");
    vi.stubEnv("CREDITFAIR_UAT_SUPABASE_ANON_KEY", "test-anon-uat");
    expect((await post("uat", "test-token-uat", APPROVED)).status).toBe(200);
    expect(publicDb).toHaveBeenLastCalledWith({ url: "https://uat-db.test.invalid", anonKey: "test-anon-uat" });
    expect((await post("live", "test-token-live", APPROVED)).status).toBe(200);
    expect(publicDb).toHaveBeenLastCalledWith(undefined);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("is 500 and stores nothing when the UAT database settings are half set; logs no value", async () => {
    vi.stubEnv("CREDITFAIR_UAT_SUPABASE_URL", "https://uat-db.test.invalid");
    const res = await post("uat", "test-token-uat", APPROVED);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "ERROR" });
    expect(rpc).not.toHaveBeenCalled();
    const logged = errors.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain(CF_UAT_DB_BAD);
    expect(logged).not.toContain("uat-db.test.invalid");
  });

  it("on a server on PROD without the UAT database settings: UAT is 500 and stored nowhere, live is stored", async () => {
    own.url = PROD_SUPABASE_URL;
    rpc.mockResolvedValue({ data: { ok: true, id: 1, duplicate: false }, error: null });
    const res = await post("uat", "test-token-uat", APPROVED);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "ERROR" });
    expect(rpc).not.toHaveBeenCalled();
    expect(errors.mock.calls.map((c) => c.join(" ")).join("\n")).toContain(CF_UAT_DB_BAD);
    expect((await post("live", "test-token-live", APPROVED)).status).toBe(200);
    expect(publicDb).toHaveBeenLastCalledWith(undefined);
  });

  it("answers OK to an event it already has", async () => {
    rpc.mockResolvedValue({ data: { ok: true, id: null, duplicate: true }, error: null });
    const res = await post("live", "test-token-live", APPROVED);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "OK" });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_env: "live", p_signature: null });
  });

  it("stores a body that isn't JSON as raw text", async () => {
    rpc.mockResolvedValue({ data: { ok: true, id: 2, duplicate: false }, error: null });
    const res = await post("uat", "test-token-uat", "status=approved");
    expect(res.status).toBe(200);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_raw_body: "status=approved", p_payload: null, p_status: null });
  });

  it("is 404 with no body for a wrong token, the other env's token, an unknown env or an unset token", async () => {
    for (const [env, token] of [["uat", "nope"], ["uat", "test-token-live"], ["prod", "test-token-uat"], ["UAT", "test-token-uat"]]) {
      const res = await post(env, token, APPROVED);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    }
    vi.stubEnv("CREDITFAIR_WEBHOOK_TOKEN_LIVE", "");
    expect((await post("live", "", APPROVED)).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 413 for a body over 1 MB", async () => {
    const res = await post("uat", "test-token-uat", "x".repeat(CF_WEBHOOK_MAX_BYTES + 1));
    expect(res.status).toBe(413);
    expect(await res.text()).toBe("");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 500 when the event isn't stored, so Credit Fair sends it again; logs only env + error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "db down" } });
    let res = await post("uat", "test-token-uat", APPROVED);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "ERROR" });

    rpc.mockResolvedValue({ data: { ok: false, error: "invalid_key" }, error: null });
    res = await post("uat", "test-token-uat", APPROVED);
    expect(res.status).toBe(500);

    rpc.mockRejectedValue(new Error("network"));
    res = await post("uat", "test-token-uat", APPROVED);
    expect(res.status).toBe(500);

    const logged = errors.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("db down");
    expect(logged).toContain("invalid_key");
    expect(logged).not.toContain("test-token-uat");
    expect(logged).not.toContain("TFR00033453");
  });
});

describe("other methods", () => {
  it("are 405 with Allow: POST (OPTIONS too, not Next's own 204)", async () => {
    for (const handler of [GET, PUT, PATCH, DELETE, OPTIONS]) {
      const res = handler();
      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("POST");
      expect(await res.text()).toBe("");
    }
  });
});
