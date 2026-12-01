"use client";

// A portal action that isn't open yet — "Apply for loan" before the EPC is
// approved (lib/auth loanLocked): shown greyed with a lock, the reason on hover.
// aria-disabled (not disabled) so the hover text still shows and it stays focusable.

import { I } from "@/components/view/ViewKit";
import { LOAN_LOCKED_MSG } from "@/lib/auth";

export const LOCKED_PILL =
  "inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-line bg-white text-text-muted text-[13.5px] font-semibold";

export default function LockedAction({ label, why = LOAN_LOCKED_MSG, className = LOCKED_PILL, onClick }: {
  label: string;
  why?: string;
  className?: string;
  /** e.g. the plan's pop-up (components/partner/PlanLock). */
  onClick?: () => void;
}) {
  return (
    <button type="button" aria-disabled="true" title={why} aria-label={`${label}. ${why}`}
      onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined}
      className={`${className} cursor-not-allowed select-none`}>
      <span aria-hidden className="inline-flex">{I.lock}</span>
      {label}
    </button>
  );
}
