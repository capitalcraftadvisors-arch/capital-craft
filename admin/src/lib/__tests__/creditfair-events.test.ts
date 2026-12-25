import { describe, expect, it } from "vitest";
import { localIsoDate } from "../dates";
import type { LoanLenderRow } from "../loan-lenders";
import type { CfAppRow } from "../creditfair-steps";
import {
  CF_EVENT_COLS, cfAdvance, cfApprovalPrefill, cfCleanLinks, cfDefaultOffer, cfDocLabel, cfDocsRequested, cfEventDetail, cfEventFilter,
  cfEventLabel, cfEventOf, cfLoanStatusOf, cfOffersOf, cfStatusLabel, cfStatusRank, cfSuggestions, cfSummary,
  type CfEvent, type CfEventRow,
} from "../creditfair-events";

// The webhook payload samples of creditfair-api-docs.md, as stored (the route's lenient copy:
// returnCode as text, applicationNo kept as sent; the look-up columns lifted as text).
const SAMPLES: [string, Record<string, unknown>][] = [
  ["Nach Submitted", { returnCode: "000000", applicationNo: 297, type: "NACH-Webhook", uniqueIdNumber: "TFR00033453", status: "submitted", data: {} }],
  ["Approved Status", { returnCode: "000000", applicationNo: 297, status: "approved", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { esign: "http://creditfair.local/esign/id/x1", enach: "http://creditfair.local/enachrequest/id/x2", approved_amount: 50000, offer_id: 1, bre_approved: true } }],
  ["Waiting For Documents", { returnCode: "000000", applicationNo: 297, status: "waiting for documents", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { docs: ["BANK_STATEMENT", "PAN"], account_aggregator_link: "https://creditfair.in/aa-link" } }],
  ["Waiting For Documents - Electricity Bill", { returnCode: "000000", applicationNo: "NB0012927", status: "waiting for documents", type: "Application-Webhook",
    uniqueIdNumber: "TFR00033453", data: { bre_approved: true, message: "Application Pending Approval", "application-status": "waiting for documents",
      docs: "co_applicant matching the uploaded electricity bill" } }],
  ["Rejected", { returnCode: "000000", applicationNo: "NB0012927", status: "rejected", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { bre_approved: false, message: "Application Rejected", "application-status": "rejected", reason: "credit policy-failed" } }],
  ["Aborted", { returnCode: "000000", applicationNo: 297, status: "aborted", type: "Application-Webhook", uniqueIdNumber: "TFR00033453", data: {} }],
  ["Pre Approved", { returnCode: "000000", applicationNo: 297, status: "pre approved", type: "Application-Webhook", uniqueIdNumber: "TFR00033453", data: {} }],
  ["CF Approved", { returnCode: "000000", applicationNo: 297, status: "cf approved", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { bre_approved: true, message: "Application Approved", "application-status": "cf approved", approved_amount: 50000, tenure: 4 } }],
  ["Ready For Disbursement", { returnCode: "000000", applicationNo: 297, status: "ready for disbursement", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { disbursed_amount: 40000, approved_amount: 45000 } }],
  ["Disbursed", { returnCode: "000000", applicationNo: 297, status: "disbursed", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { disbursed_amount: 40000, approved_amount: 45000 } }],
  ["UTR Update", { returnCode: "000000", applicationNo: 297, status: "utr", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { disbursed_amount: 40000, approved_amount: 45000, utr: "TRC00003343" } }],
  ["Decision Webhook - NTC", { returnCode: "000000", applicationNo: 297, status: "ntc", type: "Decision-Webhook", uniqueIdNumber: "TFR00033453", data: {} }],
  ["Merchant Comment", { returnCode: "000000", applicationNo: 297, status: "Merchant-Comment", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
    data: { merchant_comment: "Signed DA is pending" } }],
  ["Waiting For Decision", { returnCode: "000000", applicationNo: "NB0012927", type: "Application-Webhook", status: "waiting for decision",
    data: { bre_approved: false, message: "Application Under Review", "application-status": "waiting for decision",
      bank_statement_link: "https://one-uat.creditfair.in/bank-statement/x" }, uniqueIdNumber: "67670d4725975a4eacd9e851" }],
  ["DA Confirmation", { returnCode: "000000", applicationNo: "NB0014182", type: "DA-Confirmation-Webhook", status: "pending",
    data: { merchantGstNumber: "", merchantCenter: "", invoiceDate: "2025-08-14 16:21:34", applicantName: "Test Applicant", coApplicantName: null,
      applicantAddress: "MUMBAI, MUMBAI, 400001", mobileNumber: "9876543210", tenure: 36, remainingTenure: 36, interestRate: 6.07,
      installmentAmount: 6680, loanSanctionedAmount: 203434 } }],
  ["KYC Completed", { returnCode: "000000", applicationNo: "NB0014180", type: "VKYC-Webhook", status: "completed", data: { vendor: "Karza/Digio", applicantType: "1/2" } }],
  ["VKYC Webhook", { returnCode: "000000", applicationNo: "NB0014180", type: "VKYC-Webhook", status: "approved/rejected", data: { vendor: "Karza/Digio", applicantType: "1/2" } }],
  ["NACH Webhook", { returnCode: "000000", applicationNo: "NB0014185", type: "NACH-Webhook", status: "active", data: {} }],
  ["Loan Agreement Signing", { returnCode: "000000", applicationNo: "NB0014163", type: "Loan-Agreement-Signing-Webhook", status: "completed", data: {} }],
  ["Co-Applicant Webhook", { returnCode: "000000", applicationNo: "NB0012927", type: "Application-Webhook", status: "Add-Co-applicant",
    data: { message: "Add CoApplicant", reason: "", comment: "" } }],
  ["Mandatory Documents Webhook", { returnCode: "000000", applicationNo: "NB0012927", type: "Application-Webhook", status: "waiting for documents",
    data: { docs: ["pan_card", "aadhar_card"], bre_approved: false, bank_statement_link: "https://creditfair.in/onboarding/bank-statement?x=1",
      message: "Application Pending Approval", "application-status": "waiting for documents" } }],
  ["Table of Offers Webhook", { returnCode: "000000", applicationNo: "NB0012927", type: "Application-Webhook", status: "table-of-offers-webhook",
    data: { message: "Table of offers webhook", bank_statement_link: "https://creditfair.in/onboarding/bank-statement?x=1",
      offers: [{ offer_id: "1_a", eligible_amount: 50000, emi: 4500, roi: 12.5, tenure: 12, processing_fee: 1000 }] } }],
  ["Document Verified Webhook", { returnCode: "000000", applicationNo: "NB0012927", type: "Application-Webhook", status: "document-verified",
    data: { doc_type: "pan_card", doc_status: "verified", reason: "" } }],
];
const sample = (name: string) => {
  const s = SAMPLES.find(([n]) => n === name);
  if (!s) throw new Error(name);
  return s[1];
};

