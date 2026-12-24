"use client";

// Loan View · the "Credit Fair" box (Docs Sent / Approved / 1st Disbursement tabs):
// Credit Fair's application number, status, links, amounts and updates (their
// webhooks), with the team's buttons: Refresh (fetch-loan-status), continue
// sending, the after-approval actions, and each update's suggestion (pre-filled
// into the page's own flows, which keep the Pendings checks).
//
// Reads only when the team opens it, once per visit: the loan's Credit Fair row of the
// env this database holds (cfDbEnv: the routes act on that one), then its updates.
// Folding it keeps what was read; a reply patches it in place.

import { useEffect, useRef, useState } from "react";
import { CopyButton, HAction, I, KV, Section, StepBlock } from "@/components/view/ViewKit";
import { supabase } from "@/lib/supabase";
import { askConfirm } from "@/lib/confirm";
import { fmtDate, fmtDateTime } from "@/lib/dates";
import { fmtRupees } from "@/lib/money";
import { notify } from "@/lib/notify";
import { errText } from "@/lib/errors";
import { setByHand } from "@/lib/track-day";
import type { LoanLenderRow } from "@/lib/loan-lenders";
import { CF_APP_COLS, cfDbEnv, cfPlan, cfPlanDone, type CfAppRow, type CfLinkKey, type CfStepReply } from "@/lib/creditfair-steps";
import {
  CF_EVENT_COLS, CF_LINK_LABEL, cfEventDetail, cfEventFilter, cfEventLabel, cfEventOf, cfStatusLabel, cfSuggestions, cfSummary,
  type CfEvent, type CfEventRow, type CfLoanStatus, type CfOffer, type CfSuggestion,
} from "@/lib/creditfair-events";
import { cfDocList } from "@/lib/creditfair-docs";
import { cfApprovalChecked, cfApprovedLender, cfDaBase } from "@/lib/creditfair-requests";
import { DaDialog, OfferDialog, ReferencesDialog, UatPill, cfPost } from "./CreditFairDialogs";
import { cfBoxActions, cfNewerRow, cfStepText } from "./creditfair-ui";
import type { Doc, Loan } from "./loan-docs";

type Read = { row: CfAppRow | null; events: CfEvent[] };
type Props = {
  loan: Loan; docs: Doc[]; lender: LoanLenderRow | undefined; canAct: boolean; mainAdmin: boolean; hasCoapp: boolean;
  /** The page's own rule for "Send to Credit Fair" (not decided by Credit Fair yet), and why it waits (documents). */
  canSend: boolean; sendWaits?: string;
  onOpenSend: () => void;
  onSuggest: (s: CfSuggestion) => void;
  row?: CfAppRow | null;
};

export default function CreditFairBox(props: Props) {
  // What was read, kept here so folding and opening the box again reads nothing.
  const [read, setRead] = useState<Read | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const reading = useRef(false);

  async function load() {
    if (reading.current || read) return;
    reading.current = true;
    setReadError(null);
    try {
      const { data, error } = await supabase().from("creditfair_applications").select(CF_APP_COLS)
        .eq("application_id", props.loan.id).eq("env", cfDbEnv()).maybeSingle();
      if (error) throw new Error(error.message);
      const row = (data ?? null) as CfAppRow | null;
      let events: CfEvent[] = [];
      if (row) {
        const ev = await supabase().from("creditfair_webhook_events").select(CF_EVENT_COLS)
          .eq("env", row.env).or(cfEventFilter(row)).order("id", { ascending: false }).limit(50);
        if (ev.error) throw new Error(ev.error.message);
        events = ((ev.data ?? []) as CfEventRow[]).map(cfEventOf);
      }
      setRead({ row, events });
    } catch {
      setReadError("Couldn't load.");
    } finally {
      reading.current = false;
    }
  }

  const row = cfNewerRow(read?.row, props.row);
  return (
    <Section title="Credit Fair" icon={I.send} fold="closed" right={row?.env === "uat" ? <UatPill /> : undefined}>
      <Body {...props} row={row} read={read} readError={readError} onOpen={load}
        onRow={(r) => setRead((cur) => ({ events: cur?.events ?? [], row: cfNewerRow(cur?.row, r) }))} />
    </Section>
  );
}

