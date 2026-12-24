"use client";

// Loan View · "Send to Credit Fair" window (Docs Sent tab): what will go to Credit
// Fair, what is missing (the "Credit Fair details" card, filled in place), the
// offer, and the steps with their saved state. Opening it is the one read (the
// preview route); Send then calls one route per step, in order, each reply
// patching the steps in place (creditfair-ui cfRunSend). A step that failed is
// sent again by the next Send; one that is done never is.

import { useEffect, useRef, useState } from "react";
import { HAction, KV, Section, StepBlock } from "@/components/view/ViewKit";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { cfMissing } from "@/lib/creditfair-map";
import { cfPlanBlock, cfPlanDone, cfToRun, type CfAppRow, type CfPlanItem, type CfPreview } from "@/lib/creditfair-steps";
import { cfDefaultOffer, type CfOffer } from "@/lib/creditfair-events";
import CreditFairCheck from "./CreditFairCheck";
import { CfShell, OfferTable, cfPost } from "./CreditFairDialogs";
import { cfChip, cfMarkSending, cfPatchPlan, cfRestoreStep, cfRunSend, type CfChipTone } from "./creditfair-ui";
import type { Doc, Loan } from "./loan-docs";

// The picked offer while Credit Fair still offers it, else none (the team picks again).
const offerIn = (p: CfPreview, id: string | null) => (id && p.offers.some((o) => o.id === id) ? id : null);

const CHIP: Record<CfChipTone, string> = {
  done: "bg-cc-tint text-cc-green",
  failed: "bg-red-50 text-red-700",
  busy: "bg-warn-tint text-warn-ink",
  muted: "bg-cc-wash text-cc-muted",
};

