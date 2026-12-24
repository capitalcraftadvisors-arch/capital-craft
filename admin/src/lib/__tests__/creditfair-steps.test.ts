import { describe, expect, it } from "vitest";
import type { CfDocItem } from "../creditfair-docs";
import {
  CF_ACTION_OF, CF_APP_COLS, CF_FUZZY_FAIL_RE, CF_SENDING_STALE_MS, CF_STEP_LABEL, cfCreateOutcome, cfPlan, cfPlanBlock, cfPlanDone,
  cfStepResult, cfToRun, type CfResultLike, type CfStepRecord,
} from "../creditfair-steps";

const doc = (ref: string, label: string): CfDocItem => ({
  ref, label, docName: "OTH", docCategory: "Oth", applicantType: 1, issuedAuth: "SELF", docNo: "",
  source: { kind: "col", column: "rooftop_photo_path", path: `applications/x/${ref}.jpg` },
});
const docs = [doc("r1", "PAN card"), doc("r2", "Rooftop photo")];
const loan = { bill_on_applicant_name: false, system_type: "on_grid", ca_number: "210012345678" };
const at = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString();
const rec = (state: CfStepRecord["state"], over: Partial<CfStepRecord> = {}): CfStepRecord => ({ state, at: at(), ...over });

describe("cfPlan", () => {
  it("runs create, co-applicant, bank, each document, e-bill, consent", () => {
    const plan = cfPlan(loan, docs, {});
    expect(plan.map((p) => p.key)).toEqual(["create", "coapp", "bank", "doc:r1", "doc:r2", "ebill", "consent"]);
    expect(plan.map((p) => p.label)).toEqual(["Application", "Co-applicant", "Bank details", "PAN card", "Rooftop photo", "Electricity bill", "Consent"]);
    expect(plan.every((p) => p.state === "todo" && p.text === null && p.note === null)).toBe(true);
    expect(plan[3]).toMatchObject({ kind: "doc", ref: "r1" });
    expect(CF_STEP_LABEL.create).toBe("Application");
  });

  it("leaves out the co-applicant without one and the e-bill off-grid or without a K number", () => {
    expect(cfPlan({ ...loan, bill_on_applicant_name: true }, [], null).map((p) => p.key)).toEqual(["create", "bank", "ebill", "consent"]);
    expect(cfPlan({ ...loan, system_type: "off_grid" }, [], null).map((p) => p.key)).toEqual(["create", "coapp", "bank", "consent"]);
    expect(cfPlan({ ...loan, ca_number: null }, [], null).map((p) => p.key)).not.toContain("ebill");
  });

  it("reads the saved steps and notes; a new document is still to send", () => {
    const plan = cfPlan(loan, [...docs, doc("r3", "New photo")], {
      create: rec("done"), coapp: rec("failed", { text: "Add Co-Applicant using the name mentioned on the e-bill" }),
      "doc:r1": rec("done"), "doc:r2": rec("skipped", { text: "Over 10 MB" }),
    }, { "doc:r2": "Over 10 MB", r3: "File type not accepted" });
    const by = (k: string) => plan.find((p) => p.key === k);
    expect(by("coapp")).toMatchObject({ state: "failed", text: "Add Co-Applicant using the name mentioned on the e-bill" });
    expect(by("doc:r2")).toMatchObject({ state: "skipped", note: "Over 10 MB" });
    expect(by("doc:r3")).toMatchObject({ state: "todo", note: "File type not accepted" });
  });

  it("treats a claim left over from a call that never came back as unknown (create) or failed (others)", () => {
    const old = at(CF_SENDING_STALE_MS + 1000);
    const plan = cfPlan(loan, [], { create: rec("sending", { at: old }), bank: rec("sending", { at: old }), consent: rec("sending") });
    expect(plan.find((p) => p.key === "create")?.state).toBe("unknown");
    expect(plan.find((p) => p.key === "bank")?.state).toBe("failed");
    expect(plan.find((p) => p.key === "consent")?.state).toBe("sending");
  });
});

describe("cfToRun / cfPlanBlock / cfPlanDone", () => {
  it("runs what is still to send or failed, in order", () => {
    const plan = cfPlan(loan, docs, { create: rec("done"), coapp: rec("failed"), bank: rec("done"), "doc:r1": rec("skipped") });
    expect(cfPlanBlock(plan)).toBeNull();
    expect(cfToRun(plan).map((p) => p.key)).toEqual(["coapp", "doc:r2", "ebill", "consent"]);
    expect(cfPlanDone(plan)).toBe(false);
  });

  it("runs nothing while a Create has no clear answer or a step is being sent", () => {
    const unknown = cfPlan(loan, docs, { create: rec("unknown") });
    expect(cfPlanBlock(unknown)).toBe("unknown");
    expect(cfToRun(unknown)).toEqual([]);
    const sending = cfPlan(loan, docs, { create: rec("done"), bank: rec("sending") });
    expect(cfPlanBlock(sending)).toBe("sending");
    expect(cfToRun(sending)).toEqual([]);
  });

  it("is done when every step is done or skipped", () => {
    const steps = Object.fromEntries(cfPlan(loan, docs, {}).map((p) => [p.key, rec(p.kind === "doc" ? "skipped" : "done")]));
    const plan = cfPlan(loan, docs, steps);
    expect(cfPlanDone(plan)).toBe(true);
    expect(cfToRun(plan)).toEqual([]);
  });

  it("names a route for every kind", () => {
    expect(CF_ACTION_OF).toEqual({ create: "create", coapp: "coapp", bank: "bank", doc: "document", ebill: "ebill", consent: "consent" });
    expect(CF_APP_COLS.split(", ")).toContain("steps");
  });
});

