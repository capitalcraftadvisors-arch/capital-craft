"use client";

// "New quotation" — pick the template:
//   Simple  — Capital Craft's standard quotation (the saved, editable Quotations)
//   Custom  — the EPC's own company format, made by CC from a sample the EPC
//             uploads (0122): free for 3 months once ready, then locked until CC
//             switches it on (lib/custom-template).
// prefill (from a lead): the customer and size the picked template opens with.
//
// Flow v3 (Sustera, the gozerobils builder — 19/12/2026): the template is asked
// every time, then "From e-bill" (BillToQuote reads the bill) or "Fill details";
// fromBill (Quotations' "From e-bill") goes from the template straight to the bill.
// Custom opens the customer form: in place through onCustom (on Quotations), else
// on Quotations (lib/customer-quotes customerFormHref) with the details handed over.

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NAVY } from "@/components/partner/PartnerShell";
import FileUpload from "@/components/FileUpload";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import SuccessTick from "@/components/ui/SuccessTick";
import BillToQuote from "@/components/partner/BillToQuote";
import { showPlanLock } from "@/components/partner/PlanLock";
import { notify } from "@/lib/notify";
import { getBusiness } from "@/lib/auth";
import { canManageOrg } from "@/lib/epc-roles";
import { customState } from "@/lib/custom-template";
import { customLockedMsg, planLocked } from "@/lib/subscription";
import { markCustomTemplateSeen } from "@/components/partner/CustomTemplateBanner";
import { isFlowV3, type QuoteTemplate } from "@/lib/quotation-template";
import { handQuotePrefill, type QuotePrefill } from "@/lib/quote-prefill";
import { customerFormHref } from "@/lib/customer-quotes";
import { leadQuoted, wonMoveText } from "@/lib/leads";
import type { QuoteRow } from "@/lib/quotes";

type Template = "simple" | "custom";

