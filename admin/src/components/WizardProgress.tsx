"use client";

// The onboarding steps (lib/auth ONBOARDING_STEPS) + Review.
//   variant "rail" — the navy side panel on a computer: one step per line.
//   variant "bar"  — a phone: dots on one line, only the current step's name.
// A step already reached opens with a click.

import Link from "next/link";
import { ONBOARDING_STEPS } from "@/lib/auth";

const STEPS = [...ONBOARDING_STEPS, "Review"].map((label, i) => ({
  n: i + 1,
  label,
  href: i < ONBOARDING_STEPS.length ? `/onboarding/step-${i + 1}` : "/onboarding/review",
}));

/** The step number a wizard page is (1–4, Review = 5); 0 for anything else. */
export function stepOfPath(path: string | null): number {
  if (path === "/onboarding/review") return STEPS.length;
  const m = /^\/onboarding\/step-(\d+)$/.exec(path ?? "");
  return m ? Number(m[1]) : 0;
}

export default function WizardProgress({ current, reached, variant = "bar" }: {
  /** The page's step. */
  current: number;
  /** The furthest step the EPC has got to (epc_business.current_step). */
  reached: number;
  variant?: "rail" | "bar";
}) {
  const rail = variant === "rail";
  return (
    <ol className={rail ? "flex flex-col gap-1" : "flex items-center"} aria-label="Onboarding steps">
      {STEPS.map((s, i) => {
        const active = current === s.n;
        const done = !active && reached > s.n;
        const open = !active && reached >= s.n;
        const last = i === STEPS.length - 1;
        const dot = (
          <span
            className={[
              "w-7 h-7 shrink-0 rounded-full grid place-items-center text-[12px] font-bold transition-colors duration-250",
              done ? "bg-green text-white"
                : active ? (rail ? "bg-white text-navy-ink" : "bg-navy text-white")
                : rail ? "border border-white/30 text-white/60" : "bg-line-soft text-text-muted",
            ].join(" ")}
          >
            {done ? "✓" : s.n}
          </span>
        );
        const name = (
          <span
            className={[
              "text-[13.5px] whitespace-nowrap",
              rail
                ? active ? "text-white font-semibold" : done ? "text-white/85 font-medium" : "text-white/55 font-medium"
                : active ? "text-text font-semibold ml-2" : "hidden",
            ].join(" ")}
          >
            {s.label}
          </span>
        );
        const body = rail ? (
          <>{dot}<span className="ml-3">{name}</span></>
        ) : (
          <>{dot}{name}</>
        );
        const cls = rail
          ? ["flex items-center rounded-xl px-2.5 py-2", active ? "bg-white/10" : open ? "hover:bg-white/10" : ""].join(" ")
          : "flex items-center";
        return (
          <li key={s.n} aria-current={active ? "step" : undefined} className={rail ? "" : "flex items-center min-w-0 " + (last ? "" : "flex-1")}>
            {open ? <Link href={s.href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>}
            {!rail && !last && (
              <span className={"mx-2 h-0.5 flex-1 rounded-full " + (reached > s.n ? "bg-green" : "bg-line-soft")} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
