"use client";

// The step bar — circles joined by lines, a short label under each — shared by the
// Partner Portal's Loan case tracking (tone "navy": done / current / next) and My Day →
// Tracking's document bar for the Capital Craft team (tone "teal", the user, 12/12/2026):
// in, received by hand (click a missing one), not available, missing; optional dashed.

export type TrackerState = "done" | "current" | "todo" | "hand" | "warn";
export type TrackerStep = {
  key: string; label: string; short?: string; state: TrackerState;
  optional?: boolean;
  /** Set = the circle is a button (e.g. tick / untick "received by hand"). */
  onToggle?: () => void;
};
type Tone = "navy" | "teal";

const WORD: Record<Tone, Record<TrackerState, string>> = {
  navy: { done: "Done", current: "Current", todo: "Next", hand: "Received by hand", warn: "Not available" },
  teal: { done: "In", current: "Current", todo: "Missing", hand: "Received by hand", warn: "Not available" },
};
const isIn = (s: TrackerState) => s === "done" || s === "hand";

/** Navy = the portal's 12px dot, exactly as it was; teal = 18px with a mark inside. */
function circleClass(tone: Tone, s: TrackerState, optional: boolean, toggle: boolean): string {
  if (tone === "navy") {
    return "w-3 h-3 rounded-full shrink-0 " + (isIn(s) ? "bg-cc-green"
      : s === "current" ? "bg-white ring-2 ring-navy"
      : s === "warn" ? "bg-white ring-2 ring-amber-500"
      : "bg-line");
  }
  const look = s === "done" ? "bg-cc-green border-cc-green text-white" + (optional ? " bg-clip-padding" : "")
    : s === "hand" ? "bg-white border-teal-700 text-teal-700" + (toggle ? " hover:bg-teal-50" : "")
    : s === "warn" ? "bg-white border-amber-500 text-amber-700"
    : s === "current" ? "bg-white border-navy"
    : "bg-white border-cc-blank" + (toggle ? " hover:border-teal-700" : "");
  return ["w-[18px] h-[18px] rounded-full shrink-0 border-2 flex items-center justify-center", look, optional ? "border-dashed" : ""].join(" ");
}

function Mark({ s }: { s: TrackerState }) {
  if (isIn(s)) {
    return (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  return s === "warn" ? <span aria-hidden className="text-[11px] font-bold leading-none">!</span> : null;
}

export default function StepTracker({ steps, tone = "navy", labels = "below", ariaLabel, disabled = false, className }: {
  steps: TrackerStep[]; tone?: Tone; labels?: "below" | "none"; ariaLabel: string; disabled?: boolean; className?: string;
}): JSX.Element {
  const teal = tone === "teal";
  const list = (
    <ol className="flex items-start">
      {steps.map((st, i) => {
        const last = i === steps.length - 1;
        const toggle = disabled ? undefined : st.onToggle;
        const name = `${st.label}: ${WORD[tone][st.state]}${st.optional ? ", optional" : ""}`;
        const look = circleClass(tone, st.state, !!st.optional && teal, !!toggle);
        const circle = toggle ? (
          <button type="button" onClick={(e) => { e.stopPropagation(); toggle(); }}
            aria-label={name} aria-pressed={st.state === "hand" || st.state === "todo" ? st.state === "hand" : undefined}
            title={teal ? name : undefined}
            className={[look, "relative cursor-pointer outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
              "before:absolute before:rounded-full motion-safe:transition-colors",
              teal ? "focus-visible:outline-teal-700 before:-inset-[7px] max-sm:before:-inset-[13px]"
                : "focus-visible:outline-navy before:-inset-[10px] max-sm:before:-inset-4"].join(" ")}>
            {teal && <Mark s={st.state} />}
          </button>
        ) : (
          <span aria-hidden title={teal ? name : undefined} className={look}>{teal && <Mark s={st.state} />}</span>
        );
        const labelTone = teal
          ? (st.optional ? "text-text-muted" : st.state === "warn" ? "text-amber-700" : "text-text-mid")
          : (isIn(st.state) || st.state === "current" ? "text-text-mid" : "text-text-muted");
        return (
          <li key={st.key} className={"flex flex-col items-center " + (teal
            ? (last ? "shrink-0 max-w-[72px]" : "flex-1 min-w-[40px] max-sm:min-w-[48px]")
            : "min-w-0 " + (last ? "" : "flex-1"))}>
            <div className="w-full flex items-center">
              {circle}
              {!last && <span aria-hidden className={"h-0.5 flex-1 mx-1 rounded-full " + (isIn(st.state) && isIn(steps[i + 1].state) ? "bg-cc-green" : "bg-line")} />}
            </div>
            {labels === "below" && (
              <span aria-hidden title={teal ? st.label : undefined}
                className={[teal ? "self-start max-w-full mt-1.5 text-[10.5px] leading-tight truncate" : "self-start mt-1 text-[10.5px] whitespace-nowrap", labelTone].join(" ")}>
                {st.short ?? st.label}
              </span>
            )}
            {!toggle && <span className="sr-only">{name}</span>}
          </li>
        );
      })}
    </ol>
  );
  return (
    <div role="group" aria-label={ariaLabel} className={className}>
      {teal ? <div className="overflow-x-auto -m-2 p-2 max-sm:-m-3.5 max-sm:p-3.5">{list}</div> : list}
    </div>
  );
}