export default function NewQuoteChooser({ segment, tpl, prefill = null, fromBill = false, onCustom, onClose }: {
  segment: "residential" | "commercial";
  tpl: QuoteTemplate | null;
  prefill?: QuotePrefill | null;
  fromBill?: boolean;                             // flow v3: the template, then the bill
  onCustom?: (p: QuotePrefill | null) => void;    // flow v3 on Quotations: the customer form opens in place
  onClose: () => void;
}) {
  const router = useRouter();
  const me = getBusiness();
  const v3 = isFlowV3(tpl); // the gozerobils builder never locks
  const state = tpl ? (v3 ? "ready" : customState(tpl)) : null;
  const [samples, setSamples] = useState(0); // the sample quotations uploaded (no template yet)
  const told = useRef(false);                // "request sent" said once per opening
  const titleId = useId();
  const [template, setTemplate] = useState<Template | null>(null); // flow v3: picked
  const [bill, setBill] = useState(false);                         // flow v3: reading the bill
  const [moved, setMoved] = useState<{ name: string; href: string } | null>(null);
  const go = (href: string) => { if (prefill) handQuotePrefill(prefill); router.push(href); };
  const simpleHref = `/dashboard/quotes/new?segment=${segment}`;

  // Flow v3: the customer form, with the details from the lead or the bill.
  const custom = (p: QuotePrefill | null) => {
    if (onCustom) { onCustom(p); return; }
    if (p) handQuotePrefill(p);
    router.push(customerFormHref());
  };
  const pick = (t: Template) => { setTemplate(t); if (fromBill) setBill(true); };
  const fill = () => (template === "custom" ? custom(prefill) : go(simpleHref));
  const readBill = () => (planLocked(me, "bill_photo") ? showPlanLock("Quotation from bill photo") : setBill(true));
  // A Simple quotation from the bill is saved: a Quotation won lead's move is said first, then its editor opens.
  const created = (r: QuoteRow) => {
    const href = `/dashboard/quotes/${r.id}`;
    if (prefill?.lead_id) leadQuoted(prefill.lead_id);
    if (!prefill?.lead_won) { router.push(href); return; }
    setMoved({ name: r.customer_name, href });
  };

  if (moved) return <LeadMoved name={moved.name} onClose={() => router.push(moved.href)} />;
  if (bill && template) {
    return <BillToQuote tpl={tpl} template={template} prefill={prefill} onCustom={custom} onCreated={created} onClose={onClose} />;
  }

  const tile = "flex-1 min-w-[240px] rounded-2xl border border-line bg-white p-5 flex flex-col gap-3";
  const primary = "self-start px-4 py-2.5 rounded-xl text-white text-[13.5px] font-semibold";
  const note = "text-[13px] leading-relaxed";
  const way = "flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-line bg-white py-9 text-[14px] font-semibold text-cc-ink hover:border-navy hover:bg-[#f7f9fd]";
  const icon = { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: NAVY, strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  // The sample is with CC: the request is sent, the template is being made.
  const sent = (
    <div role="status" className="rounded-xl bg-cc-tint px-3.5 py-3">
      <p className="flex items-center gap-2 text-[14px] font-semibold text-cc-green"><SuccessTick size={18} />Request sent</p>
      <p className={note + " text-cc-ink mt-1"}>We&apos;re making your custom template. We&apos;ll let you know when it&apos;s ready.</p>
    </div>
  );

  return (
    <Modal onClose={onClose} closeOnEscape overlayClassName="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4" className="w-full max-w-[720px] bg-bg-soft rounded-2xl shadow-xl p-5 sm:p-6 max-h-[90vh] overflow-y-auto" aria-labelledby={titleId}>
      <div className="flex items-center justify-between mb-4">
        <h2 id={titleId} className="font-display text-[20px] font-bold text-cc-ink">{v3 ? "New quotation" : `New ${segment} quotation`}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 grid place-items-center rounded-lg text-text-muted hover:bg-white">✕</button>
      </div>

      {template ? (
        // Flow v3, step 2: where the customer's details come from.
        <>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={readBill} className={way}>
              <svg {...icon}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M8 13h8M8 17h5" /></svg>
              From e-bill
            </button>
            <button type="button" onClick={fill} className={way}>
              <svg {...icon}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
              Fill details
            </button>
          </div>
          <button type="button" onClick={() => setTemplate(null)} className="mt-4 text-[13px] font-semibold text-navy hover:underline">← Back</button>
        </>
      ) : (
        <div className="flex gap-4 flex-wrap">
          <div className={tile}>
            <div>
              <div className="text-[16px] font-bold text-cc-ink">Simple template</div>
              <div className="text-[13px] text-text-muted mt-0.5">Capital Craft standard quotation</div>
            </div>
            <button type="button" onClick={() => (v3 ? pick("simple") : go(simpleHref))}
              className={primary + " mt-auto"} style={{ background: NAVY }}>
              Make quotation
            </button>
          </div>

          <div className={tile}>
            <div>
              <div className="text-[16px] font-bold text-cc-ink">Custom template</div>
              <div className="text-[13px] text-text-muted mt-0.5">Your company&apos;s own quotation format</div>
            </div>

            {state === "ready" && tpl ? (
              <button type="button" onClick={() => { if (v3) { pick("custom"); return; } markCustomTemplateSeen(tpl); go(`/dashboard/quotation?segment=${segment}`); }}
                className={primary + " mt-auto"} style={{ background: NAVY }}>
                Make quotation
              </button>
            ) : state === "locked" ? (
              <p className={note + " text-warn-ink bg-warn-wash border border-warn-line rounded-xl px-3 py-2.5"}>🔒 {customLockedMsg()}</p>
            ) : state === "making" ? (
              sent
            ) : canManageOrg(me) ? (
              <>
                {samples > 0 ? sent : <p className={note + " text-cc-ink"}>Upload a sample of your company&apos;s quotation. We&apos;ll make your custom template from it.</p>}
                <FileUpload table="epc_documents" category="custom_quote_sample" businessId={me?.id} uploadedBy="epc"
                  maxFiles={3} uploadHint="PDF or photo" onCountChange={setSamples}
                  onUploaded={() => { if (!told.current) { told.current = true; notify.success("Custom quotation request sent"); } }} />
              </>
            ) : (
              <p className={note + " text-text-muted"}>Ask your company owner to upload a sample quotation.</p>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Flow v3: a quotation made from a Quotation won lead is saved: the lead moves to Quotations in 5 minutes (0168). */
export function LeadMoved({ name, onClose }: { name: string; onClose: () => void }) {
  const titleId = useId();
  return (
    <Modal onClose={onClose} closeOnEscape overlayClassName={OVERLAY.softTop} className="w-full max-w-[400px] bg-white rounded-2xl shadow-xl p-6 text-center" aria-labelledby={titleId}>
      <div className="flex justify-center"><SuccessTick size={44} /></div>
      <p id={titleId} className="mt-4 text-[15px] font-semibold text-cc-ink leading-snug">{wonMoveText(name)}</p>
      <button type="button" onClick={onClose} autoFocus className="mt-5 px-6 py-2.5 rounded-xl text-white text-[13.5px] font-semibold" style={{ background: NAVY }}>OK</button>
    </Modal>
  );
}
