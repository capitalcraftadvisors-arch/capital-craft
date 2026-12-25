// Loan View · Credit Fair UI rules (creditfair-ui.ts): the Send run, the steps list,
// the offers table, which box buttons show, and the dialogs' checks. The run gets
// its route call as `post` (a mock here); no test makes a network call.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CfAppRow, CfPlanItem, CfStepReply } from "@/lib/creditfair-steps";
import type { CfEvent, CfOffer, CfSummary } from "@/lib/creditfair-events";
import {
  cfApprovedYet, cfBoxActions, cfChip, cfClosedAt, cfMarkSending, cfNewerRow, cfOfferCells,
  cfPatchPlan, cfRefsFrom, cfRestoreStep, cfRunSend, cfStepBody, cfStepText, type CfPost, type CfReply,
} from "./creditfair-ui";
import { cfApprovalChecked, cfDaFormError } from "@/lib/creditfair-requests";

const AT = "2026-12-24T10:00:00.000Z";

function row(over: Partial<CfAppRow> = {}): CfAppRow {
  return {
    id: 7, application_id: "11111111-1111-4111-8111-111111111111", env: "uat", application_no: "NB0000001", cif: 1234, coif: null,
    offer_id: "9", unique_customer_id: "CC-L-0001", last_type: null, last_status: null, last_status_at: null, steps: {}, links: {},
    utr: null, rfd_at: null, nach_status: null, vkyc_status: null, agreement_status: null, merchant_comment: null,
    merchant_comment_at: null, docs_verified: {}, last_refreshed_at: null, created_at: AT, updated_at: AT,
    ...over,
  };
}

function item(key: string, kind: CfPlanItem["kind"], over: Partial<CfPlanItem> = {}): CfPlanItem {
  return { key, kind, label: key, state: "todo", text: null, note: null, ...(kind === "doc" ? { ref: key.slice(4) } : {}), ...over };
}

const PLAN: CfPlanItem[] = [
  item("create", "create"), item("coapp", "coapp"), item("bank", "bank"),
  item("doc:c-ebill_path-1a2b3c4d", "doc", { note: "Over 10 MB" }), item("ebill", "ebill"), item("consent", "consent"),
];

/** A route reply for one step: Credit Fair's answer `state`, the row after it. */
function stepReply(key: string, state: "done" | "failed" | "unknown" | "skipped", rowOver: Partial<CfAppRow> = {}, text?: string): CfReply {
  const step = { state, at: AT, ...(text ? { text } : {}) };
  const reply: CfStepReply = { ok: true, key, step, row: row({ ...rowOver, steps: { [key]: step } }) };
  return { ok: true, data: reply };
}

function hooks() {
  return { onSending: vi.fn(), onReply: vi.fn(), onError: vi.fn(), onCreated: vi.fn() };
}

// Nothing here may reach the network.
const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = vi.fn(() => { throw new Error("no network in tests"); }) as unknown as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

describe("cfStepBody", () => {
  it("sends the offer for Create, the document's ref for a document, nothing else otherwise", () => {
    expect(cfStepBody(item("create", "create"), "9")).toEqual({ offerId: "9" });
    expect(cfStepBody(item("doc:5f1c", "doc"), "9")).toEqual({ ref: "5f1c" });
    expect(cfStepBody(item("bank", "bank"), "9")).toEqual({});
    expect(cfStepBody(item("consent", "consent"), null)).toEqual({});
  });
});

