import { beforeEach, describe, expect, it, vi } from "vitest";

// The team's Credit Fair routes (app/api/admin/loan-app/[id]/creditfair): the
// login, the database (a fake `from` / `rpc` acting like 0167's functions),
// Credit Fair (cfConfig / cfCall) and Cloud Storage are all stand-ins. Never a
// real call, a real database or a real key.

const h = vi.hoisted(() => {
  const NOW = "2026-12-24T06:00:00.000Z";
  type Op = { table: string; kind: "select" | "insert"; filters: [string, unknown][]; or?: string; values?: unknown };
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const db = {
    ops: [] as Op[],
    rpcs: [] as { fn: string; args: Record<string, any> }[],
    loan: null as Record<string, any> | null,
    docs: [] as Record<string, any>[],
    row: null as Record<string, any> | null,
    events: [] as Record<string, any>[],
    epcApproved: true,
    lender: null as Record<string, any> | null,
    rpcError: {} as Record<string, string>,
    applied: 0,
  };
  const newRow = (a: Record<string, any>) => ({
    id: 7, application_id: a.p_application_id, env: a.p_env, application_no: null, cif: null, coif: null, offer_id: null,
    unique_customer_id: a.p_unique_customer_id, last_type: null, last_status: null, last_status_at: null, steps: {}, links: {},
    utr: null, rfd_at: null, nach_status: null, vkyc_status: null, agreement_status: null, merchant_comment: null,
    merchant_comment_at: null, docs_verified: {}, last_refreshed_at: null, created_at: NOW, updated_at: NOW,
    // to_jsonb gives every column; the routes answer only CF_APP_COLS.
    created_by: "00000000-0000-0000-0000-0000000000a1", approved_amount: null, create_lock_at: null,
  });
  const reply = (data: unknown) => ({ data, error: null });
  // 0167's team functions, as far as the routes see them.
  const RPC: Record<string, (a: Record<string, any>) => unknown> = {
    creditfair_open: (a) => {
      if (!db.row) db.row = newRow(a);
      return { ok: true, row: clone(db.row) };
    },
    creditfair_claim_step: ({ p_step, p_once, p_again }) => {
      const row = db.row;
      if (!row) return { ok: false, error: "not_found" };
      if (p_step === "create" && row.application_no) return { ok: false, error: "done", row: clone(row) };
      const st = row.steps[p_step]?.state ?? "";
      if (st === "sending") return { ok: false, error: "busy" };
      if (st === "unknown") return { ok: false, error: "unknown" };
      if (st === "done" && (p_once || !p_again)) return { ok: false, error: "done", row: clone(row) };
      row.steps[p_step] = { state: "sending", at: NOW, by: "00000000-0000-0000-0000-0000000000a1" };
      return { ok: true, row: clone(row) };
    },
    creditfair_save_step: ({ p_step, p_result, p_fields }) => {
      const row = db.row;
      if (!row) return { ok: false, error: "not_found" };
      const rec: Record<string, unknown> = { at: NOW };
      for (const [k, v] of Object.entries(p_result)) if (v != null) rec[k] = v;
      row.steps[p_step] = rec;
      row.application_no ??= p_fields?.application_no ?? null;
      row.cif ??= p_fields?.cif ?? null;
      if (p_fields?.coif) row.coif = p_fields.coif;
      if (p_fields?.offer_id) row.offer_id = p_fields.offer_id;
      row.unique_customer_id ??= p_fields?.unique_customer_id ?? null;
      return { ok: true, row: clone(row) };
    },
    creditfair_save_refresh: ({ p_status, p_links }) => {
      const row = db.row!;
      if (p_status) row.last_status = p_status;
      row.links = { ...row.links, ...p_links };
      row.last_refreshed_at = NOW;
      return { ok: true, row: clone(row) };
    },
    creditfair_apply_pending: () => ({ ok: true, linked: 0, applied: db.applied }),
    creditfair_clear_step: ({ p_step }) => {
      const row = db.row!;
      const cur = row.steps[p_step];
      if (!["unknown", "failed", "sending"].includes(cur?.state ?? "")) return { ok: false, error: "not_clearable" };
      // A send still inside its 7 minutes is running, not stuck.
      if (cur.state === "sending" && Date.parse(cur.at) > Date.now() - 7 * 60_000) return { ok: false, error: "not_clearable" };
      delete row.steps[p_step];
      return { ok: true, row: clone(row) };
    },
  };
  const fakeDb = {
    from(table: string) {
      const op: Op = { table, kind: "select", filters: [] };
      db.ops.push(op);
      const result = () => {
        if (op.kind === "insert") return reply(null);
        switch (table) {
          case "epc_applications": return reply(db.loan);
          case "user_application_docs": return reply(db.docs);
          case "creditfair_applications": return reply(db.row ? clone(db.row) : null);
          case "epc_lender_status": return reply({ approved: db.epcApproved });
          case "creditfair_webhook_events": return reply(db.events);
          case "loan_application_lenders": return reply(db.lender);
        }
        return { data: null, error: { message: `unexpected table ${table}` } };
      };
      const q: Record<string, any> = {
        select: () => q,
        eq: (c: string, v: unknown) => { op.filters.push([c, v]); return q; },
        or: (f: string) => { op.or = f; return q; },
        order: () => q,
        limit: () => q,
        insert: (v: unknown) => { op.kind = "insert"; op.values = v; return q; },
        maybeSingle: () => Promise.resolve(result()),
        then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
      };
      return q;
    },
    async rpc(fn: string, args: Record<string, any>) {
      db.rpcs.push({ fn, args: clone(args) });
      if (db.rpcError[fn]) return { data: null, error: { message: db.rpcError[fn] } };
      const run = RPC[fn];
      return run ? reply(run(args)) : { data: null, error: { message: `unexpected rpc ${fn}` } };
    },
  };
  const claims = {
    sub: "00000000-0000-0000-0000-0000000000a1", business_id: "00000000-0000-0000-0000-0000000000a1",
    business_type: "admin", role: "authenticated", hierarchy_role: "MANAGER" as string,
  };
  const who = { mainAdmin: false };
  return {
    NOW, db, fakeDb, claims, who, clone,
    requireLogin: vi.fn(async (_req: Request, opts?: { role?: string }) =>
      opts?.role === "main_admin" && !who.mainAdmin
        ? new Response(JSON.stringify({ ok: false, error: "main_admin_only" }), { status: 403 })
        : { token: "test-token", claims: { ...claims, hierarchy_role: who.mainAdmin ? "MAIN_ADMIN" : "MANAGER" } }),
    cfConfig: vi.fn(),
    cfCall: vi.fn(),
    objectSize: vi.fn(),
    downloadBuffer: vi.fn(),
    readHead: vi.fn(),
    cfMissing: vi.fn((): unknown[] => []),
    cfCreateCustomerBody: vi.fn(),
  };
});

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  requireLogin: h.requireLogin,
  dbAs: () => h.fakeDb,
}));
vi.mock("@/lib/creditfair", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/creditfair")>()),
  cfConfig: h.cfConfig,
  cfCall: h.cfCall,
}));
vi.mock("@/lib/gcs", () => ({ objectSize: h.objectSize, downloadBuffer: h.downloadBuffer, readHead: h.readHead }));
// The details check and the Create Customer body are LIB's (their own tests);
// here they are switched per test.
vi.mock("@/lib/creditfair-map", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/creditfair-map")>()),
  cfMissing: h.cfMissing,
}));
vi.mock("@/lib/creditfair-requests", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/creditfair-requests")>()),
  cfCreateCustomerBody: h.cfCreateCustomerBody,
}));