const text = (v: unknown) => (v == null ? null : String(v));
let nextId = 0;
// A stored event row from a payload (received in id order, a minute apart).
const row = (payload: Record<string, unknown>, over: Partial<CfEventRow> = {}): CfEventRow => {
  const id = over.id ?? ++nextId;
  const at = new Date(Date.UTC(2026, 11, 20, 6, id)).toISOString();
  return {
    id, env: "uat", received_at: at, last_received_at: at, times_received: 1,
    type: text(payload.type), status: text(payload.status), application_no: text(payload.applicationNo), unique_id_number: text(payload.uniqueIdNumber),
    payload, processed_at: null, apply_note: null, cf_app_id: 1, ...over,
  };
};
const ev = (name: string, over: Partial<CfEventRow> = {}): CfEvent => cfEventOf(row(sample(name), over));

describe("cfEventOf", () => {
  it("reads every sample payload", () => {
    const kinds = SAMPLES.map(([name, p]) => [name, cfEventOf(row(p)).kind]);
    expect(kinds).toEqual([
      ["Nach Submitted", "nach"], ["Approved Status", "approved"], ["Waiting For Documents", "docs"],
      ["Waiting For Documents - Electricity Bill", "docs"], ["Rejected", "rejected"], ["Aborted", "aborted"], ["Pre Approved", "progress"],
      ["CF Approved", "progress"], ["Ready For Disbursement", "rfd"], ["Disbursed", "disbursed"], ["UTR Update", "utr"],
      ["Decision Webhook - NTC", "ntc"], ["Merchant Comment", "comment"], ["Waiting For Decision", "progress"], ["DA Confirmation", "da"],
      ["KYC Completed", "vkyc"], ["VKYC Webhook", "vkyc"], ["NACH Webhook", "nach"], ["Loan Agreement Signing", "agreement"],
      ["Co-Applicant Webhook", "coapp"], ["Mandatory Documents Webhook", "docs"], ["Table of Offers Webhook", "offers"],
      ["Document Verified Webhook", "doc_verified"],
    ]);
  });

  it("lower-cases the type and status, and reads the data", () => {
    const e = ev("Merchant Comment");
    expect([e.type, e.status]).toEqual(["application-webhook", "merchant-comment"]);
    expect(e.data).toEqual({ merchant_comment: "Signed DA is pending" });
    expect(cfEventOf(row({ status: "approved" }, { type: null, payload: "not json" })).data).toEqual({});
    expect(cfEventOf(row({}, { type: null, status: null, payload: { type: "Application-Webhook", status: "Disbursed" } })).kind).toBe("disbursed");
  });

  it("is applied only once 0167 applied it, noted applied / decision / older", () => {
    expect(ev("Approved Status").applied).toBe(false);
    expect(ev("Approved Status", { processed_at: "2026-12-20T06:30:00Z", apply_note: "decision" }).applied).toBe(true);
    expect(ev("Approved Status", { processed_at: "2026-12-20T06:30:00Z", apply_note: "unreadable" }).applied).toBe(false);
    expect(ev("Approved Status", { apply_note: "no_application" }).applied).toBe(false);
  });

  it("names and details each event in words", () => {
    expect(cfEventLabel(ev("CF Approved"))).toBe("Soft approved");
    expect(cfEventDetail(ev("CF Approved"))).toBe("₹50,000 · 4 months");
    expect(cfEventLabel(ev("NACH Webhook"))).toBe("E-NACH active");
    expect(cfEventLabel(ev("DA Confirmation"))).toBe("DA confirmation asked");
    expect(cfEventDetail(ev("DA Confirmation"))).toBe("₹2,03,434 · 36 months · EMI ₹6,680 · 6.07% flat");
    expect(cfEventDetail(ev("UTR Update"))).toBe("Approved ₹45,000 · Disbursed ₹40,000 · UTR TRC00003343");
    expect(cfEventDetail(ev("Waiting For Documents"))).toBe("Bank statement, PAN card");
    expect(cfEventDetail(ev("Rejected"))).toBe("credit policy-failed");
    expect(cfEventDetail(ev("Merchant Comment"))).toBe("Signed DA is pending");
    expect(cfEventDetail(ev("Table of Offers Webhook"))).toBe("1 offer");
    expect(cfEventDetail(ev("Document Verified Webhook"))).toBe("PAN card · Verified");
    expect(cfEventLabel(ev("Co-Applicant Webhook"))).toBe("Co-applicant asked");
  });
});