const res = (over: Partial<CfResultLike>): CfResultLike => ({ ok: true, httpStatus: 200, returnCode: "000000", returnText: "Success", data: null, ...over });

describe("cfCreateOutcome", () => {
  it("keeps the application number, CIF and COIF", () => {
    expect(cfCreateOutcome(res({ data: { applicationNo: "NB0000001", cif: 1001, coif: 0 } }))).toEqual({
      kind: "created", applicationNo: "NB0000001", cif: 1001, coif: null, code: "000000", text: "Success",
    });
    expect(cfCreateOutcome(res({ data: { data: { applicationNo: 1234567, cif: "1001", coif: "2002" } } }))).toMatchObject({
      kind: "created", applicationNo: "1234567", cif: 1001, coif: 2002,
    });
  });

  it("is refused for an error code under HTTP 500, dedupe for the 3-month rule", () => {
    expect(cfCreateOutcome(res({ ok: false, httpStatus: 400, returnCode: "400001", returnText: "Please provide document content or electricity bill details" })))
      .toEqual({ kind: "refused", code: "400001", text: "Please provide document content or electricity bill details", http: 400, dedupe: false });
    expect(cfCreateOutcome(res({ ok: false, httpStatus: 400, returnCode: "401005", returnText: "Duplicate" }))).toMatchObject({ kind: "refused", dedupe: true });
    expect(cfCreateOutcome(res({ ok: false, httpStatus: 200, returnCode: "400999", returnText: "Customer applied in last 3 months" }))).toMatchObject({ kind: "refused", dedupe: true });
    expect(cfCreateOutcome(res({ ok: false, httpStatus: 422, returnCode: null, returnText: null }))).toMatchObject({ kind: "refused", text: "Credit Fair did not accept it." });
  });

  it("is unknown with no answer, HTTP 500+ or a success with no number", () => {
    expect(cfCreateOutcome(res({ ok: false, httpStatus: 502, returnCode: null, returnText: null }))).toEqual({ kind: "unknown", text: "Credit Fair did not answer.", http: 502 });
    expect(cfCreateOutcome(res({ data: { applicationNo: "" } }))).toMatchObject({ kind: "unknown", http: 200 });
    expect(cfCreateOutcome(null, "Credit Fair did not answer.")).toEqual({ kind: "unknown", text: "Credit Fair did not answer.", http: null });
    expect(cfCreateOutcome(null)).toMatchObject({ kind: "unknown", http: null });
  });
});

describe("cfStepResult", () => {
  it("is done on success, failed with their text otherwise", () => {
    expect(cfStepResult(res({}))).toEqual({ state: "done", code: "000000", text: "Success", http: 200 });
    expect(cfStepResult(res({ ok: false, httpStatus: 400, returnCode: "400002", returnText: "Invalid IFSC" })))
      .toEqual({ state: "failed", code: "400002", text: "Invalid IFSC", http: 400 });
    expect(cfStepResult(res({ ok: false, httpStatus: 400, returnCode: null, returnText: null })).text).toBe("Credit Fair did not accept it.");
    expect(cfStepResult(res({ ok: false, httpStatus: 400, returnText: "x".repeat(400) })).text).toHaveLength(300);
  });

  it("counts consent that already exists as done (normaliseCfReply marks it ok)", () => {
    expect(cfStepResult(res({ ok: true, returnCode: "000000", returnText: "Consent already exists" })).state).toBe("done");
  });

  it("fails a co-applicant success that asks for the name on the e-bill", () => {
    const fuzzy = res({ returnText: "Add Co-Applicant using the name mentioned on the e-bill" });
    expect(CF_FUZZY_FAIL_RE.test("name mentioned on the ebill")).toBe(true);
    expect(cfStepResult(fuzzy, null, { coapp: true })).toMatchObject({ state: "failed", code: "000000" });
    expect(cfStepResult(fuzzy).state).toBe("done");
  });

  it("is unknown for a once-only call with no answer or HTTP 500+", () => {
    expect(cfStepResult(null, "Credit Fair did not answer.", { once: true })).toEqual({ state: "unknown", code: null, text: "Credit Fair did not answer.", http: null });
    expect(cfStepResult(null, "Credit Fair did not answer.")).toMatchObject({ state: "failed" });
    expect(cfStepResult(res({ ok: false, httpStatus: 503, returnCode: null, returnText: null }), null, { once: true })).toMatchObject({ state: "unknown", http: 503 });
    expect(cfStepResult(res({ ok: false, httpStatus: 400, returnCode: "400003", returnText: "Over the limit" }), null, { once: true })).toMatchObject({ state: "failed" });
  });
});