import { NextRequest } from "next/server";
import { CF_ENDPOINTS, CF_NOT_SET_UP, CF_UPLOAD_TIMEOUT_MS, CreditFairError, normaliseCfReply, type CfConfig, type CfEndpoint } from "@/lib/creditfair";
import { CF_DOC_MAX_BYTES, cfDocRefForPath } from "@/lib/creditfair-docs";
import { CF_BUSY, CF_NO_ANSWER_LAST } from "@/app/api/admin/loan-app/[id]/creditfair/_lib/context";
import { CF_DOC_NOT_IN_LOAN, CF_EPC_NOT_APPROVED, CF_FILE_NOT_FOUND, CF_NOT_APPROVED_LENDER } from "@/app/api/admin/loan-app/[id]/creditfair/_lib/actions";
import { POST } from "@/app/api/admin/loan-app/[id]/creditfair/[action]/route";

const APP = "11111111-2222-4333-8444-555555555555";
const EPC = "22222222-3333-4444-8555-666666666666";
const DOC_ID = "33333333-4444-4555-8666-777777777777";
const PAN = "ABCDE1234F";
const MOBILE = "9876543210";
const APP_NO = "NB0000001";
const { db } = h;

let cfgN = 0;
const config = (): CfConfig => ({ env: "uat", baseUrl: `https://cf-${cfgN}.test.invalid`, secretKey: "test-key-uat", tokenTtlSec: 1800 });

const baseLoan = () => ({
  id: APP, loan_display_id: "CC-L-0001", epc_business_id: EPC, is_demo: false, aborted_at: null, created_at: "2026-12-01T10:00:00Z",
  borrower_name: "Test Applicant", borrower_pan: PAN, borrower_mobile: MOBILE, bill_on_applicant_name: true,
  consent_at: "2026-12-20T10:00:00Z", consent_ip: "203.0.113.7", system_type: "on_grid",
  aadhaar_front_path: `applications/${APP}/aadhaar_front/1_front.jpg`,
  sanctioned_amount: 100000, approval_details_filled: true, approval_review_status: "approved", selected_tenure_years: 1,
  epc_business: { trade_name: "Demo Solar", legal_name: null, contact_name: null },
});
// A loan already made at Credit Fair (Create done).
const madeRow = (over: Record<string, unknown> = {}) => ({
  id: 7, application_id: APP, env: "uat", application_no: APP_NO, cif: 9617, coif: null, offer_id: "30867",
  unique_customer_id: "CC-L-0001", last_type: null, last_status: null, last_status_at: null,
  steps: { create: { state: "done", at: h.NOW } }, links: {}, utr: null, rfd_at: null, nach_status: null, vkyc_status: null,
  agreement_status: null, merchant_comment: null, merchant_comment_at: null, docs_verified: {}, last_refreshed_at: null,
  created_at: h.NOW, updated_at: h.NOW, ...over,
});

const ok = (data: Record<string, unknown> = {}, http = 200) =>
  normaliseCfReply(http, { ...data, returnStatus: { returnCode: "000000", returnText: "Success" } }, 12);
const refused = (code: string, text: string, http = 400) =>
  normaliseCfReply(http, { request_id: "req-1", returnStatus: { returnCode: code, returnText: text } }, 12);

const post = (action: string, body: unknown = {}) =>
  POST(new NextRequest(`https://app.test.invalid/api/admin/loan-app/${APP}/creditfair/${action}`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }), { params: { id: APP, action } });
const run = async (action: string, body: unknown = {}) => {
  const r = await post(action, body);
  return { status: r.status, body: (await r.json()) as Record<string, any> };
};

