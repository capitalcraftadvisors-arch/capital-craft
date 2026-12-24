"use client";

// Loan application step tracker card.
//
// Reusable across all Steps 1-6. Renders:
//   - Application ID (display or fallback to short uuid)
//   - Customer/EPC name
//   - Created date
//   - "Step X of 6 · N% Complete" summary
//   - Horizontal visual tracker: circles with connecting lines,
//     current step highlighted in brand green.
//
// The 6 steps (indices 1-6):
//   1  Registration
//   2  KYC Verification
//   3  Personal Details
//   4  Employment & Income
//   5  Property & Loan
//   6  Review & Submit
//
// currentStep is 1-based. Steps below currentStep render as "done"
// (green), the currentStep renders as "active" (green ring + fill),
// steps above render as "pending" (grey).
//
// With `onStep`, every other step up to `reached` (the furthest step the
// application has got to; default currentStep) is a button that opens it: the
// page saves first, then moves (pointers 23/12/2026). Later steps stay plain.

import { fmtDate } from "@/lib/dates";

type Props = {
  applicationId: string;
  displayId?: string | null;
  name: string;
  createdAt?: string | Date | null;
  currentStep: number;
  totalSteps?: number;
  /** A step was picked (the page saves, then opens it). */
  onStep?: (n: number) => void;
  /** The furthest step the application has reached (steps after it stay plain). */
  reached?: number;
};

const STEP_LABELS = [
  "Registration",
  "KYC Verification",
  "Personal Details",
  "Employment & Income",
  "Loan",
  "Review & Submit",
];

export default function LoanAppStepTracker({
  applicationId,
  displayId,
  name,
  createdAt,
  currentStep,
  totalSteps = 6,
  onStep,
  reached,
}: Props) {
  const total = Math.max(1, totalSteps);
  const clamped = Math.min(Math.max(currentStep, 1), total);
  const pct = Math.round(((clamped - 1) / total) * 100);
  const shownId = displayId || applicationId.slice(0, 8);
  const createdLabel = createdAt
    ? fmtDate(createdAt)
    : null;

  return (
    <div className="rounded-card border border-line bg-white p-5 sm:p-6">
      {/* Top row — meta */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-text-muted font-semibold">Application</p>
          <p className="font-mono text-[13px] font-semibold text-text truncate">{shownId}</p>
        </div>
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-text-muted font-semibold">Customer</p>
          <p className="text-[14px] font-semibold text-text truncate">{name || "—"}</p>
        </div>
        {createdLabel && (
          <div>
            <p className="text-[11px] uppercase tracking-wide text-text-muted font-semibold">Created</p>
            <p className="text-[13px] text-text">{createdLabel}</p>
          </div>
        )}
        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wide text-text-muted font-semibold">Progress</p>
          <p className="text-[14px] font-semibold text-cc-green">
            Step {clamped} of {total} · {pct}% Complete
          </p>
        </div>
      </div>

      {/* Divider */}
      <div className="mt-5 mb-5 h-px bg-line" />

      {/* Tracker row. The connector is drawn behind, from the circle to the
          next step, so a step's button holds just its circle and label. */}
      <ol className="flex items-start gap-1">
        {Array.from({ length: total }, (_, i) => {
          const stepNum = i + 1;
          const state: "done" | "active" | "pending" =
            stepNum < clamped ? "done" :
            stepNum === clamped ? "active" : "pending";
          const label = STEP_LABELS[i] ?? `Step ${stepNum}`;
          const clickable = !!onStep && stepNum !== clamped && stepNum <= (reached ?? clamped);
          const body = (
            <>
              <StepCircle state={state} num={stepNum} />
              <span
                className={[
                  "block mt-1.5 text-[11px] leading-tight",
                  state === "active" ? "text-cc-ink font-semibold" :
                  state === "done"   ? "text-cc-green" :
                                       "text-text-muted",
                  clickable ? "group-hover:underline" : "",
                ].join(" ")}
              >
                {label}
              </span>
            </>
          );
          return (
            <li key={stepNum} className="flex-1 min-w-0 relative" aria-current={stepNum === clamped ? "step" : undefined}>
              {stepNum < total && <ConnectorLine done={state === "done"} />}
              {clickable ? (
                <button
                  type="button"
                  onClick={() => onStep?.(stepNum)}
                  aria-label={`Go to ${label}`}
                  className="group w-full flex flex-col items-start text-left rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-cc-green/40"
                >
                  {body}
                </button>
              ) : (
                <div className="flex flex-col items-start">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function StepCircle({ state, num }: { state: "done" | "active" | "pending"; num: number }) {
  const base = "w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-bold border-2 shrink-0";
  if (state === "done") {
    return (
      <span className={base + " bg-cc-green border-cc-green text-white"}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </span>
    );
  }
  if (state === "active") {
    return (
      <span className={base + " bg-white border-cc-green text-cc-ink ring-4 ring-cc-wash"}>
        {num}
      </span>
    );
  }
  return (
    <span className={base + " bg-white border-line text-text-muted"}>
      {num}
    </span>
  );
}

// From the circle's right edge (its 28px + the old 8px gap) to the next step, at the circle's middle.
function ConnectorLine({ done }: { done: boolean }) {
  return (
    <span
      className={[
        "absolute left-9 right-0 top-[13px] h-0.5 rounded-full pointer-events-none",
        done ? "bg-cc-green" : "bg-line",
      ].join(" ")}
      aria-hidden
    />
  );
}
