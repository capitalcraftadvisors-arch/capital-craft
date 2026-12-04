"use client";

// A feature outside the EPC's plan (lib/subscription planLocked — for now the demo
// EPC only): a locked tab shows <PlanLockedPanel/>, a locked button opens the same
// in a pop-up (showPlanLock). Both say to contact the Capital Craft team and offer
// Call / WhatsApp to the Capital Craft admin. <PlanLockHost/> sits once in PartnerShell.
// It also shows "Profile under review" when "Apply for loan" is pressed before the
// EPC is approved (showLoanReview).

import { useEffect, useState } from "react";
import Modal from "@/components/ui/Modal";
import { CC_ADMIN } from "@/app/dashboard/_parts/rows";
import { waTel, waUrl } from "@/lib/wa-link";
import { PLAN_LOCKED_MSG } from "@/lib/subscription";
import { LOAN_LOCKED_MSG, LOAN_REVIEW_TITLE } from "@/lib/auth";

type Shown = { kind: "plan"; what: string } | { kind: "review" };
let show: ((s: Shown | null) => void) | null = null;

/** Opens the pop-up for a locked feature (its name, e.g. "WhatsApp"). */
export function showPlanLock(what: string): void {
  show?.({ kind: "plan", what });
}

/** "Apply for loan" before the EPC is approved. */
export function showLoanReview(): void {
  show?.({ kind: "review" });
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
        {[CC_ADMIN].map((r) => (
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
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    show = setShown;
    return () => { if (show === setShown) show = null; };
  }, []);
  if (!shown) return null;
  const close = () => setShown(null);
  if (shown.kind === "review") {
    return (
      <Modal onClose={close} closeOnEscape aria-labelledby="loan-review-title" aria-describedby="loan-review-text"
        className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 sm:p-7 text-center">
        <div className="mx-auto w-12 h-12 rounded-full bg-navy-tint text-navy grid place-items-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
          </svg>
        </div>
        <h2 id="loan-review-title" className="mt-3 font-display text-[19px] font-bold text-navy-ink">{LOAN_REVIEW_TITLE}</h2>
        <p id="loan-review-text" className="mt-2 text-[14px] text-text-mid">{LOAN_LOCKED_MSG}</p>
        <button type="button" onClick={close} autoFocus className="mt-5 h-10 px-6 rounded-xl bg-navy text-white text-[13.5px] font-semibold hover:bg-navy-hover">
          OK
        </button>
      </Modal>
    );
  }
  return (
    <Modal onClose={close} closeOnEscape aria-labelledby="plan-lock-title"
      className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 text-center">
      <LockBody what={shown.what} titleId="plan-lock-title" />
      <button type="button" onClick={close} className="mt-5 h-10 px-5 rounded-xl border border-line text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">
        Close
      </button>
    </Modal>
  );
}
