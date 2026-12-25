// Loan View · Credit Fair: the rules the Send window, the Credit Fair box and its
// dialogs share (pure, no request of its own). The Send run takes the route call
// as `post`, so it is tested without a network (creditfair-ui.test.ts).

import { CF_ACTION_OF, type CfAppRow, type CfPlanItem, type CfStepRecord, type CfStepReply } from "@/lib/creditfair-steps";
import { CF_STATUS_RANK, cfStatusRank, type CfEvent, type CfOffer, type CfSummary } from "@/lib/creditfair-events";
import type { CfReference } from "@/lib/creditfair-requests";
import { fmtRupees } from "@/lib/money";

// ── One route call ───────────────────────────────────────────────────

/** A reply of /api/admin/loan-app/<id>/creditfair/<action> (as sendLoanJson gives it). */
export type CfReply = { ok: true; data: any } | { ok: false; error: string };
export type CfPost = (action: string, body: Record<string, unknown>) => Promise<CfReply>;

/** What a step's route is sent: the offer for Create, the document for a document, else nothing. */
export function cfStepBody(item: Pick<CfPlanItem, "kind" | "ref">, offerId: string | null): Record<string, unknown> {
  if (item.kind === "create") return { offerId };
  if (item.kind === "doc") return { ref: item.ref };
  return {};
}

// ── The steps list ───────────────────────────────────────────────────

export type CfChipTone = "done" | "failed" | "busy" | "muted";
/** A step's chip: Done / Failed / Skipped / Sending / Not sent; a send with no clear answer "No answer". */
export function cfChip(state: CfPlanItem["state"]): { label: string; tone: CfChipTone } {
  switch (state) {
    case "done": return { label: "Done", tone: "done" };
    case "failed": return { label: "Failed", tone: "failed" };
    case "skipped": return { label: "Skipped", tone: "muted" };
    case "sending": return { label: "Sending", tone: "busy" };
    case "unknown": return { label: "No answer", tone: "failed" };
    default: return { label: "Not sent", tone: "muted" };
  }
}

/** The plan with each step's answer and Credit Fair's words as the row now has them (the note
 *  stays); a step the row has no record of (never sent, or cleared) is not sent. A send still
 *  in flight stays as the plan has it: this window marks its own, and an old one left by a
 *  send that never came back is read by the preview (lib cfPlan). */
export function cfPatchPlan(plan: readonly CfPlanItem[], steps: Record<string, CfStepRecord> | null | undefined): CfPlanItem[] {
  if (!steps) return [...plan];
  return plan.map((p) => {
    const rec = steps[p.key];
    if (rec?.state === "sending") return p;
    if (rec) return { ...p, state: rec.state, text: rec.text ?? null };
    return p.state === "todo" && p.text == null ? p : { ...p, state: "todo", text: null };
  });
}

/** One step marked as being sent (while its call is in flight). */
export function cfMarkSending(plan: readonly CfPlanItem[], key: string): CfPlanItem[] {
  return plan.map((p) => (p.key === key ? { ...p, state: "sending", text: null } : p));
}

/** One step put back as it was (its call never reached Credit Fair). */
export function cfRestoreStep(plan: readonly CfPlanItem[], item: CfPlanItem): CfPlanItem[] {
  return plan.map((p) => (p.key === item.key ? item : p));
}

// ── Send: the steps in order, one route call each ────────────────────

export type CfRunHooks = {
  /** The step's call is about to go. */
  onSending: (item: CfPlanItem) => void;
  /** Credit Fair's answer for the step (done / failed / skipped / unknown), with the row. */
  onReply: (reply: CfStepReply, item: CfPlanItem) => void;
  /** The route refused (or the server couldn't be reached): the run stops here. */
  onError: (item: CfPlanItem, message: string) => void;
  /** Create came back done: Credit Fair's application number. */
  onCreated: (applicationNo: string) => void;
};
export type CfRunEnd = "done" | "create" | "error";

/** Sends `items` (cfToRun of the plan) in order. A Create that doesn't come back done stops the
 *  run (nothing else can go without Credit Fair's number), as does a route refusal; any other
 *  failed step is kept and the run goes on. Never retries a step. */
