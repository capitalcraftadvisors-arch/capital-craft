"use client";

// One onboarding page: the title, the form, and a bottom bar (← Back · Skip ·
// Save & continue) that stays in view. The logo and the steps are the layout's.

import { ReactNode } from "react";
import { useRouter } from "next/navigation";

type Props = {
  title: string;
  subtitle?: ReactNode;
  /** Where ← goes; omitted → no back link. */
  back?: { href: string; label?: string };
  /** Right side of the bottom bar. */
  actions: ReactNode;
  children: ReactNode;
};

export default function StepShell({ title, subtitle, back, actions, children }: Props) {
  const router = useRouter();
  return (
    <>
      <div className="mb-5">
        <h1 className="font-display text-[22px] sm:text-[26px] font-bold leading-tight text-navy-ink">{title}</h1>
        {subtitle && <p className="text-[14px] text-text-mid mt-1">{subtitle}</p>}
      </div>

      <div className="flex-1">{children}</div>

      <div className="sticky bottom-0 z-10 mt-6 -mx-4 sm:-mx-6 lg:-mx-10 px-4 sm:px-6 lg:px-10 py-3 bg-white/90 backdrop-blur border-t border-line flex items-center justify-between gap-3">
        {back ? (
          <button
            type="button"
            onClick={() => router.push(back.href)}
            className="inline-flex items-center gap-1 text-[14px] font-medium text-text-mid hover:text-text"
          >
            <span aria-hidden>←</span> {back.label ?? "Back"}
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2 sm:gap-3">{actions}</div>
      </div>
    </>
  );
}

/** Card padding shared by every onboarding step. */
export const STEP_CARD = "p-5 sm:p-6";

/** current_step to save when leaving step `n`: the next one, never back (a return to
 *  an earlier step keeps the steps after it done). */
export function nextStep(current: number | null | undefined, n: number): number {
  return Math.max(current || 1, n + 1);
}
