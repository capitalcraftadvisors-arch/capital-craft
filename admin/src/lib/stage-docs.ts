// My Day → Tracking (the user, 12/12/2026): the five stages a loan file can be
// stuck in with documents pending, in the order they are chased —
//   2nd disbursement > 1st disbursement > Approval > Sent to lender > Document pending
// — and each stage's documents, as steps on a bar: in the system, received by hand
// (loan_doc_by_hand, 0156 — a reminder to upload, never a gate), not available
// (a sanction letter marked so), or missing. Reuses the one rule for each list:
// loanDocChecklist (application), the approval slots, TRANCHE1 + COMPLETION_DOCS.
// Optional documents (approval / 1st tranche: feasibility, advance receipt, loan
// agreement, VKYC, e-NACH / p-NACH — the user, 12/12/2026) show on the bar but
// never hold a file back.

import { LOAN_PATH_COLUMNS, loanDocChecklist, type LoanDocCols } from "./loan-doc-checklist";
import { COMPLETION_DOCS } from "./disbursement";
import type { OpsCase } from "./ops-board";

export type TrackStage = "second" | "first" | "approval" | "lender" | "login";
/** In chase order. `tab` = the loan profile's stage tab (?tab=). */
export const TRACK_STAGES: { key: TrackStage; label: string; tab: string }[] = [
  { key: "second", label: "2nd disbursement", tab: "second" },
  { key: "first", label: "1st disbursement", tab: "first" },
  { key: "approval", label: "Approval", tab: "approved" },
  { key: "lender", label: "Sent to lender", tab: "docs" },
  { key: "login", label: "Document pending", tab: "submitted" },
];
export const stageLabel = (s: TrackStage) => TRACK_STAGES.find((t) => t.key === s)!.label;

/** Reminders for Malvika and Manish, never uploaded to the website (the user,
 *  13/12/2026): ticked in My Day → Tracking once the lender's step is done. */
export const EXTRA_TRANCHE1_DOCS = [
  { category: "loan_agreement", label: "Loan agreement" },
  { category: "vkyc", label: "VKYC" },
  { category: "nach", label: "E-NACH / P-NACH" },
] as const;

export type StepState = "in" | "hand" | "na" | "missing";
export type TrackStep = {
  key: string; label: string; short: string; state: StepState;
  optional?: boolean;
  /** Can be ticked "received by hand" (documents only — not a form or a check). */
  byHand: boolean;
  /** A reminder only (EXTRA_TRANCHE1_DOCS): ticked = done, nothing to upload. */
  reminder?: boolean;
};

/** What the bar needs about one file — its ID, flags and which documents are in. No
 *  names, phone numbers or file paths (kept in this browser for the day). */
export type TrackRow = {
  id: string;
  displayId: string | null; // CC-RES-00218
  offGrid: boolean; coapp: boolean; solfin: boolean;
  detailsFilled: boolean; sanctionNA: boolean;
  beforeHold: string | null;
  have: string[];   // document keys in the system
  hand: string[];   // document keys received by hand
};

/** The columns one daily read takes for the files in play (documents embedded under
 *  the application, so its per-person access rules apply). */
export const TRACK_SELECT = [
  "id", "loan_display_id", "created_at", "system_type", "bill_on_applicant_name", "approved_lender",
  "approval_details_filled", "sanction_letter_unavailable", "status_before_hold",
  ...LOAN_PATH_COLUMNS,
  "docs:user_application_docs(category)",
  "by_hand:loan_doc_by_hand(doc_key)",
].join(", ");

// user_application_docs categories that count on their own (approval, tranches).
const CATEGORY_KEYS = [
  "sanction_letter", "disbursement_advice", "feasibility_report", "mmr_advance_receipt",
  ...COMPLETION_DOCS.map((d) => d.category),
];

/** A raw application row (TRACK_SELECT, or the loan profile's own row + its document
 *  categories) → TrackRow. */
export function toTrackRow(r: Record<string, any>, categories?: string[], hand?: string[]): TrackRow {
  const cats = categories ?? ((r.docs ?? []) as { category: string }[]).map((d) => d.category);
  const set = new Set(cats);
  const have = loanDocChecklist(r as LoanDocCols, cats).filter((d) => d.ok).map((d) => d.key);
  for (const k of CATEGORY_KEYS) if (set.has(k)) have.push(k);
  if (r.approval_details_filled) have.push("approval_details");
  return {
    id: r.id,
    displayId: r.loan_display_id ?? null,
    offGrid: r.system_type === "off_grid",
    coapp: r.bill_on_applicant_name === false,
    solfin: r.approved_lender === "solfin",
    detailsFilled: !!r.approval_details_filled,
    sanctionNA: !!r.sanction_letter_unavailable,
    beforeHold: r.status_before_hold ?? null,
    have,
    hand: hand ?? ((r.by_hand ?? []) as { doc_key: string }[]).map((d) => d.doc_key),
  };
}

