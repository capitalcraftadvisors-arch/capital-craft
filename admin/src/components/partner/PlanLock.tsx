"use client";

// A feature outside the EPC's plan (lib/subscription planLocked — for now the demo
// EPC only): a locked tab shows <PlanLockedPanel/>, a locked button opens the same
// in a pop-up (showPlanLock). Both say to contact the Capital Craft team and offer
// Call / WhatsApp to the relationship managers. <PlanLockHost/> sits once in PartnerShell.

import { useEffect, useState } from "react";
import Modal from "@/components/ui/Modal";
import { RMS } from "@/app/dashboard/_parts/rows";
import { waTel, waUrl } from "@/lib/wa-link";
import { PLAN_LOCKED_MSG } from "@/lib/subscription";

let show: ((what: string | null) => void) | null = null;

/** Opens the pop-up for a locked feature (its name, e.g. "WhatsApp"). */
export function showPlanLock(what: string): void {
  show?.(what);
}

const LockIcon = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

const BTN = "inline-flex items-center h-9 px-3.5 rounded-lg text-[13px] font-semibold";

/** The lock, the message and the team's contacts. */
function LockBody({ what, titleId }: { what: string; titleId: string }) {
  const text = `Hi, I'd like to unlock ${what} on my Capital Craft partner portal.`;
  return (
    <>
      <div className="mx-auto w-12 h-12 rounded-full bg-navy-tint text-navy grid place-items-center">{LockIcon}</div>
      <h2 id={titleId} className="mt-3 font-display text-[19px] font-bold text-navy-ink">{what} is locked</h2>
      <p className="mt-1 text-[14px] text-text-mid">{PLAN_LOCKED_MSG}</p>
      <ul className="mt-4 space-y-2 text-left">
        {RMS.map((r) => (
          <li key={r.phone} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-3.5 py-2.5">
            <span className="text-[14px] font-semibold text-text">{r.name}</span>
            <span className="flex items-center gap-2">
              <a href={`tel:+${r.phone}`} className={`${BTN} border border-line text-navy hover:bg-navy-soft`}>Call</a>
              <a href={waUrl(waTel(r.phone), text)} target="_blank" rel="noopener noreferrer" className={`${BTN} bg-whatsapp text-white hover:brightness-110`}>WhatsApp</a>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A locked tab's page. */
export function PlanLockedPanel({ what }: { what: string }) {
  return (
    <section aria-labelledby="plan-locked-title" className="max-w-md mx-auto mt-4 rounded-2xl border border-line bg-white p-7 text-center shadow-sm">
      <LockBody what={what} titleId="plan-locked-title" />
    </section>
  );
}

/** Mounted once (PartnerShell): shows the pop-up showPlanLock asks for. */
export function PlanLockHost() {
  const [what, setWhat] = useState<string | null>(null);
  useEffect(() => {
    show = setWhat;
    return () => { if (show === setWhat) show = null; };
  }, []);
  if (!what) return null;
  return (
    <Modal onClose={() => setWhat(null)} closeOnEscape aria-labelledby="plan-lock-title"
      className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 text-center">
      <LockBody what={what} titleId="plan-lock-title" />
      <button type="button" onClick={() => setWhat(null)} className="mt-5 h-10 px-5 rounded-xl border border-line text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">
        Close
      </button>
    </Modal>
  );
}