const callsTo = (ep: CfEndpoint) => h.cfCall.mock.calls.filter((c) => c[1] === ep);
const inserts = (table: string) => db.ops.filter((o) => o.table === table && o.kind === "insert").map((o) => o.values as Record<string, unknown>);
const rpcsOf = (fn: string) => db.rpcs.filter((r) => r.fn === fn);
const LOG_KEYS = ["action", "actor_id", "application_id", "direction", "duration_ms", "env", "error", "http_status", "lender_key", "ok",
  "request_id", "return_code", "return_text"];

beforeEach(() => {
  cfgN++;
  h.who.mainAdmin = false;
  h.requireLogin.mockClear();
  Object.assign(db, { ops: [], rpcs: [], loan: baseLoan(), docs: [], row: null, events: [], epcApproved: true, lender: null, rpcError: {}, applied: 0 });
  h.cfConfig.mockReset().mockImplementation(config);
  h.cfCall.mockReset().mockImplementation(async () => ok());
  h.objectSize.mockReset().mockResolvedValue(1000);
  h.downloadBuffer.mockReset().mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]));
  h.readHead.mockReset().mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]));
  h.cfMissing.mockReset().mockReturnValue([]);
  h.cfCreateCustomerBody.mockReset().mockReturnValue({ body: { name: "Test Applicant", panNumber: PAN, communicationMobileNumber: MOBILE }, problems: [] });
});

describe("every action", () => {
  it("answers 503 when Credit Fair isn't set up, without reading anything", async () => {
    h.cfConfig.mockReturnValue(null);
    h.who.mainAdmin = true;
    for (const action of ["preview", "create", "coapp", "bank", "document", "ebill", "consent", "refresh", "offers", "offer", "da", "references", "clear"]) {
      const r = await run(action, { offerId: "1", step: "create" });
      expect(r, action).toEqual({ status: 503, body: { ok: false, error: CF_NOT_SET_UP } });
    }
    expect(db.ops).toEqual([]);
    expect(db.rpcs).toEqual([]);
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown action, a prototype key included", async () => {
    for (const action of ["delete", "constructor", "__proto__", "toString"]) {
      expect((await run(action)).status, action).toBe(404);
    }
    expect(h.requireLogin).not.toHaveBeenCalled();
  });

  it("refuses a login that isn't the team's, and a bad application id", async () => {
    h.requireLogin.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "admin_only" }), { status: 403 }) as never);
    expect((await run("preview")).status).toBe(403);
    const r = await POST(new NextRequest("https://app.test.invalid/x", { method: "POST", body: "{}" }), { params: { id: "not-a-uuid", action: "preview" } });
    expect(r.status).toBe(400);
    expect(db.ops).toEqual([]);
  });

  it("never sends a demo loan to live, and never sends an aborted loan", async () => {
    h.cfConfig.mockReturnValue({ ...config(), env: "live" });
    db.loan = { ...baseLoan(), is_demo: true };
    expect((await run("preview")).status).toBe(403);
    h.cfConfig.mockImplementation(config);
    db.loan = { ...baseLoan(), aborted_at: "2026-12-22T10:00:00Z" };
    expect((await run("create", { offerId: "30867" })).body.error).toBe("This application is aborted.");
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("answers 500 with the error when the database fails", async () => {
    db.rpcError.creditfair_open = "database down";
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await run("create", { offerId: "30867" });
    expect(r).toEqual({ status: 500, body: { ok: false, error: "database down" } });
    expect(errors).toHaveBeenCalledWith("[creditfair]", "create", "database down");
    errors.mockRestore();
    expect(h.cfCall).not.toHaveBeenCalled();
  });
});

describe("preview", () => {
  it("reads the offers, picks the one for the loan's tenure, and writes no step", async () => {
    h.cfCall.mockImplementation(async (_c: unknown, ep: CfEndpoint) => ep === CF_ENDPOINTS.getOffers
      ? normaliseCfReply(200, [{ id: 30866, tenure: 6, interest_rate: 0 }, { id: 30867, tenure: 12, interest_rate: 9.99, emi_amount: 2291 }], 5)
      : ok());
    const r = await run("preview");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, env: "uat", epcApproved: true, row: null, problems: [], offersError: null, offerId: "30867" });
    expect(r.body.offers.map((o: { id: string }) => o.id)).toEqual(["30866", "30867"]);
    expect(r.body.plan[0]).toMatchObject({ key: "create", state: "todo" });
    expect(Array.isArray(r.body.sections)).toBe(true);
    expect(db.rpcs).toEqual([]);
    expect(inserts("lender_api_calls").map((l) => l.action)).toEqual(["getOffers"]);

    // The offers are kept: a second opening doesn't ask Credit Fair again.
    await run("preview");
    expect(callsTo(CF_ENDPOINTS.getOffers)).toHaveLength(1);
  });

  it("says when Credit Fair hasn't approved the EPC, and shows Credit Fair's words when the offers fail", async () => {
    db.epcApproved = false;
    h.cfCall.mockResolvedValue(refused("500001", "Merchant not active", 400));
    const r = await run("preview");
    expect(r.body).toMatchObject({ epcApproved: false, offers: [], offersError: "Merchant not active" });
    expect(r.body.problems).toContain(CF_EPC_NOT_APPROVED);
  });

  it("says when Credit Fair's lender row is already decided and the application wasn't made here", async () => {
    db.lender = { docs_sent_at: "2026-12-10T10:00:00Z", approved_at: "2026-12-20T10:00:00Z", rejected_at: null };
    expect((await run("preview")).body.problems).toContain("Credit Fair has already approved this application.");
    db.row = madeRow();
    expect((await run("preview")).body.problems).not.toContain("Credit Fair has already approved this application.");
  });

  it("gives no note for a file whose first bytes couldn't be read just now (the send checks again)", async () => {
    db.row = madeRow();
    db.docs = [{ id: DOC_ID, category: "borrower_pan", storage_path: `applications/${APP}/borrower_pan/pan`, file_name: "pan",
      mime_type: null, stored_size_bytes: 1000, created_at: "2026-12-02T10:00:00Z" }];
    h.readHead.mockRejectedValue(new Error("storage busy"));
    const r = await run("preview");
    expect(r.body.plan.find((p: { key: string }) => p.key === `doc:${DOC_ID}`).note ?? null).toBeNull();
  });

  it("asks for no offers once the application is made, and notes a document over the size", async () => {
    db.row = madeRow();
    db.docs = [{ id: DOC_ID, category: "borrower_pan", storage_path: `applications/${APP}/borrower_pan/pan.pdf`, file_name: "pan.pdf",
      mime_type: "application/pdf", stored_size_bytes: CF_DOC_MAX_BYTES + 1, created_at: "2026-12-02T10:00:00Z" }];
    const r = await run("preview");
    expect(h.cfCall).not.toHaveBeenCalled();
    expect(r.body).toMatchObject({ offers: [], offersError: null, offerId: "30867" });
    expect(r.body.plan[0]).toMatchObject({ key: "create", state: "done" });
    const pan = r.body.plan.find((p: { key: string }) => p.key === `doc:${DOC_ID}`);
    expect(pan.note).toMatch(/18 MB/);
    expect(h.objectSize).not.toHaveBeenCalledWith(`applications/${APP}/borrower_pan/pan.pdf`);
  });
});