export async function cfRunSend(items: readonly CfPlanItem[], offerId: string | null, post: CfPost, hooks: CfRunHooks): Promise<CfRunEnd> {
  for (const item of items) {
    hooks.onSending(item);
    const r = await post(CF_ACTION_OF[item.kind], cfStepBody(item, offerId));
    if (!r.ok) { hooks.onError(item, r.error); return "error"; }
    const reply = r.data as CfStepReply;
    hooks.onReply(reply, item);
    if (item.kind === "create") {
      const no = reply.row?.application_no;
      if (reply.step?.state !== "done" || !no) return "create";
      hooks.onCreated(no);
    }
  }
  return "done";
}

// ── Offers ───────────────────────────────────────────────────────────

const feeText = (f: { type: string; value: number } | null): string =>
  !f ? "—" : /emi/i.test(f.type) ? `${f.value} EMI` : /percent/i.test(f.type) ? `${f.value}%` : fmtRupees(f.value);

/** One offer's cells: Tenure, Interest, EMI, Fee, Advance. */
export function cfOfferCells(o: CfOffer): { tenure: string; interest: string; emi: string; fee: string; advance: string } {
  return {
    tenure: o.tenureMonths != null ? `${o.tenureMonths} months` : "—",
    interest: o.interestRate != null ? `${o.interestRate}% flat` : "—",
    emi: fmtRupees(o.emi),
    fee: feeText(o.fee),
    advance: feeText(o.advance),
  };
}

// ── The Credit Fair box ──────────────────────────────────────────────

/** Credit Fair's status has reached its hard approval ("approved" up to closed; "cf approved" is a
 *  soft one, their answer 25/12/2026), and isn't a rejection / abort. */
export function cfApprovedYet(status: unknown): boolean {
  const r = cfStatusRank(status);
  return r != null && r >= CF_STATUS_RANK["approved"] && r < CF_STATUS_RANK["rejected"];
}

/** Rejected, aborted or disbursed at Credit Fair: nothing more is sent. */
export function cfClosedAt(status: unknown): boolean {
  const r = cfStatusRank(status);
  return r != null && r >= CF_STATUS_RANK["disbursed"];
}

/** The newer of two copies of the loan's Credit Fair row (the box's own, the Send window's). */
export function cfNewerRow(a: CfAppRow | null | undefined, b: CfAppRow | null | undefined): CfAppRow | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.updated_at >= a.updated_at ? b : a;
}

export type CfBoxActions = {
  refresh: boolean; continueSend: boolean;
  da: boolean; clearDa: boolean; offer: boolean; coapp: boolean; refs: boolean;
};
/** Which buttons the box shows (the team's `canAct` is checked by the caller). `lenderApproved`:
 *  Credit Fair is the lender the team approved (lib cfApprovedLender), as the da route checks. */
export function cfBoxActions(x: {
  row: CfAppRow; summary: CfSummary; events: readonly CfEvent[]; hasCoapp: boolean; mainAdmin: boolean;
  planDone: boolean; approvalFilled: boolean; approvalOpen: boolean; lenderApproved: boolean;
}): CfBoxActions {
  const numbered = !!x.row.application_no;
  const da = x.row.steps?.da?.state;
  const beforeApproval = !cfApprovedYet(x.summary.status) && !cfClosedAt(x.summary.status);
  return {
    refresh: numbered,
    continueSend: !x.planDone,
    da: numbered && da !== "done" && da !== "unknown" && x.approvalFilled && x.approvalOpen && x.lenderApproved
      && (cfApprovedYet(x.summary.status) || x.events.some((e) => e.kind === "da")),
    clearDa: x.mainAdmin && da === "unknown",
    offer: numbered && beforeApproval,
    coapp: numbered && x.hasCoapp && beforeApproval,
    refs: numbered && !cfClosedAt(x.summary.status),
  };
}

// ── Dialogs ──────────────────────────────────────────────────────────
// The DA form's checks are lib cfDaFormError / cfDaError / cfDaBase / cfApprovalChecked /
// cfApprovedLender (the da route's too).

/** The references typed in the two rows: trimmed, a blank second row left out. */
export function cfRefsFrom(rows: readonly CfReference[]): CfReference[] {
  const clean = rows.map((r) => ({ name: r.name.trim(), phone: r.phone.replace(/\D/g, ""), relation: r.relation.trim() }));
  return clean.filter((r, i) => i === 0 || r.name || r.phone || r.relation);
}

/** A step reply's words for the team: Credit Fair's text, else the state. */
export function cfStepText(step: CfStepRecord | undefined): string {
  if (step?.text) return step.text;
  return step?.state === "unknown" ? "Credit Fair did not answer." : "Credit Fair did not accept it.";
}