describe("ranks and words", () => {
  it("never moves a status backwards; an unknown one always moves", () => {
    expect(cfStatusRank("Approved")).toBe(70);
    expect(cfStatusRank("utr")).toBeNull();
    expect(cfAdvance("approved", "in-process")).toBe(false);
    expect(cfAdvance("approved", "disbursed")).toBe(true);
    expect(cfAdvance("rejected", "aborted")).toBe(true);
    expect(cfAdvance(null, "form completed")).toBe(true);
    expect(cfAdvance("approved", "merchant-comment")).toBe(false);
  });

  it("puts statuses and document names in words", () => {
    expect(cfStatusLabel("ready for disbursement")).toBe("Ready for disbursement");
    expect(cfStatusLabel("Some-new_status")).toBe("Some new status");
    expect(cfStatusLabel("")).toBe("—");
    expect(cfDocLabel("BANK_STATEMENT")).toBe("Bank statement");
    expect(cfDocLabel("pan_card")).toBe("PAN card");
    expect(cfDocLabel("aadhar_card")).toBe("Aadhaar card");
    expect(cfDocLabel("NEW_THING")).toBe("New thing");
  });

  it("keeps only http(s) links of the five known kinds", () => {
    expect(cfCleanLinks({ esign: " https://e.test.invalid/x ", enach: "javascript:alert(1)", vkyc: "http://v.test.invalid", other: "https://o.test.invalid",
      bank_statement: `https://b.test.invalid/${"x".repeat(2000)}` })).toEqual({ esign: "https://e.test.invalid/x", vkyc: "http://v.test.invalid" });
    expect(cfCleanLinks(null)).toEqual({});
    expect(cfCleanLinks(["https://x.test.invalid"])).toEqual({});
  });
});

