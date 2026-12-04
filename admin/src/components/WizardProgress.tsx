"use client";

// The onboarding steps (lib/auth ONBOARDING_STEPS) + Review, in one line across
// the top: numbered circles joined by lines, done ones ticked green, the current
// one in navy. On a phone the names hide and "Step n of N · name" shows below.
// A step already reached opens with a click.

import Link from "next/link";
import { ONBOARDING_STEPS } from "@/lib/auth";

const STEPS = [...ONBOARDING_STEPS, "Review"].map((label, i) => ({
  n: i + 1,
  label,
  href: i < ONBOARDING_STEPS.length ? `/onboarding/step-${i + 1}` : "/onboarding/review",
}));

/** The step number a wizard page is (1–5, Review = 6); 0 for anything else. */
export function stepOfPath(path: string | null): number {
  if (path === "/onboarding/review") return STEPS.length;
  const m = /^\/onboarding\/step-(\d+)$/.exec(path ?? "");
  return m ? Number(m[1]) : 0;
}

export default function WizardProgress({ current, reached }: {
  /** The page's step. */
  current: number;
  /** The furthest step the EPC has got to (epc_business.current_step). */
  reached: number;
}) {
  const now = STEPS.find((s) => s.n === current);
  return (
    <div>
      <ol className="flex items-start" aria-label="Onboarding steps">
        {STEPS.map((s, i) => {
          const active = current === s.n;
          const done = !active && reached > s.n;
          const open = !active && reached >= s.n;
          const last = i === STEPS.length - 1;
          const body = (
            <>
              <span
                className={[
                  "w-9 h-9 shrink-0 rounded-full grid place-items-center text-[13px] font-bold transition-colors duration-250",
                  done ? "bg-green text-white"
                    : active ? "bg-navy text-white ring-4 ring-navy-tint"
                    : "bg-white text-text-muted border-2 border-line",
                ].join(" ")}
              >
                {done ? "✓" : s.n}
              </span>
              <span className={["hidden md:block mt-2 text-[12.5px] whitespace-nowrap", active ? "text-navy-ink font-semibold" : done ? "text-text font-medium" : "text-text-muted font-medium"].join(" ")}>
                {s.label}
              </span>
            </>
          );
          return (
            <li key={s.n} aria-current={active ? "step" : undefined} className={"flex items-start min-w-0 " + (last ? "" : "flex-1")}>
              {open
                ? <Link href={s.href} className="flex flex-col items-center rounded-lg hover:opacity-80">{body}</Link>
                : <div className="flex flex-col items-center">{body}</div>}
              {!last && <span className={"mt-[17px] mx-2 h-0.5 flex-1 rounded-full " + (reached > s.n ? "bg-green" : "bg-line")} />}
            </li>
          );
        })}
      </ol>
      {now && (
        <p className="md:hidden mt-2.5 text-[13px] font-semibold text-navy-ink">
          Step {now.n} of {STEPS.length} · {now.label}
        </p>
      )}
    </div>
  );
}