describe("cfRunSend", () => {
  it("calls each step's route in order, once each, and tells the application number once", async () => {
    const post = vi.fn<CfPost>(async (action) => (action === "create" ? stepReply("create", "done") : stepReply(action, "done")));
    const h = hooks();
    const end = await cfRunSend(PLAN, "9", post, h);
    expect(end).toBe("done");
    expect(post.mock.calls.map((c) => c[0])).toEqual(["create", "coapp", "bank", "document", "ebill", "consent"]);
    expect(post.mock.calls[0][1]).toEqual({ offerId: "9" });
    expect(post.mock.calls[3][1]).toEqual({ ref: "c-ebill_path-1a2b3c4d" });
    expect(h.onSending).toHaveBeenCalledTimes(6);
    expect(h.onReply).toHaveBeenCalledTimes(6);
    expect(h.onCreated).toHaveBeenCalledTimes(1);
    expect(h.onCreated).toHaveBeenCalledWith("NB0000001");
    expect(h.onError).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("stops after a Create Credit Fair refused (nothing else can go without its number)", async () => {
    const post = vi.fn<CfPost>(async () => stepReply("create", "failed", { application_no: null }, "Please provide document content or electricity bill details"));
    const h = hooks();
    expect(await cfRunSend(PLAN, "9", post, h)).toBe("create");
    expect(post).toHaveBeenCalledTimes(1);
    expect(h.onReply).toHaveBeenCalledTimes(1);
    expect(h.onCreated).not.toHaveBeenCalled();
  });

  it("stops after a Create with no clear answer, and never sends it again", async () => {
    const post = vi.fn<CfPost>(async () => stepReply("create", "unknown", { application_no: null }));
    const h = hooks();
    expect(await cfRunSend(PLAN, "9", post, h)).toBe("create");
    expect(post).toHaveBeenCalledTimes(1);
    expect(h.onCreated).not.toHaveBeenCalled();
  });

  it("a done Create without a number still stops", async () => {
    const post = vi.fn<CfPost>(async () => stepReply("create", "done", { application_no: null }));
    expect(await cfRunSend(PLAN, "9", post, hooks())).toBe("create");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("goes on past a failed or skipped step after Create", async () => {
    const post = vi.fn<CfPost>(async (action) =>
      action === "bank" ? stepReply("bank", "failed", {}, "Invalid IFSC")
      : action === "document" ? stepReply("doc:c-ebill_path-1a2b3c4d", "skipped", {}, "Over 10 MB")
      : stepReply(action, "done"));
    const h = hooks();
    expect(await cfRunSend(PLAN, "9", post, h)).toBe("done");
    expect(post).toHaveBeenCalledTimes(6);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("stops on a route refusal and says it", async () => {
    const post = vi.fn<CfPost>(async (action) =>
      action === "bank" ? { ok: false, error: "Another send is running. Try again in a few minutes." } : stepReply(action, "done"));
    const h = hooks();
    expect(await cfRunSend(PLAN, "9", post, h)).toBe("error");
    expect(post.mock.calls.map((c) => c[0])).toEqual(["create", "coapp", "bank"]);
    expect(h.onError).toHaveBeenCalledWith(expect.objectContaining({ key: "bank" }), "Another send is running. Try again in a few minutes.");
  });

  it("with Create already done, runs only what is left", async () => {
    const post = vi.fn<CfPost>(async (action) => stepReply(action, "done"));
    const h = hooks();
    await cfRunSend([item("bank", "bank", { state: "failed" }), item("consent", "consent")], null, post, h);
    expect(post.mock.calls.map((c) => c[0])).toEqual(["bank", "consent"]);
    expect(h.onCreated).not.toHaveBeenCalled();
  });
});

describe("the steps list", () => {
  it("cfChip names every state", () => {
    expect(cfChip("done")).toEqual({ label: "Done", tone: "done" });
    expect(cfChip("failed")).toEqual({ label: "Failed", tone: "failed" });
    expect(cfChip("skipped")).toEqual({ label: "Skipped", tone: "muted" });
    expect(cfChip("sending")).toEqual({ label: "Sending", tone: "busy" });
    expect(cfChip("todo")).toEqual({ label: "Not sent", tone: "muted" });
    expect(cfChip("unknown")).toEqual({ label: "No answer", tone: "failed" });
  });

  it("cfPatchPlan takes each step's state and words from the row, keeping the notes", () => {
    const out = cfPatchPlan(PLAN, {
      create: { state: "done", at: AT },
      "doc:c-ebill_path-1a2b3c4d": { state: "skipped", at: AT, text: "Over 10 MB" },
    });
    expect(out[0]).toMatchObject({ key: "create", state: "done", text: null });
    expect(out[3]).toMatchObject({ state: "skipped", text: "Over 10 MB", note: "Over 10 MB" });
    expect(out[1]).toBe(PLAN[1]);
    expect(cfPatchPlan(PLAN, null)).toEqual(PLAN);
  });

  it("a send in flight stays as the plan has it (the preview reads an old one)", () => {
    const lost = [item("create", "create", { state: "unknown" }), item("bank", "bank", { state: "failed" })];
    const out = cfPatchPlan(lost, { create: { state: "sending", at: "2026-12-24T09:00:00.000Z" }, bank: { state: "sending", at: AT } });
    expect(out[0]).toBe(lost[0]);
    expect(out[1]).toBe(lost[1]);
  });

  it("a step cleared by the main admin shows as not sent again", () => {
    const lost = [item("create", "create", { state: "unknown", text: "Credit Fair did not answer." }), PLAN[1]];
    expect(cfPatchPlan(lost, {})[0]).toMatchObject({ key: "create", state: "todo", text: null });
  });

  it("cfMarkSending marks one step; cfRestoreStep puts it back", () => {
    const failed = item("bank", "bank", { state: "failed", text: "Invalid IFSC" });
    const plan = [PLAN[0], failed];
    const sending = cfMarkSending(plan, "bank");
    expect(sending[1]).toMatchObject({ state: "sending", text: null });
    expect(sending[0]).toBe(PLAN[0]);
    expect(cfRestoreStep(sending, failed)[1]).toBe(failed);
  });
});

describe("cfOfferCells", () => {
  const offer = (over: Partial<CfOffer>): CfOffer => ({
    id: "9", tenureMonths: 10, interestRate: 12, emi: 12500, totalPayable: null, eligibleAmount: null,
    fee: { type: "fixed_amount", value: 999 }, advance: { type: "emi", value: 2 }, processingFee: null, frequency: "Monthly", ...over,
  });
  it("shows months, rate, rupees and an EMI advance as a count", () => {
    expect(cfOfferCells(offer({}))).toEqual({ tenure: "10 months", interest: "12% flat", emi: "₹12,500", fee: "₹999", advance: "2 EMI" });
    expect(cfOfferCells(offer({ advance: { type: "fixed_amount", value: 25000 }, interestRate: 9.99 }))).toMatchObject({ advance: "₹25,000", interest: "9.99% flat" });
  });
  it("dashes what Credit Fair didn't give", () => {
    expect(cfOfferCells(offer({ tenureMonths: null, interestRate: null, emi: null, fee: null, advance: null })))
      .toEqual({ tenure: "—", interest: "—", emi: "—", fee: "—", advance: "—" });
  });
});

describe("Credit Fair's status", () => {
  it("cfApprovedYet: Credit Fair's hard approval up to closed (cf approved is a soft one)", () => {
    for (const s of ["approved", "nach registered", "disbursment checklist done", "ready for disbursement", "disbursed", "closed", "Approved"]) expect(cfApprovedYet(s)).toBe(true);
    for (const s of [null, "", "form completed", "in process", "waiting for documents", "waiting for decision", "pre approved", "cf approved", "rejected", "aborted", "something new"]) {
      expect(cfApprovedYet(s)).toBe(false);
    }
  });
  it("cfClosedAt: disbursed, rejected, aborted", () => {
    for (const s of ["disbursed", "rejected", "aborted"]) expect(cfClosedAt(s)).toBe(true);
    for (const s of [null, "approved", "in process", "ready for disbursement"]) expect(cfClosedAt(s)).toBe(false);
  });
  it("cfNewerRow keeps the newer copy", () => {
    const a = row({ updated_at: "2026-12-24T10:00:00.000Z" });
    const b = row({ updated_at: "2026-12-24T10:05:00.000Z", application_no: "NB0000002" });
    expect(cfNewerRow(a, b)).toBe(b);
    expect(cfNewerRow(b, a)).toBe(b);
    expect(cfNewerRow(null, a)).toBe(a);
    expect(cfNewerRow(a, undefined)).toBe(a);
    expect(cfNewerRow(null, null)).toBeNull();
  });
});

describe("cfBoxActions", () => {
  const summary = (status: string | null): CfSummary => ({
    applicationNo: "NB0000001", status, statusAt: AT, links: {}, utr: null, approvedAmount: null, disbursedAmount: null,
    tenureMonths: null, limitAmount: null, rfdAt: null, nach: null, vkyc: null, agreement: null, comment: null,
  });
  const daEvent = { id: 3, at: AT, firstAt: AT, type: "da-confirmation-webhook", status: "pending", kind: "da", data: {}, applied: false } as CfEvent;
  const base = {
    events: [] as CfEvent[], hasCoapp: true, mainAdmin: false, planDone: true, approvalFilled: true, approvalOpen: true, lenderApproved: true,
  };

  it("before Credit Fair approves: refresh, change offer, co-applicant, references; no DA", () => {
    expect(cfBoxActions({ ...base, row: row(), summary: summary("in process") }))
      .toEqual({ refresh: true, continueSend: false, da: false, clearDa: false, offer: true, coapp: true, refs: true });
  });
  it("after approval: DA once the approval details are saved and open; no offer / co-applicant", () => {
    // A soft approval keeps the offer and co-applicant buttons, and never offers the DA.
    expect(cfBoxActions({ ...base, row: row(), summary: summary("cf approved") })).toMatchObject({ da: false, offer: true, coapp: true });
    const a = cfBoxActions({ ...base, row: row(), summary: summary("approved") });
    expect(a).toMatchObject({ da: true, offer: false, coapp: false, refs: true });
    expect(cfBoxActions({ ...base, approvalFilled: false, row: row(), summary: summary("approved") }).da).toBe(false);
    expect(cfBoxActions({ ...base, approvalOpen: false, row: row(), summary: summary("approved") }).da).toBe(false);
  });
  it("no DA when the team approved the loan with another lender", () => {
    expect(cfBoxActions({ ...base, lenderApproved: false, row: row(), summary: summary("approved") }).da).toBe(false);
    expect(cfBoxActions({ ...base, lenderApproved: false, events: [daEvent], row: row(), summary: summary("in process") }).da).toBe(false);
  });
  it("a DA event shows DA before the status moves", () => {
    expect(cfBoxActions({ ...base, events: [daEvent], row: row(), summary: summary("in process") }).da).toBe(true);
  });
  it("DA hides once sent or with no clear answer; the main admin may clear the unknown one", () => {
    const sent = row({ steps: { da: { state: "done", at: AT } } });
    expect(cfBoxActions({ ...base, row: sent, summary: summary("approved") }).da).toBe(false);
    const lost = row({ steps: { da: { state: "unknown", at: AT } } });
    expect(cfBoxActions({ ...base, row: lost, summary: summary("approved") })).toMatchObject({ da: false, clearDa: false });
    expect(cfBoxActions({ ...base, mainAdmin: true, row: lost, summary: summary("approved") }).clearDa).toBe(true);
    const failed = row({ steps: { da: { state: "failed", at: AT, text: "Amount too high" } } });
    expect(cfBoxActions({ ...base, row: failed, summary: summary("approved") }).da).toBe(true);
  });
  it("no number yet: nothing but continue sending", () => {
    expect(cfBoxActions({ ...base, planDone: false, row: row({ application_no: null }), summary: summary(null) }))
      .toEqual({ refresh: false, continueSend: true, da: false, clearDa: false, offer: false, coapp: false, refs: false });
  });
  it("no co-applicant on file: no co-applicant button", () => {
    expect(cfBoxActions({ ...base, hasCoapp: false, row: row(), summary: summary("in process") }).coapp).toBe(false);
  });
  it("rejected, aborted or disbursed: no references, offer or co-applicant", () => {
    for (const s of ["rejected", "aborted", "disbursed"]) {
      expect(cfBoxActions({ ...base, row: row(), summary: summary(s) })).toMatchObject({ refs: false, offer: false, coapp: false });
    }
  });
});

describe("dialog checks", () => {
  it("cfDaFormError: name 3+, designation 2+, a date not after today", () => {
    const ok = { name: "Manish Kumar", designation: "RM", date: "2026-12-20" };
    expect(cfDaFormError(ok, "2026-12-24")).toBeNull();
    expect(cfDaFormError({ ...ok, name: " Ab " }, "2026-12-24")).toBe("Enter the approver's name.");
    expect(cfDaFormError({ ...ok, designation: "M" }, "2026-12-24")).toBe("Enter the approver's designation.");
    expect(cfDaFormError({ ...ok, date: "" }, "2026-12-24")).toBe("Pick the approval date.");
    expect(cfDaFormError({ ...ok, date: "2026-12-25" }, "2026-12-24")).toBe("The approval date can't be after today.");
    expect(cfDaFormError({ ...ok, date: "2026-12-24" }, "2026-12-24")).toBeNull();
  });
  it("cfApprovalChecked: saved approval details, checked or needing no check", () => {
    expect(cfApprovalChecked({ approval_details_filled: true, approval_review_status: null })).toBe(true);
    expect(cfApprovalChecked({ approval_details_filled: true, approval_review_status: "approved" })).toBe(true);
    expect(cfApprovalChecked({ approval_details_filled: true, approval_review_status: "pending" })).toBe(false);
    expect(cfApprovalChecked({ approval_details_filled: true, approval_review_status: "sent_back" })).toBe(false);
    expect(cfApprovalChecked({ approval_details_filled: false })).toBe(false);
  });
  it("cfRefsFrom trims, keeps only digits in the mobile, drops a blank second row", () => {
    const blank = { name: "", phone: "", relation: "" };
    expect(cfRefsFrom([{ name: " Ravi Kumar ", phone: "98765 43210", relation: " Friend " }, blank]))
      .toEqual([{ name: "Ravi Kumar", phone: "9876543210", relation: "Friend" }]);
    expect(cfRefsFrom([blank, { name: "Sita", phone: "", relation: "" }])).toHaveLength(2);
    expect(cfRefsFrom([blank, blank])).toEqual([blank]);
  });
  it("cfStepText: Credit Fair's words, else the state", () => {
    expect(cfStepText({ state: "failed", at: AT, text: "Invalid IFSC" })).toBe("Invalid IFSC");
    expect(cfStepText({ state: "failed", at: AT })).toBe("Credit Fair did not accept it.");
    expect(cfStepText({ state: "unknown", at: AT })).toBe("Credit Fair did not answer.");
    expect(cfStepText(undefined)).toBe("Credit Fair did not accept it.");
  });
});