describe("cfDocsRequested", () => {
  it("reads a list, a sentence or none", () => {
    expect(cfDocsRequested(sample("Waiting For Documents").data)).toEqual(["Bank statement", "PAN card"]);
    expect(cfDocsRequested(sample("Mandatory Documents Webhook").data)).toEqual(["PAN card", "Aadhaar card"]);
    expect(cfDocsRequested(sample("Waiting For Documents - Electricity Bill").data)).toEqual(["Co_applicant matching the uploaded electricity bill"]);
    expect(cfDocsRequested({})).toEqual([]);
    expect(cfDocsRequested(["PAN"])).toEqual(["PAN card"]);
  });
});

describe("offers", () => {
  const getOffers = [
    { advance: { type: "fixed_amount", value: 2000 }, fee: { type: "fixed_amount", value: 2000 }, id: 1, interest_rate: 0, payment_frequency: "Monthly", tenure: 4 },
    { advance: { type: "emi", value: 0 }, fee: { type: "fixed_amount", value: 2000 }, id: 2, interest_rate: 1, payment_frequency: "Monthly", tenure: 6 },
    { advance: { type: "emi", value: 4 }, fee: { type: "fixed_amount", value: 999 }, id: 10, interest_rate: 0, payment_frequency: "Monthly", tenure: 12 },
    { advance: { type: "emi", value: 1 }, fee: { type: "fixed_amount", value: 999 }, id: 14, interest_rate: 0, payment_frequency: "Monthly", tenure: 6 },
  ];

  it("reads a Get Offers reply and a table-of-offers event", () => {
    const offers = cfOffersOf(getOffers);
    expect(offers.map((o) => o.id)).toEqual(["1", "2", "10", "14"]);
    expect(offers[0]).toEqual({ id: "1", tenureMonths: 4, interestRate: 0, emi: null, totalPayable: null, eligibleAmount: null,
      fee: { type: "fixed_amount", value: 2000 }, advance: { type: "fixed_amount", value: 2000 }, processingFee: null, frequency: "Monthly" });
    expect(cfOffersOf([{ id: 30864, emi_amount: 12500, total_payable: 52000, tenure: 4, interest_rate: 0 }])[0]).toMatchObject({ emi: 12500, totalPayable: 52000 });
    expect(cfOffersOf(sample("Table of Offers Webhook").data)).toEqual([{ id: "1_a", tenureMonths: 12, interestRate: 12.5, emi: 4500,
      totalPayable: null, eligibleAmount: 50000, fee: null, advance: null, processingFee: 1000, frequency: null }]);
    expect(cfOffersOf({ data: getOffers })).toHaveLength(4);
    expect(cfOffersOf([{ id: "bad id!" }, null, "x"])).toEqual([]);
    expect(cfOffersOf(null)).toEqual([]);
  });

  it("picks the one offer for the loan's tenure, else none", () => {
    const offers = cfOffersOf(getOffers);
    expect(cfDefaultOffer(offers, 1)).toBe("10");
    expect(cfDefaultOffer(offers, "0.5")).toBeNull();   // two 6-month offers: the team picks
    expect(cfDefaultOffer(offers, 3)).toBeNull();
    expect(cfDefaultOffer(offers, null)).toBeNull();
  });
});

describe("cfLoanStatusOf", () => {
  it("reads the three sample replies", () => {
    expect(cfLoanStatusOf({ status: "waiting for documents", data: { docs: ["BANK_STATEMENT", "PAN"] } })).toEqual({
      status: "waiting for documents", type: null, links: {}, approvedAmount: null, disbursedAmount: null, docs: ["Bank statement", "PAN card"],
    });
    expect(cfLoanStatusOf({ returnCode: "000000", applicationNo: "DM-CC0223441", status: "approved", type: "Application-Webhook", uniqueIdNumber: "TFR00033453",
      data: { esign: "http://creditfair.local/esign/id/x1", enach: "http://creditfair.local/enachrequest/id/x2", approved_amount: 50000 } })).toEqual({
      status: "approved", type: "Application-Webhook", links: { esign: "http://creditfair.local/esign/id/x1", enach: "http://creditfair.local/enachrequest/id/x2" },
      approvedAmount: 50000, disbursedAmount: null, docs: [],
    });
    expect(cfLoanStatusOf({ returnCode: "000000", applicationNo: "DM-CC0223441", type: "Application-Webhook", status: "disbursed", data: { disbursed_amount: 47930 } }))
      .toMatchObject({ status: "disbursed", disbursedAmount: 47930 });
    expect(cfLoanStatusOf(null)).toEqual({ status: null, type: null, links: {}, approvedAmount: null, disbursedAmount: null, docs: [] });
  });
});