describe("create", () => {
  it("claims once, sends, saves done with Credit Fair's number, and logs one line with no body", async () => {
    h.cfCall.mockResolvedValue(ok({ applicationNo: APP_NO, cif: 9617, coif: 0 }));
    const r = await run("create", { offerId: "30867" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, key: "create", step: { state: "done" }, row: { application_no: APP_NO, cif: 9617, coif: null, offer_id: "30867" } });
    expect(r.body.row).not.toHaveProperty("created_by");

    expect(rpcsOf("creditfair_open")[0].args).toEqual({ p_application_id: APP, p_env: "uat", p_unique_customer_id: "CC-L-0001" });
    expect(rpcsOf("creditfair_claim_step").map((c) => c.args)).toEqual([{ p_id: 7, p_step: "create", p_once: true, p_again: false }]);
    expect(h.cfCreateCustomerBody).toHaveBeenCalledWith(expect.objectContaining({ id: APP }), expect.objectContaining({ offerId: 30867, uniqueCustomerId: "CC-L-0001" }));
    expect(h.cfCall).toHaveBeenCalledTimes(1);
    expect(h.cfCall.mock.calls[0][1]).toBe(CF_ENDPOINTS.createCustomer);
    expect(h.cfCall.mock.calls[0][2]).toMatchObject({ body: { panNumber: PAN } });
    expect(rpcsOf("creditfair_save_step")[0].args.p_fields).toEqual({
      application_no: APP_NO, cif: 9617, coif: null, offer_id: "30867", unique_customer_id: "CC-L-0001",
    });

    const logs = inserts("lender_api_calls");
    expect(logs).toHaveLength(1);
    expect(Object.keys(logs[0]).sort()).toEqual(LOG_KEYS);
    expect(logs[0]).toMatchObject({ env: "uat", application_id: APP, direction: "out", action: "createCustomer", ok: true, return_code: "000000", http_status: 200 });
    const logged = JSON.stringify(logs);
    for (const secret of [PAN, MOBILE, "Test Applicant", "test-key-uat"]) expect(logged).not.toContain(secret);

    expect(inserts("loan_activity_log")).toEqual([expect.objectContaining({ application_id: APP, action: "status_change", detail: `Sent to Credit Fair · ${APP_NO}` })]);
    expect(rpcsOf("creditfair_apply_pending")[0].args).toEqual({ p_cf_app_id: 7 });
  });

  it("saves unknown when Credit Fair doesn't answer, and then refuses every Create", async () => {
    h.cfCall.mockRejectedValue(new CreditFairError("Credit Fair did not answer.", null, null, null));
    const r = await run("create", { offerId: "30867" });
    expect(r.body).toMatchObject({ ok: true, step: { state: "unknown", text: "Credit Fair did not answer." } });
    expect(inserts("lender_api_calls")[0]).toMatchObject({ ok: false, error: "Credit Fair did not answer.", http_status: null });

    const again = await run("create", { offerId: "30867" });
    expect(again).toEqual({ status: 409, body: { ok: false, error: CF_NO_ANSWER_LAST } });
    expect(h.cfCall).toHaveBeenCalledTimes(1);
    expect(inserts("loan_activity_log")).toEqual([]);
  });

  it("saves failed (may be sent again) when the sign-in was refused: nothing reached Credit Fair", async () => {
    h.cfCall.mockRejectedValueOnce(new CreditFairError("Credit Fair sign-in failed.", 401, null, null));
    expect((await run("create", { offerId: "30867" })).body.step).toMatchObject({ state: "failed", text: "Credit Fair sign-in failed." });
    h.cfCall.mockResolvedValueOnce(ok({ applicationNo: APP_NO, cif: 9617, coif: 0 }));
    expect((await run("create", { offerId: "30867" })).body.step).toMatchObject({ state: "done" });
    expect(h.cfCall).toHaveBeenCalledTimes(2);
  });

  it("saves Credit Fair's refusal as failed with their words", async () => {
    h.cfCall.mockResolvedValue(refused("401005", "It seems like it has been less than 3 months since you applied"));
    const r = await run("create", { offerId: "30867" });
    expect(r.body.step).toMatchObject({ state: "failed", code: "401005", http: 400 });
    expect(r.body.step.text).toMatch(/3 months/);
    expect(r.body.row.application_no).toBeNull();
  });

  it("answers the saved step without calling when the application is already made", async () => {
    db.row = madeRow();
    const r = await run("create", { offerId: "30867" });
    expect(r).toMatchObject({ status: 200, body: { ok: true, key: "create", step: { state: "done" }, row: { application_no: APP_NO } } });
    expect(h.cfCall).not.toHaveBeenCalled();
    expect(rpcsOf("creditfair_save_step")).toEqual([]);
  });

  it("marks Create done, without a call, when a Credit Fair update gave the number but the step reads failed", async () => {
    db.row = madeRow({ steps: { create: { state: "failed", at: h.NOW, text: "Credit Fair did not accept it." } } });
    const r = await run("create", { offerId: "30867" });
    expect(r).toMatchObject({ status: 200, body: { ok: true, key: "create", step: { state: "done" }, row: { application_no: APP_NO } } });
    expect(h.cfCall).not.toHaveBeenCalled();
    expect(rpcsOf("creditfair_save_step").map((c) => c.args)).toEqual([
      { p_id: 7, p_step: "create", p_result: { state: "done", code: null, text: null, http: null }, p_fields: {} },
    ]);
  });

  it("refuses without a call: no offer, details missing, EPC not approved, a body problem, a send running", async () => {
    expect((await run("create", {})).body.error).toBe("Pick an offer.");
    expect((await run("create", { offerId: "1_a" })).body.error).toBe("Pick an offer.");
    h.cfMissing.mockReturnValueOnce([{ key: "email", label: "Email", who: "applicant" }]);
    expect(await run("create", { offerId: "30867" })).toEqual({ status: 400, body: { ok: false, error: "Fill the Credit Fair details first." } });
    db.epcApproved = false;
    expect(await run("create", { offerId: "30867" })).toEqual({ status: 403, body: { ok: false, error: CF_EPC_NOT_APPROVED } });
    db.epcApproved = true;
    h.cfCreateCustomerBody.mockReturnValueOnce({ body: {}, problems: ["The permanent address can't be read."] });
    expect((await run("create", { offerId: "30867" })).body.error).toBe("The permanent address can't be read.");
    db.row = { ...madeRow({ application_no: null, cif: null }), steps: { create: { state: "sending", at: h.NOW } } };
    expect(await run("create", { offerId: "30867" })).toEqual({ status: 409, body: { ok: false, error: CF_BUSY } });
    db.row = null;
    db.rpcs = [];
    db.lender = { docs_sent_at: "2026-12-10T10:00:00Z", approved_at: null, rejected_at: "2026-12-20T10:00:00Z" };
    expect(await run("create", { offerId: "30867" })).toEqual({ status: 409, body: { ok: false, error: "Credit Fair has already rejected this application." } });
    expect(rpcsOf("creditfair_open")).toEqual([]);
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("never keeps the loan's own personal values when Credit Fair's words repeat them", async () => {
    db.loan = { ...baseLoan(), aadhaar_number: "123412341234", borrower_email: "test@example.com" };
    h.cfCall.mockResolvedValue(refused("400002", `PAN ${PAN} for Test Applicant (1234 1234 1234, ${MOBILE}, test@example.com) is already used`));
    const r = await run("create", { offerId: "30867" });
    const kept = JSON.stringify([inserts("lender_api_calls"), db.row!.steps, r.body]);
    for (const v of [PAN, "Test Applicant", "1234 1234 1234", MOBILE, "test@example.com"]) expect(kept).not.toContain(v);
    expect(r.body.step.text).toBe("PAN *** for *** (***, ***, ***) is already used");
  });
});

describe("the other send steps", () => {
  it("answers 409 for a step another send is running, without a call", async () => {
    db.row = madeRow({ steps: { create: { state: "done", at: h.NOW }, offer: { state: "sending", at: h.NOW } } });
    expect(await run("offer", { offerId: "30868" })).toEqual({ status: 409, body: { ok: false, error: CF_BUSY } });
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("a step already done isn't sent again (a Send window opened before another finished)", async () => {
    db.row = madeRow({ steps: { create: { state: "done", at: h.NOW }, consent: { state: "done", at: h.NOW } } });
    const r = await run("consent");
    expect(r.body).toMatchObject({ ok: true, key: "consent", step: { state: "done" } });
    expect(h.cfCall).not.toHaveBeenCalled();
    expect(rpcsOf("creditfair_claim_step").map((c) => c.args)).toEqual([{ p_id: 7, p_step: "consent", p_once: false, p_again: false }]);
  });

  it("needs Credit Fair's number first", async () => {
    for (const action of ["coapp", "bank", "document", "ebill", "consent", "refresh", "offer", "da", "references"]) {
      const r = await run(action, { ref: DOC_ID, offerId: "30867", references: [{ name: "Ravi Kumar", phone: "9123456780", relation: "Friend" }] });
      expect(r, action).toEqual({ status: 409, body: { ok: false, error: "Send the application first." } });
    }
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("bank: no CIF saves failed without a call", async () => {
    db.row = madeRow({ cif: null });
    const r = await run("bank");
    expect(r.body).toMatchObject({ ok: true, key: "bank", step: { state: "failed", text: "Credit Fair's customer number (CIF) is missing." } });
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("coapp: refused for a loan with no co-applicant", async () => {
    db.row = madeRow();
    expect(await run("coapp")).toEqual({ status: 400, body: { ok: false, error: "This loan has no co-applicant." } });
  });

  it("consent: refused without the customer's consent on file", async () => {
    db.row = madeRow();
    db.loan = { ...baseLoan(), consent_at: null };
    expect(await run("consent")).toEqual({ status: 400, body: { ok: false, error: "The customer's consent is not on file." } });
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("consent: sent and saved done", async () => {
    db.row = madeRow();
    const r = await run("consent");
    expect(r.body).toMatchObject({ ok: true, key: "consent", step: { state: "done" } });
    expect(h.cfCall.mock.calls[0][1]).toBe(CF_ENDPOINTS.saveConsent);
    expect(h.cfCall.mock.calls[0][2].body).toMatchObject({ applicationNo: APP_NO, cif: 9617 });
  });
});

describe("document", () => {
  const frontPath = `applications/${APP}/aadhaar_front/1_front.jpg`;
  const frontRef = () => cfDocRefForPath("aadhaar_front_path", frontPath);

  it("uploads one file as base64 with the longer timeout, and logs its name only", async () => {
    db.row = madeRow();
    const r = await run("document", { ref: frontRef() });
    expect(r.body).toMatchObject({ ok: true, key: `doc:${frontRef()}`, step: { state: "done" } });
    expect(h.objectSize).toHaveBeenCalledWith(frontPath);
    const [, ep, opts] = h.cfCall.mock.calls[0];
    expect(ep).toBe(CF_ENDPOINTS.uploadDocument);
    expect(opts.timeoutMs).toBe(CF_UPLOAD_TIMEOUT_MS);
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
    expect(opts.body).toMatchObject({ applicationNo: APP_NO, docName: "APPLICANT_AADHAAR_FRONT", docFormat: "jpg", docContent: buf.toString("base64"), docRefId: frontRef() });
    const logs = inserts("lender_api_calls");
    expect(logs).toEqual([expect.objectContaining({ action: "uploadDocument:APPLICANT_AADHAAR_FRONT" })]);
    expect(JSON.stringify(logs)).not.toContain(buf.toString("base64"));
  });

  it("saves a file over 18 MB as skipped, without reading it or calling Credit Fair", async () => {
    db.row = madeRow();
    db.docs = [{ id: DOC_ID, category: "borrower_pan", storage_path: `applications/${APP}/borrower_pan/pan.pdf`, file_name: "pan.pdf",
      mime_type: "application/pdf", stored_size_bytes: CF_DOC_MAX_BYTES + 1, created_at: "2026-12-02T10:00:00Z" }];
    const r = await run("document", { ref: DOC_ID });
    expect(r.body).toMatchObject({ ok: true, key: `doc:${DOC_ID}`, step: { state: "skipped" } });
    expect(r.body.step.text).toMatch(/18 MB/);
    expect(h.downloadBuffer).not.toHaveBeenCalled();
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("saves a file that isn't a PDF / JPG / PNG as skipped", async () => {
    db.row = madeRow();
    h.downloadBuffer.mockResolvedValue(Buffer.from("GIF89a....."));
    const r = await run("document", { ref: frontRef() });
    expect(r.body.step.state).toBe("skipped");
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("saves failed when the file is gone", async () => {
    db.row = madeRow();
    h.objectSize.mockResolvedValue(null);
    h.downloadBuffer.mockRejectedValue(new Error("No such object"));
    expect((await run("document", { ref: frontRef() })).body.step).toMatchObject({ state: "failed", text: CF_FILE_NOT_FOUND });
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("answers 404 for a document no longer on the file", async () => {
    db.row = madeRow();
    expect(await run("document", { ref: "c-aadhaar_front_path-00000000" })).toEqual({ status: 404, body: { ok: false, error: "This document is no longer on the file." } });
    expect(await run("document", {})).toMatchObject({ status: 404 });
    expect(rpcsOf("creditfair_claim_step")).toEqual([]);
  });

  it("saves a file outside the application's folder as skipped, never reading it, so the Send goes on", async () => {
    db.row = madeRow();
    const other = "applications/99999999-2222-4333-8444-555555555555/aadhaar_front/1_front.jpg";
    db.loan = { ...baseLoan(), aadhaar_front_path: other };
    const ref = cfDocRefForPath("aadhaar_front_path", other);
    const r = await run("document", { ref });
    expect(r).toMatchObject({ status: 200, body: { ok: true, key: `doc:${ref}`, step: { state: "skipped", text: CF_DOC_NOT_IN_LOAN } } });
    expect(h.objectSize).not.toHaveBeenCalled();
    expect(h.downloadBuffer).not.toHaveBeenCalled();
    expect(h.cfCall).not.toHaveBeenCalled();
  });
});

describe("refresh", () => {
  it("asks fetch-loan-status for the number, and saves the status and links", async () => {
    db.row = madeRow();
    h.cfCall.mockResolvedValue(normaliseCfReply(200, {
      returnCode: "000000", applicationNo: APP_NO, status: "approved", type: "Application-Webhook",
      data: { esign: "https://cf.test.invalid/esign/x", approved_amount: 50000 },
    }, 9));
    const r = await run("refresh");
    expect(r.status).toBe(200);
    const [, ep, opts] = h.cfCall.mock.calls[0];
    expect(ep).toBe(CF_ENDPOINTS.fetchLoanStatus);
    expect(opts.query).toEqual({ applicationNo: APP_NO });
    expect(rpcsOf("creditfair_save_refresh")[0].args).toMatchObject({ p_id: 7, p_status: "approved" });
    expect(r.body).toMatchObject({ ok: true, row: { last_status: "approved" }, status: { status: "approved", approvedAmount: 50000 } });
    expect(rpcsOf("creditfair_apply_pending")).toHaveLength(1);
    // Nothing applied: the row isn't read again.
    expect(db.ops.filter((o) => o.table === "creditfair_applications")).toHaveLength(1);
  });

  it("reads the row again only when the pending updates applied something", async () => {
    db.row = madeRow();
    db.applied = 2;
    h.cfCall.mockResolvedValue(normaliseCfReply(200, { returnCode: "000000", status: "in-process" }, 9));
    await run("refresh");
    expect(db.ops.filter((o) => o.table === "creditfair_applications")).toHaveLength(2);
  });

  it("answers 502 with Credit Fair's words when they refuse, and saves nothing", async () => {
    db.row = madeRow();
    h.cfCall.mockResolvedValue(refused("404001", "Application not found"));
    expect(await run("refresh")).toEqual({ status: 502, body: { ok: false, error: "Application not found" } });
    h.cfCall.mockRejectedValue(new CreditFairError("Credit Fair took too long to answer.", null, null, null));
    expect((await run("refresh")).body.error).toBe("Credit Fair took too long to answer.");
    expect(rpcsOf("creditfair_save_refresh")).toEqual([]);
  });
});

describe("offers and offer", () => {
  it("offers: 502 with the reason when Credit Fair fails", async () => {
    h.cfCall.mockRejectedValue(new CreditFairError("Credit Fair did not answer.", null, null, null));
    expect(await run("offers", { fresh: true })).toEqual({ status: 502, body: { ok: false, error: "Credit Fair did not answer." } });
  });

  it("offer: sends the change and keeps the new offer id", async () => {
    db.row = madeRow();
    const r = await run("offer", { offerId: "1_a" });
    expect(r.body).toMatchObject({ ok: true, key: "offer", step: { state: "done" }, row: { offer_id: "1_a" } });
    expect(h.cfCall.mock.calls[0][1]).toBe(CF_ENDPOINTS.updateTableOfOffers);
    expect(inserts("loan_activity_log")).toEqual([expect.objectContaining({ detail: "Credit Fair offer changed" })]);
    expect((await run("offer", { offerId: "1 a" })).body.error).toBe("Pick an offer.");
  });

  it("offer: a change goes as often as asked", async () => {
    db.row = madeRow();
    await run("offer", { offerId: "30868" });
    await run("offer", { offerId: "30869" });
    expect(callsTo(CF_ENDPOINTS.updateTableOfOffers)).toHaveLength(2);
    expect(rpcsOf("creditfair_claim_step").map((c) => c.args.p_again)).toEqual([true, true]);
  });
});

describe("DA confirmation", () => {
  const da = (amount: number, over: Record<string, unknown> = {}) =>
    run("da", { amount, approverName: "Test Approver", approverDesignation: "Manager", approvedDate: "2025-06-01", ...over });
  const approvedBase = () => ({ ...baseLoan(), approved_lender: "creditfair" });
  beforeEach(() => {
    db.loan = approvedBase();
    db.lender = { docs_sent_at: "2026-12-10T10:00:00Z", approved_at: "2026-12-20T10:00:00Z", rejected_at: null };
  });

  it("refuses when the team approved the loan with another lender, or Credit Fair's row isn't approved", async () => {
    db.row = madeRow();
    db.loan = { ...approvedBase(), approved_lender: "solfin" };
    expect(await da(100000)).toEqual({ status: 409, body: { ok: false, error: CF_NOT_APPROVED_LENDER } });
    db.loan = approvedBase();
    db.lender = { docs_sent_at: "2026-12-10T10:00:00Z", approved_at: "2026-12-20T10:00:00Z", rejected_at: "2026-12-21T10:00:00Z" };
    expect((await da(100000)).body.error).toBe(CF_NOT_APPROVED_LENDER);
    db.lender = null;
    expect((await da(100000)).body.error).toBe(CF_NOT_APPROVED_LENDER);
    expect(h.cfCall).not.toHaveBeenCalled();
    expect(rpcsOf("creditfair_claim_step")).toEqual([]);
  });

  it("the limit is the sanctioned amount, never above Credit Fair's approved amount", async () => {
    db.row = madeRow();
    const approved = (amount: number) => [{
      id: 1, env: "uat", received_at: h.NOW, last_received_at: h.NOW, times_received: 1, type: "Application-Webhook", status: "approved",
      application_no: APP_NO, unique_id_number: null, processed_at: null, apply_note: null, cf_app_id: 7,
      payload: { type: "Application-Webhook", applicationNo: APP_NO, status: "approved", data: { approved_amount: amount } },
    }];
    db.events = approved(900000);
    expect(await da(110001)).toEqual({ status: 400, body: { ok: false, error: "Enter up to ₹1,10,000." } });
    db.events = approved(80000);
    expect(await da(90001)).toEqual({ status: 400, body: { ok: false, error: "Enter up to ₹90,000." } });
    db.events = [];
    db.loan = { ...approvedBase(), sanctioned_amount: null };
    expect((await da(50000)).body.error).toBe("The sanctioned amount isn't saved yet.");
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("refuses over the sanctioned amount + 10,000 without a call, sends at the limit, and only once", async () => {
    db.row = madeRow();
    const over = await da(110001);
    expect(over.status).toBe(400);
    expect(h.cfCall).not.toHaveBeenCalled();

    const sent = await da(110000);
    expect(sent.body).toMatchObject({ ok: true, key: "da", step: { state: "done" } });
    expect(h.cfCall.mock.calls[0][1]).toBe(CF_ENDPOINTS.sendDaConfirmation);
    expect(h.cfCall.mock.calls[0][2].body).toMatchObject({ applicationNo: APP_NO, sanctionLoanAmount: 110000, approvedDate: "2025-06-01" });
    expect(rpcsOf("creditfair_claim_step").map((c) => c.args)).toEqual([{ p_id: 7, p_step: "da", p_once: true, p_again: false }]);
    expect(inserts("loan_activity_log")[0].detail).toMatch(/^DA confirmation sent to Credit Fair · /);

    const twice = await da(110000);
    expect(twice.status).toBe(409);
    expect(twice.body.error).toMatch(/^The DA confirmation was sent on \d{2}\/\d{2}\/\d{4}\.$/);
    expect(h.cfCall).toHaveBeenCalledTimes(1);
  });

  it("refuses before the admin has checked the approval details", async () => {
    db.row = madeRow();
    db.loan = { ...approvedBase(), approval_review_status: "pending" };
    expect(await da(100000)).toEqual({ status: 409, body: { ok: false, error: "The approval details need the admin's check first." } });
    db.loan = { ...approvedBase(), approval_details_filled: false };
    expect((await da(100000)).status).toBe(409);
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("checks the approver and the date", async () => {
    db.row = madeRow();
    expect((await da(100000, { approverName: "AB" })).body.error).toBe("Enter the approver's name.");
    expect((await da(100000, { approverDesignation: "" })).body.error).toBe("Enter the approver's designation.");
    expect((await da(100000, { approvedDate: "01/06/2025" })).body.error).toBe("Pick the approval date.");
    expect((await da(100000, { approvedDate: "2025-02-30" })).body.error).toBe("Pick the approval date.");
    expect((await da(100000, { approvedDate: "2999-01-01" })).body.error).toBe("The approval date can't be after today.");
    expect(h.cfCall).not.toHaveBeenCalled();
  });

  it("no answer leaves it unknown, and it is never sent again on its own", async () => {
    db.row = madeRow();
    h.cfCall.mockRejectedValue(new CreditFairError("Credit Fair did not answer.", null, null, null));
    expect((await da(100000)).body.step).toMatchObject({ state: "unknown" });
    expect(await da(100000)).toEqual({ status: 409, body: { ok: false, error: CF_NO_ANSWER_LAST } });
    expect(h.cfCall).toHaveBeenCalledTimes(1);
  });
});

describe("references", () => {
  const REFS = [
    { name: "Ravi Kumar", phone: "9123456780", relation: "Friend" },
    { name: "Sita Devi", phone: "+91 91234 56781", relation: "Neighbour" },
  ];
  const VALUES = ["Ravi Kumar", "9123456780", "Sita Devi", "9123456781"];

  it("sends them to Credit Fair only: never in the log, the step or the activity line, even when Credit Fair repeats them", async () => {
    db.row = madeRow();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    h.cfCall.mockResolvedValue(normaliseCfReply(200, { returnStatus: { returnCode: "000000", returnText: "Reference Ravi Kumar 9123456780 added" } }, 8));
    const r = await run("references", { references: REFS });
    expect(r.body).toMatchObject({ ok: true, key: "refs", step: { state: "done", n: 2 } });

    const sent = h.cfCall.mock.calls[0][2].body;
    expect(JSON.stringify(sent)).toContain("9123456781");
    const kept = JSON.stringify([inserts("lender_api_calls"), inserts("loan_activity_log"), db.row!.steps, r.body, warn.mock.calls, error.mock.calls]);
    for (const v of VALUES) expect(kept).not.toContain(v);
    expect(inserts("loan_activity_log")).toEqual([expect.objectContaining({ detail: "References sent to Credit Fair" })]);
    warn.mockRestore();
    error.mockRestore();
  });

  it("refuses references that don't pass the checks, without a call", async () => {
    db.row = madeRow();
    expect((await run("references", { references: [{ name: "Ravi Kumar", phone: "12345", relation: "Friend" }] })).status).toBe(400);
    expect((await run("references", { references: [] })).status).toBe(400);
    expect(h.cfCall).not.toHaveBeenCalled();
  });
});

describe("clear", () => {
  it("is for the main admin only, and clears a Create that got no clear answer", async () => {
    db.row = { ...madeRow({ application_no: null, cif: null }), steps: { create: { state: "unknown", at: h.NOW } } };
    expect((await run("clear", { step: "create" })).status).toBe(403);
    h.who.mainAdmin = true;
    expect(await run("clear", { step: "bank" })).toEqual({ status: 400, body: { ok: false, error: "This step can't be cleared." } });
    const r = await run("clear", { step: "create" });
    expect(r.status).toBe(200);
    expect(r.body.row.steps).toEqual({});
    expect(inserts("loan_activity_log")).toEqual([expect.objectContaining({ detail: "Credit Fair step cleared" })]);
    expect(await run("clear", { step: "create" })).toEqual({ status: 409, body: { ok: false, error: "This step can't be cleared." } });
  });

  it("never clears a send still running (inside its 7 minutes)", async () => {
    h.who.mainAdmin = true;
    db.row = { ...madeRow({ application_no: null, cif: null }), steps: { create: { state: "sending", at: new Date().toISOString() } } };
    expect((await run("clear", { step: "create" })).status).toBe(409);
    db.row.steps.create.at = new Date(Date.now() - 8 * 60_000).toISOString();
    expect((await run("clear", { step: "create" })).status).toBe(200);
  });
});