// Mounted when the box is opened (Section folds its body).
function Body({ loan, docs, lender, canAct, mainAdmin, hasCoapp, canSend, sendWaits, onOpenSend, onSuggest, row, read, readError, onOpen, onRow }: Omit<Props, "row"> & {
  row: CfAppRow | null; read: Read | null; readError: string | null; onOpen: () => void; onRow: (row: CfAppRow) => void;
}) {
  // The read, when the box is opened (the box keeps it, so it runs once a visit).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onOpen(); }, []);
  const [refreshed, setRefreshed] = useState<CfLoanStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | { kind: "da" } | { kind: "refs" } | { kind: "offer"; offers: CfOffer[] | null }>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const post = cfPost(loan.id);

  if (readError) return <p className="text-[13px] text-red-700">{readError}</p>;
  if (!read) return <p className="text-[13px] text-cc-muted">Loading…</p>;
  if (!row) {
    return canAct && canSend
      ? <HAction variant="outline" icon={I.send} disabled={!!sendWaits} title={sendWaits} onClick={onOpenSend}>Send to Credit Fair</HAction>
      : <p className="text-[13px] text-cc-muted">—</p>;
  }

  const events = read.events;
  const summary = cfSummary(row, events, refreshed);
  const suggestions = cfSuggestions(events, { loan, lender, hasCoapp, summary })
    .filter((s) => !(s.kind === "tick" && ticked.includes(s.key)));
  const epcName = loan.epc_business?.trade_name || loan.epc_business?.legal_name || null;
  const planDone = cfPlanDone(cfPlan(loan, cfDocList(loan, docs, { epcName }), row.steps));
  const can = cfBoxActions({
    row, summary, events, hasCoapp, mainAdmin, planDone,
    approvalFilled: loan.approval_details_filled === true, approvalOpen: cfApprovalChecked(loan),
    lenderApproved: cfApprovedLender(loan, lender),
  });
  const offersSuggest = suggestions.find((s): s is Extract<CfSuggestion, { kind: "offers" }> => s.kind === "offers");
  const coappSuggest = suggestions.some((s) => s.kind === "coapp");
  const da = row.steps?.da;

  // One action route; its reply patches the row (never a re-read).
  async function act(action: string, body: Record<string, unknown>, sent: string) {
    if (busy) return;
    setBusy(true);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) { notify.error(r.error); return; }
    const reply = r.data as CfStepReply;
    if (reply.row) onRow(reply.row);
    if (reply.step?.state === "done") notify.success(sent);
    else notify.error(cfStepText(reply.step));
  }

  async function refresh() {
    if (busy) return;
    setBusy(true);
    const r = await post("refresh", {});
    setBusy(false);
    if (!r.ok) { notify.error(r.error); return; }
    if (r.data?.row) onRow(r.data.row as CfAppRow);
    setRefreshed((r.data?.status ?? null) as CfLoanStatus | null);
  }

  async function clearDa() {
    if (busy || !(await askConfirm("Clear this step?\nDo it only after Credit Fair confirms the DA confirmation didn't reach them."))) return;
    setBusy(true);
    const r = await post("clear", { step: "da" });
    setBusy(false);
    if (!r.ok) { notify.error(r.error); return; }
    if (r.data?.row) onRow(r.data.row as CfAppRow);
  }

  async function tick(s: Extract<CfSuggestion, { kind: "tick" }>) {
    try {
      await setByHand(loan.id, s.key, true);
      setTicked((t) => [...t, s.key]);
    } catch (e) {
      notify.error(errText(e));
    }
  }

  const suggestionButton = (s: CfSuggestion) => {
    switch (s.kind) {
      case "approval": return <HAction small variant="primary" onClick={() => onSuggest(s)}>Fill approval</HAction>;
      case "reject": return <HAction small variant="reject" onClick={() => onSuggest(s)}>Mark rejected</HAction>;
      case "first_disbursement": return <HAction small variant="primary" onClick={() => onSuggest(s)}>Fill 1st disbursement</HAction>;
      case "hold": return <HAction small variant="amber" onClick={() => onSuggest(s)}>Put on hold</HAction>;
      case "coapp": return <HAction small variant="outline" disabled={busy} onClick={() => void act("coapp", { again: true }, "Co-applicant sent.")}>Send co-applicant</HAction>;
      case "offers": return <HAction small variant="outline" onClick={() => setDialog({ kind: "offer", offers: s.offers })}>Change offer</HAction>;
      case "tick": return <HAction small variant="outline" icon={I.check} onClick={() => void tick(s)}>Tick in My Day</HAction>;
    }
  };

  const links = (Object.keys(summary.links) as CfLinkKey[]).filter((k) => summary.links[k]);
  const statusText = summary.status ? cfStatusLabel(summary.status) + (summary.statusAt ? " · " + fmtDateTime(summary.statusAt) : "") : null;
  const daText = !da ? null
    : da.state === "done" ? "Sent · " + fmtDate(da.at)
    : da.state === "unknown" ? "No answer"
    : da.state === "sending" ? "Sending"
    : cfStepText(da);

  return (
    <div className="space-y-5">
      <div className="max-w-[640px]">
        <KV k="Application number" v={row.application_no} copy={row.application_no} />
        <KV k="Status" v={statusText} />
        {summary.approvedAmount != null && <KV k="Approved" v={fmtRupees(summary.approvedAmount)} />}
        {summary.disbursedAmount != null && <KV k="Disbursed" v={fmtRupees(summary.disbursedAmount)} />}
        {summary.utr && <KV k="UTR" v={summary.utr} copy={summary.utr} />}
        {summary.nach && <KV k="E-NACH" v={cfStatusLabel(summary.nach)} />}
        {summary.vkyc && <KV k="VKYC" v={cfStatusLabel(summary.vkyc)} />}
        {summary.agreement && <KV k="Loan agreement" v={cfStatusLabel(summary.agreement)} />}
        {daText && <KV k="DA confirmation" v={daText} valueClass={da?.state === "failed" ? "text-red-700" : undefined} wrap />}
      </div>

      {links.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {links.map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <a href={summary.links[k]} target="_blank" rel="noopener noreferrer"
                className="text-[12px] px-2.5 py-1 font-semibold rounded-[8px] border bg-white text-cc-green border-cc-line hover:bg-cc-wash">
                {CF_LINK_LABEL[k]}
              </a>
              <CopyButton value={summary.links[k] as string} label={`Copy ${CF_LINK_LABEL[k]} link`} />
            </span>
          ))}
        </div>
      )}

      {canAct && (
        <div className="flex flex-wrap gap-2">
          {can.refresh && <HAction variant="outline" disabled={busy} onClick={() => void refresh()}>Refresh</HAction>}
          {can.continueSend && <HAction variant="outline" icon={I.send} disabled={busy} onClick={onOpenSend}>Continue sending</HAction>}
          {can.da && <HAction variant="primary" disabled={busy} onClick={() => setDialog({ kind: "da" })}>Send DA confirmation</HAction>}
          {can.clearDa && <HAction disabled={busy} onClick={() => void clearDa()}>Clear</HAction>}
          {can.offer && !offersSuggest && <HAction variant="outline" disabled={busy} onClick={() => setDialog({ kind: "offer", offers: null })}>Change offer</HAction>}
          {can.coapp && !coappSuggest && <HAction variant="outline" disabled={busy} onClick={() => void act("coapp", { again: true }, "Co-applicant sent.")}>Send co-applicant</HAction>}
          {can.refs && <HAction variant="outline" disabled={busy} onClick={() => setDialog({ kind: "refs" })}>Add references</HAction>}
        </div>
      )}

      {events.length > 0 && (
        <StepBlock title="Updates">
          <ul className="divide-y divide-[#f1f5f3]">
            {events.map((ev) => {
              const detail = cfEventDetail(ev);
              const mine = canAct ? suggestions.filter((s) => s.eventId === ev.id) : [];
              return (
                <li key={ev.id} className="py-2 flex items-start gap-3 text-[13px]">
                  <p className="flex-1 min-w-0 break-words">
                    <span className="text-cc-faint">{fmtDateTime(ev.at)}</span>
                    <span className="text-cc-ink font-medium">{" · " + cfEventLabel(ev)}</span>
                    {detail && <span className="text-cc-muted">{" · " + detail}</span>}
                  </p>
                  {mine.length > 0 && <span className="shrink-0 flex flex-wrap gap-1.5 justify-end">{mine.map((s, i) => <span key={s.kind + i}>{suggestionButton(s)}</span>)}</span>}
                </li>
              );
            })}
          </ul>
        </StepBlock>
      )}

      {/* The DA limit's base as the da route works it out: the checked sanctioned amount, never
          above Credit Fair's approved amount from their updates (not a Refresh reply, which isn't kept). */}
      {dialog?.kind === "da" && (
        <DaDialog loan={loan} row={row}
          base={cfDaBase(loan.sanctioned_amount, cfSummary(row, events).approvedAmount)}
          onClose={() => setDialog(null)} onDone={onRow} />
      )}
      {dialog?.kind === "offer" && (
        <OfferDialog loan={loan} row={row} offers={dialog.offers ?? offersSuggest?.offers ?? null} onClose={() => setDialog(null)} onDone={onRow} />
      )}
      {dialog?.kind === "refs" && <ReferencesDialog loan={loan} row={row} onClose={() => setDialog(null)} onDone={onRow} />}
    </div>
  );
}