const appRow = (over: Partial<CfAppRow> = {}): CfAppRow => ({
  id: 1, application_id: "11111111-1111-4111-8111-111111111111", env: "uat", application_no: "NB0000001", cif: 1001, coif: null, offer_id: "3",
  unique_customer_id: "CC-RES-00001", last_type: null, last_status: null, last_status_at: null, steps: {}, links: {}, utr: null, rfd_at: null,
  nach_status: null, vkyc_status: null, agreement_status: null, merchant_comment: null, merchant_comment_at: null, docs_verified: {},
  last_refreshed_at: null, created_at: "2026-12-20T05:00:00Z", updated_at: "2026-12-20T05:00:00Z", ...over,
});

describe("cfSummary", () => {
  it("keeps approved when a late in-process comes, merges links, and reads amounts", () => {
    const events = [
      cfEventOf(row({ type: "Application-Webhook", status: "in-process", data: {} }, { id: 30 })),
      ev("Approved Status", { id: 20 }),
      ev("Waiting For Documents", { id: 10 }),
    ];
    const s = cfSummary(appRow(), events);
    expect(s.status).toBe("approved");
    expect(s.links).toEqual({ esign: "http://creditfair.local/esign/id/x1", enach: "http://creditfair.local/enachrequest/id/x2", account_aggregator: "https://creditfair.in/aa-link" });
    expect(s.approvedAmount).toBe(50000);
    expect(s.applicationNo).toBe("NB0000001");
  });

  it("takes the UTR before the disbursed event, and the disbursed status after", () => {
    const s = cfSummary(appRow({ last_status: "approved" }), [ev("Disbursed", { id: 41 }), ev("UTR Update", { id: 40 })]);
    expect(s.status).toBe("disbursed");
    expect(s.utr).toBe("TRC00003343");
    expect([s.approvedAmount, s.disbursedAmount]).toEqual([45000, 40000]);
  });

  it("reads the rest the 0167 way: RFD time, comment, NACH / VKYC never backwards, the DA amount", () => {
    const rfd = ev("Ready For Disbursement", { id: 50 });
    const s = cfSummary(appRow({ nach_status: "active", vkyc_status: "approved" }), [
      rfd, ev("Merchant Comment", { id: 51 }), ev("Nach Submitted", { id: 52 }), ev("KYC Completed", { id: 53 }), ev("DA Confirmation", { id: 54 }),
      ev("Loan Agreement Signing", { id: 55 }),
    ]);
    expect(s.rfdAt).toBe(rfd.firstAt);
    expect(s.comment?.text).toBe("Signed DA is pending");
    expect([s.nach, s.vkyc, s.agreement]).toEqual(["active", "approved", "completed"]);
    expect([s.approvedAmount, s.tenureMonths]).toEqual([203434, 36]);
  });

  it("adds a Refresh reply last, still never backwards", () => {
    const s = cfSummary(appRow({ last_status: "approved", last_refreshed_at: "2026-12-21T05:00:00Z" }), [],
      cfLoanStatusOf({ status: "disbursed", data: { disbursed_amount: 47930, esign: "https://e.test.invalid" } }));
    expect([s.status, s.statusAt, s.disbursedAmount, s.links.esign]).toEqual(["disbursed", "2026-12-21T05:00:00Z", 47930, "https://e.test.invalid"]);
    expect(cfSummary(appRow({ last_status: "disbursed" }), [], cfLoanStatusOf({ status: "approved" })).status).toBe("disbursed");
    expect(cfSummary(null, []).status).toBeNull();
  });
});

const lender = (over: Partial<LoanLenderRow> = {}): LoanLenderRow => ({
  id: "l1", application_id: "11111111-1111-4111-8111-111111111111", lender_key: "creditfair", lender_label: "Credit Fair", docs_sent_at: "2026-12-19T05:00:00Z",
  approved_at: null, rejected_at: null, rejection_reason: null, approval_details: null, approval_recorded_at: null, ...over,
});
const suggest = (events: CfEvent[], loan: Record<string, unknown> = { status: "docs_sent" }, over: { lender?: LoanLenderRow; hasCoapp?: boolean } = {}) =>
  cfSuggestions(events, { loan, lender: over.lender ?? lender(), hasCoapp: over.hasCoapp ?? true, summary: cfSummary(appRow(), events) });