export default function CreditFairSend({ loan, mainAdmin, onClose, onLoanPatch, onCreated, onRow }: {
  loan: Loan; docs: Doc[]; mainAdmin: boolean;
  onClose: () => void;
  onLoanPatch: (patch: Record<string, unknown>) => void;
  onCreated: (applicationNo: string) => void;
  onRow?: (row: CfAppRow) => void;
}) {
  const [preview, setPreview] = useState<CfPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [offersBusy, setOffersBusy] = useState(false);
  // The loan was changed in the details card since the preview: Send reads it again first.
  const [stale, setStale] = useState(false);
  const post = cfPost(loan.id);

  // The plan as the latest reply says (a step's state, Credit Fair's words).
  const setPlan = (fn: (plan: CfPlanItem[]) => CfPlanItem[]) => setPreview((p) => (p ? { ...p, plan: fn(p.plan) } : p));
  const takeRow = (row: CfAppRow) => {
    setPreview((p) => (p ? { ...p, row, plan: cfPatchPlan(p.plan, row.steps) } : p));
    onRow?.(row);
  };

  async function load(): Promise<CfPreview | null> {
    setLoading(true);
    const r = await cfPost(loan.id, "Couldn't load.")("preview", {});
    setLoading(false);
    if (!r.ok) { setLoadError(r.error); setPreview(null); return null; }
    const p = r.data as CfPreview;
    setLoadError(null);
    setPreview(p);
    setStale(false);
    setOfferId((cur) => offerIn(p, cur) ?? offerIn(p, p.offerId));
    if (p.row) onRow?.(p.row);
    return p;
  }
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void load();
    // Once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Get Offers again (a click), when Credit Fair's offers couldn't be read.
  async function offersAgain() {
    if (offersBusy) return;
    setOffersBusy(true);
    const r = await post("offers", { fresh: true });
    setOffersBusy(false);
    if (!r.ok) { notify.error(r.error); return; }
    const offers: CfOffer[] = Array.isArray(r.data?.offers) ? r.data.offers : [];
    setPreview((p) => (p ? { ...p, offers, offersError: null } : p));
    setOfferId((cur) => cur ?? cfDefaultOffer(offers, loan.selected_tenure_years));
  }

  const missing = cfMissing(loan);
  const plan = preview?.plan ?? [];
  const createDone = plan.find((p) => p.kind === "create")?.state === "done";
  // Send waits for: every detail, Credit Fair's approval of the EPC, no other problem
  // (`current`: read since the last change), an offer until the application is made,
  // and a step to send (none while a Create has no clear answer or another send runs).
  const blocked = (p: CfPreview, offer: string | null, current: boolean) =>
    missing.length > 0 || !p.epcApproved || (current && p.problems.length > 0)
    || (!p.plan.some((i) => i.kind === "create" && i.state === "done") && !offer)
    || cfPlanBlock(p.plan) != null || cfToRun(p.plan).length === 0;

  async function send() {
    if (busy || !preview) return;
    setBusy(true);
    try {
      const p = stale ? await load() : preview;
      if (!p) return;
      const offer = offerIn(p, offerId);
      if (blocked(p, offer, true)) return;
      await cfRunSend(cfToRun(p.plan), offer, post, {
        onSending: (item) => setPlan((pl) => cfMarkSending(pl, item.key)),
        onReply: (reply) => takeRow(reply.row),
        onError: (item, message) => { setPlan((pl) => cfRestoreStep(pl, item)); notify.error(message); },
        onCreated,
      });
    } finally {
      setBusy(false);
    }
  }

  // The main admin clears a Create that got no clear answer, once Credit Fair confirms none was made.
  async function clearCreate() {
    if (busy) return;
    if (!(await askConfirm("Clear this step?\nDo it only after Credit Fair confirms no application was made."))) return;
    setBusy(true);
    const r = await post("clear", { step: "create" });
    setBusy(false);
    if (!r.ok) { notify.error(r.error); return; }
    if (r.data?.row) takeRow(r.data.row as CfAppRow);
  }

  const done = preview ? cfPlanDone(plan) : false;
  const off = busy || loading || !preview || blocked(preview, offerIn(preview, offerId), !stale);

  return (
    <CfShell title="Send to Credit Fair" pill={preview?.env === "uat"} wide busy={busy} onClose={onClose}
      footer={loadError && !preview ? (
        <HAction onClick={onClose}>Close</HAction>
      ) : (
        <>
          <HAction variant="outline" disabled={busy || loading} onClick={() => void load()}>Check again</HAction>
          {!done && (
            <HAction variant="primary" disabled={off} onClick={() => void send()}>{busy ? "Sending…" : "Send"}</HAction>
          )}
        </>
      )}>
      {loadError && !preview ? (
        <p className="text-[14px] text-red-700 py-2">{loadError}</p>
      ) : !preview ? (
        <p className="text-[13px] text-cc-muted py-2">Loading…</p>
      ) : (
        <div>
          {/* The route's problems (the EPC not approved by Credit Fair first; the details'
              own come only once nothing is missing), then what is missing, filled in place. */}
          {preview.problems.map((t) => <p key={t} className="text-[13px] font-medium text-red-700 pb-2">{t}</p>)}
          {missing.length > 0 && (
            <div className="pb-3">
              <CreditFairCheck loan={loan} canEdit onPatched={(patch) => { onLoanPatch(patch); setStale(true); }} />
            </div>
          )}

          {!createDone && (
            <Section title="Offer">
              {preview.offersError ? (
                <div className="flex items-center gap-3">
                  <p className="text-[13px] text-red-700">{preview.offersError}</p>
                  <HAction small variant="outline" disabled={offersBusy} onClick={() => void offersAgain()}>Check again</HAction>
                </div>
              ) : (
                <OfferTable offers={preview.offers} value={offerId} onChange={setOfferId} disabled={busy} />
              )}
            </Section>
          )}

          <Section title="Details" fold="closed">
            <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              {preview.sections.map((s) => (
                <StepBlock key={s.title} title={s.title}>
                  {s.rows.map(([k, v]) => <KV key={k} k={k} v={v} wrap />)}
                </StepBlock>
              ))}
            </div>
          </Section>

          <Section title="Steps">
            <ul className="divide-y divide-[#f1f5f3]">
              {plan.map((item) => {
                const chip = cfChip(item.state);
                const words = item.text ?? item.note;
                const clearable = mainAdmin && item.kind === "create" && (item.state === "unknown" || item.state === "failed");
                return (
                  <li key={item.key} className="py-2 flex items-start gap-3 text-[13px]">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-cc-ink truncate">{item.label}</div>
                      {words && (
                        <div className={["text-[12px] mt-0.5 break-words", item.state === "failed" || item.state === "unknown" ? "text-red-700" : "text-cc-muted"].join(" ")}>
                          {words}
                        </div>
                      )}
                    </div>
                    {clearable && <HAction small onClick={() => void clearCreate()} disabled={busy}>Clear</HAction>}
                    <span className={["shrink-0 text-[12px] font-semibold px-2 py-0.5 rounded-[6px]", CHIP[chip.tone]].join(" ")}>{chip.label}</span>
                  </li>
                );
              })}
            </ul>
          </Section>
        </div>
      )}
    </CfShell>
  );
}
