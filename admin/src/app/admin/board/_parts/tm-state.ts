// Task Manager — the screen state kept for this browser tab (view, tabs, filters, search, last case opened).

import { getBusiness } from "@/lib/auth";
import type { CaseSource } from "@/lib/ops-board";
import { TRACK_STAGES, type TrackStage } from "@/lib/stage-docs";

/** My Day's four tabs (the user, 12/12/2026): Robo · Tracking · Service Calls · Tasks. */
export type MyDayTab = "robo" | "tracking" | "calls" | "tasks";
const MY_DAY_TABS: readonly MyDayTab[] = ["robo", "tracking", "calls", "tasks"];
/** Tasks' two sub-tabs: Act today · Need your attention. */
export type TasksSub = "today" | "attention";

// The Task Manager's screen, kept for this browser tab (sessionStorage — no
// request): coming Back from a case returns to the same view, tabs, filters and
// search, with the case last opened scrolled to and blinking. mtab / tstage / tsub /
// tmember / src / owner are My Day's (tfocus / cfocus: the file / EPC to blink once);
// boardSrc / boardOwner / quick are the board view's own.
type TmState = {
  view?: "myday" | "board"; mtab?: MyDayTab; tstage?: TrackStage; tfocus?: string; cfocus?: string; tsub?: TasksSub; tmember?: string;
  src?: CaseSource; stage?: string; colour?: "all" | "red" | "yellow" | "green"; owner?: string; q?: string; last?: string;
  boardSrc?: "all" | CaseSource; boardOwner?: string; quick?: "none" | "myoverdue" | "unassigned" | "breaches";
};
const tmKey = () => `cc_tm_state:${getBusiness()?.id ?? ""}`;
export function tmState(): TmState {
  try {
    const s = JSON.parse(sessionStorage.getItem(tmKey()) || "{}") as TmState;
    // A tab kept from before (or none) opens on Robo; a stage or sub-tab no longer there is dropped.
    return {
      ...s,
      mtab: MY_DAY_TABS.includes(s.mtab as MyDayTab) ? s.mtab : "robo",
      tstage: TRACK_STAGES.some((t) => t.key === s.tstage) ? s.tstage : undefined,
      tsub: s.tsub === "today" || s.tsub === "attention" ? s.tsub : undefined,
    };
  } catch { return {}; }
}
export function saveTm(patch: Partial<TmState>) {
  try { sessionStorage.setItem(tmKey(), JSON.stringify({ ...tmState(), ...patch })); } catch { /* storage blocked */ }
}