const kinds = (s: { kind: string }[]) => s.map((x) => x.kind);

describe("cfSuggestions", () => {
  it("merges the soft approval, NTC and DA events into one approval", () => {
    const events = [ev("CF Approved", { id: 60 }), ev("Decision Webhook - NTC", { id: 61 }), ev("DA Confirmation", { id: 62 })];
    const [a] = suggest(events);
    expect(a).toEqual({ kind: "approval", eventId: 62, at: events[2].at, amount: 203434, tenureMonths: 36, emi: 6680, roi: 6.07, ntc: true,
      date: localIsoDate(events[2].firstAt) });
    if (a.kind !== "approval") throw new Error("approval");
    expect(cfApprovalPrefill(a)).toEqual({ approved_loan_amount: 203434, approved_tenure_years: 3, approved_emi: 6680, roi: 6.07,
      approval_date: localIsoDate(events[2].firstAt), credit_ntc: true });
    // A soft approval ("cf approved") alone is never the team's approval; the hard one ("approved") is.
    expect(suggest([ev("CF Approved", { id: 63 })])).toEqual([]);
    expect(suggest([ev("Approved Status", { id: 64 })])[0]).toMatchObject({ kind: "approval", amount: 50000, tenureMonths: null, emi: null, roi: null, ntc: false });
  });

  it("never takes a soft approval's amount or tenure as approved, but keeps it as the DA's limit", () => {
    const s = cfSummary(appRow(), [ev("CF Approved", { id: 65 })]);
    expect([s.status, s.approvedAmount, s.tenureMonths, s.limitAmount]).toEqual(["cf approved", null, null, 50000]);
    expect(cfEventDetail(ev("CF Approved"))).toBe("₹50,000 · 4 months");
    // Nor from a Refresh at the soft approval.
    const r = { status: "cf approved", type: null, links: {}, approvedAmount: 50000, disbursedAmount: null, docs: [] };
    expect(cfSummary(appRow(), [], r)).toMatchObject({ status: "cf approved", approvedAmount: null, limitAmount: 50000 });
    expect(cfSummary(appRow(), [], { ...r, status: "approved" })).toMatchObject({ approvedAmount: 50000, limitAmount: 50000 });
  });

  it("takes the hard approval's amount, and a later one's from any status past it", () => {
    const evs = [ev("CF Approved", { id: 1 }), ev("Approved Status", { id: 2 })];
    expect(cfSummary(appRow(), evs)).toMatchObject({ status: "approved", approvedAmount: 50000, limitAmount: 50000 });
    const late = { ...evs[0], id: 3, status: "nach registered", type: "application-webhook", kind: "progress" as const, data: { approved_amount: 48000 } };
    expect(cfSummary(appRow(), [...evs, late])).toMatchObject({ status: "nach registered", approvedAmount: 48000, limitAmount: 48000 });
    // A soft approval arriving after the hard one never takes its place.
    const lateSoft = { ...evs[0], id: 4, data: { approved_amount: 30000 } };
    expect(cfSummary(appRow(), [...evs, lateSoft])).toMatchObject({ status: "approved", approvedAmount: 50000, limitAmount: 30000 });
  });

  it("hides the approval once it is filled or decided", () => {
    const events = [ev("Approved Status")];
    expect(suggest(events, { status: "docs_sent", approval_details_filled: true })).toEqual([]);
    expect(suggest(events, undefined, { lender: lender({ approved_at: "2026-12-21T05:00:00Z" }) })).toEqual([]);
    expect(suggest(events, undefined, { lender: lender({ rejected_at: "2026-12-21T05:00:00Z" }) })).toEqual([]);
  });

  it("suggests marking rejected, with the reason, or aborted", () => {
    expect(suggest([ev("Rejected")])).toEqual([expect.objectContaining({ kind: "reject", reason: "credit policy-failed", aborted: false })]);
    expect(suggest([ev("Aborted")])).toEqual([expect.objectContaining({ kind: "reject", reason: "Aborted at Credit Fair", aborted: true })]);
    expect(suggest([ev("Rejected")], undefined, { lender: lender({ rejected_at: "2026-12-21T05:00:00Z" }) })).toEqual([]);
  });

  it("suggests the 1st disbursement only on an approved loan without one", () => {
    const d = ev("Disbursed");
    expect(suggest([d], { status: "approved" })).toEqual([{ kind: "first_disbursement", eventId: d.id, at: d.at, amount: 40000, date: localIsoDate(d.firstAt) }]);
    expect(suggest([d], { status: "approved", first_disbursement_amount: 40000 })).toEqual([]);
    expect(kinds(suggest([d], { status: "sent_to_nbfc" }))).toEqual(["first_disbursement"]);
    expect(suggest([d], { status: "docs_sent" })).toEqual([]);
  });

  it("suggests a hold for the documents asked, until Credit Fair moves on", () => {
    const h = ev("Waiting For Documents", { id: 70 });
    expect(suggest([h])).toEqual([{ kind: "hold", eventId: 70, at: h.at, docs: ["Bank statement", "PAN card"] }]);
    expect(suggest([h], { status: "on_hold" })).toEqual([]);
    expect(suggest([h], { status: "approved" })).toEqual([]);
    expect(kinds(suggest([h, ev("Waiting For Decision", { id: 71 })]))).toEqual([]);
  });

  it("suggests sending the co-applicant once one is on the form, and new offers", () => {
    const c = ev("Co-Applicant Webhook", { id: 80 });
    expect(suggest([c])).toEqual([{ kind: "coapp", eventId: 80, at: c.at }]);
    expect(suggest([c], undefined, { hasCoapp: false })).toEqual([]);
    expect(kinds(suggest([c, ev("Approved Status", { id: 81 })]))).toEqual(["approval"]);
    const o = ev("Table of Offers Webhook", { id: 82 });
    expect(suggest([o])).toEqual([{ kind: "offers", eventId: 82, at: o.at, offers: cfOffersOf(o.data) }]);
  });

  it("suggests My Day ticks only for events not applied, once per reminder", () => {
    const vkyc = cfEventOf(row({ type: "VKYC-Webhook", status: "completed", data: { applicantType: "1" } }, { id: 90 }));
    const coVkyc = cfEventOf(row({ type: "VKYC-Webhook", status: "approved", data: { applicantType: "2" } }, { id: 91 }));
    const nachOld = ev("NACH Webhook", { id: 92 });
    const nach = ev("NACH Webhook", { id: 93 });
    const sign = ev("Loan Agreement Signing", { id: 94, processed_at: "2026-12-20T07:00:00Z", apply_note: "applied" });
    expect(suggest([vkyc, coVkyc, nachOld, nach, sign])).toEqual([
      { kind: "tick", eventId: 90, at: vkyc.at, key: "vkyc" },
      { kind: "tick", eventId: 93, at: nach.at, key: "nach" },
    ]);
    expect(suggest([ev("NACH Webhook", { processed_at: "2026-12-20T07:00:00Z", apply_note: "applied" })])).toEqual([]);
  });
});