// Every step's name: full (tooltip, screen readers) and short (under the circle).
const STEP_LABEL: Record<string, [string, string]> = {
  pan: ["PAN card", "PAN"], photo: ["Applicant photo", "Photo"],
  aadhaar_front: ["Aadhaar front", "Aadhaar F"], aadhaar_back: ["Aadhaar back", "Aadhaar B"],
  quotation: ["Quotation", "Quotation"], ebill: ["Electricity bill", "E-bill"],
  rooftop: ["Rooftop photo", "Rooftop"], bank: ["Bank statement", "Bank"],
  coapp_pan: ["Co-applicant PAN", "Co-app PAN"], coapp_aadhaar_front: ["Co-applicant Aadhaar front", "Co-app AF"],
  coapp_aadhaar_back: ["Co-applicant Aadhaar back", "Co-app AB"],
  approval_details: ["Approval details", "Details"], sanction_letter: ["Sanction letter", "Sanction"],
  disbursement_advice: ["Disbursement advice", "Advice"],
  feasibility_report: ["Feasibility report", "Feasibility"], mmr_advance_receipt: ["Advance receipt", "Receipt"],
  loan_agreement: ["Loan agreement", "Agreement"], vkyc: ["VKYC", "VKYC"], nach: ["E-NACH / P-NACH", "NACH"],
  completion_invoice: ["Final invoice", "Invoice"], completion_panel_photo: ["Customer with panel", "Panel"],
  completion_inverter_photo: ["Customer with inverter", "Inverter"], completion_meter_photo: ["Customer with meter", "Meter"],
  completion_report: ["Completion report", "Report"], completion_dcr: ["DCR certificate", "DCR"],
  lender_query: ["Lender's request", "Lender"],
};
export const stepLabel = (key: string) => STEP_LABEL[key]?.[0] ?? key;

function step(row: TrackRow, key: string, opts: { optional?: boolean; byHand?: boolean } = {}): TrackStep {
  const [label, short] = STEP_LABEL[key] ?? [key, key];
  const byHand = opts.byHand ?? true;
  const state: StepState = row.have.includes(key) ? "in"
    : byHand && row.hand.includes(key) ? "hand"
    : key === "sanction_letter" && row.sanctionNA ? "na"
    : "missing";
  return { key, label, short, state, optional: opts.optional, byHand };
}
const appSteps = (row: TrackRow) =>
  loanDocChecklist({ system_type: row.offGrid ? "off_grid" : null, bill_on_applicant_name: row.coapp ? false : null }, [])
    .map((d) => step(row, d.key));
const tranche1 = (row: TrackRow, optional: boolean) => [
  step(row, "feasibility_report", { optional }),
  ...(row.solfin ? [] : [step(row, "mmr_advance_receipt", { optional })]),
];
const extras = (row: TrackRow) => EXTRA_TRANCHE1_DOCS.map((d) => ({ ...step(row, d.category, { optional: true }), reminder: true }));

/** Which of the five stages a file is in (null = none: closed, or not a loan). */
export function stageFor(c: OpsCase, row: TrackRow | null): TrackStage | null {
  switch (c.column) {
    case "phase1": return "second";
    case "approved": return row && approvalComplete(row) ? "first" : "approval";
    case "send_lender": return "lender";
    case "docs_pending": return row?.beforeHold === "docs_sent" ? "lender" : "login";
    case "ready_login": return "login";
    default: return null;
  }
}
const approvalComplete = (row: TrackRow) =>
  row.detailsFilled && row.have.includes("sanction_letter") && row.have.includes("disbursement_advice");

/** The bar for a file in a stage. `onHold` adds the lender's extra request. */
export function stepsFor(stage: TrackStage, row: TrackRow, onHold = false): TrackStep[] {
  switch (stage) {
    case "second": return COMPLETION_DOCS.map((d) => step(row, d.category));
    case "first": return [...tranche1(row, false), ...extras(row)];
    case "approval": return [
      step(row, "approval_details", { byHand: false }), step(row, "sanction_letter"), step(row, "disbursement_advice"),
      ...tranche1(row, true), ...extras(row),
    ];
    case "lender": return [...appSteps(row), ...(onHold ? [step(row, "lender_query")] : [])];
    case "login": return appSteps(row);
  }
}

/** Required steps not in (missing, or a sanction letter marked not available). */
export const missingOf = (steps: TrackStep[]) => steps.filter((s) => !s.optional && (s.state === "missing" || s.state === "na"));
/** Received by hand but not uploaded yet (a ticked reminder has nothing to upload). */
export const toUploadOf = (steps: TrackStep[]) => steps.filter((s) => s.state === "hand" && !s.reminder);