describe("cfEventFilter", () => {
  it("with Credit Fair's number: events naming it, or naming none and linked / with our customer id", () => {
    expect(cfEventFilter({ id: 5, application_no: "NB0000001", unique_customer_id: "CC-RES-00001" }))
      .toBe('application_no.eq."NB0000001",and(application_no.is.null,or(cf_app_id.eq.5,unique_id_number.eq."CC-RES-00001"))');
    expect(cfEventFilter({ id: 5, application_no: "NB0000001", unique_customer_id: null }))
      .toBe('application_no.eq."NB0000001",and(application_no.is.null,cf_app_id.eq.5)');
  });

  it("before the number: linked events, and those with our customer id naming no application", () => {
    expect(cfEventFilter({ id: 5, application_no: null, unique_customer_id: "CC-RES-00001" }))
      .toBe('cf_app_id.eq.5,and(unique_id_number.eq."CC-RES-00001",application_no.is.null)');
    expect(cfEventFilter({ id: 5, application_no: null, unique_customer_id: null })).toBe("cf_app_id.eq.5");
  });

  it("drops anything that could break the filter", () => {
    expect(cfEventFilter({ id: 5, application_no: 'NB1",or(id.gt.0)', unique_customer_id: " " }))
      .toBe('application_no.eq."NB1orid.gt.0",and(application_no.is.null,cf_app_id.eq.5)');
    expect(CF_EVENT_COLS.split(", ")).toContain("cf_app_id");
  });
});
