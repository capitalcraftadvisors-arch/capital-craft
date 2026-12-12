"use client";

// My Day's day (lib/track-day) as React state, shared by the Robo and Tracking tabs:
// the loan files per stage with their document bars and Done, and the EPC service
// calls (lib/epc-calls). One instance for the signed-in member, held by the page; a
// second only while a Manager / the boss looks at someone else's day.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { OpsCase, TeamUser } from "@/lib/ops-board";
import {
  doneOf, loadMyDay, loadTheirDay, logEpcCalled, readDay, saveDone, setByHand,
  type DoneHow, type Pick,
} from "@/lib/track-day";
import { TRACK_STAGES, missingOf, stepsFor, toUploadOf, type TrackRow, type TrackStage, type TrackStep } from "@/lib/stage-docs";
import { buildCallDay, fetchCallBoard, newEpcIds, withCall, type CallBoard, type CallEpc, type CallTask, type EpcCall } from "@/lib/epc-calls";
import { notify } from "@/lib/notify";

export type Touch = { contacted?: boolean; followUp?: string | null };

/** One loan file on the day. */
export type LoanTask = {
  pick: Pick; c: OpsCase | null; row: TrackRow | null; stage: TrackStage;
  steps: TrackStep[];
  missing: number;   // required documents not in
  toUpload: number;  // received by hand, not uploaded yet
  done: DoneHow | null;
};
export type StageGroup = { key: TrackStage; label: string; tab: string; tasks: LoanTask[] };

export type TrackDay = {
  status: "loading" | "ready" | "failed";
  /** Whose day (null = none: the boss's own). */
  member: string | null;
  /** Someone else's day: looked at, not worked. */
  readOnly: boolean;
  stages: StageGroup[];      // all five, in chase order (empty ones included)
  loans: LoanTask[];
  loansDone: number;
  epcIds: string[];          // today's new EPCs, fixed for the day
  retry: () => void;
  toggleHand: (t: LoanTask, key: string) => Promise<void>;
  /** Called the EPC for the documents: stamped on the file, the file is done. */
  calledEpc: (t: LoanTask) => Promise<boolean>;
  /** The date the EPC promised the documents — the file rests until then. */
  promise: (t: LoanTask, date: string) => Promise<boolean>;
};

export function useTrackDay(o: {
  member: string | null; me: { id: string; role: string | null } | null;
  cases: OpsCase[]; users: TeamUser[]; casesReady: boolean; todayStr: string;
  onTouch: (c: OpsCase, t: Touch) => Promise<boolean>;
}): TrackDay {
  const { member, me, cases, users, casesReady, todayStr, onTouch } = o;
  const mine = !!me && member === me.id;
  const [day, setDay] = useState<{ picks: Pick[]; rows: Record<string, TrackRow> } | null>(null);
  const [status, setStatus] = useState<TrackDay["status"]>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!member || !me || !casesReady) return;
    let live = true;
    setStatus("loading");
    const load = mine
      ? loadMyDay({
          me, cases, users, today: todayStr,
          epcIds: async () => {
            const b = await fetchCallBoard();
            return b.callers.some((x) => x.id === me.id) ? newEpcIds(b, me.id, todayStr) : [];
          },
        })
      : loadTheirDay(member, todayStr);
    load.then((d) => { if (live) { setDay(d); setStatus("ready"); } })
      .catch(() => { if (live) setStatus("failed"); });
    return () => { live = false; };
    // The day is made once from the list as it was at the first open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member, me?.id, casesReady, todayStr, attempt]);

  // A tick in the other tab (Robo ↔ Tracking) or another window: take the kept copy.
  useEffect(() => {
    if (!member) return;
    const sync = () => { const d = readDay(member, todayStr); if (d) setDay(d); };
    const onTrack = (e: Event) => { if ((e as CustomEvent).detail?.member === member) sync(); };
    const onStorage = (e: StorageEvent) => { if (e.key === `cc_track:${member}:${todayStr}`) sync(); };
    window.addEventListener("cc-track", onTrack);
    window.addEventListener("storage", onStorage);
    return () => { window.removeEventListener("cc-track", onTrack); window.removeEventListener("storage", onStorage); };
  }, [member, todayStr]);

  const byId = useMemo(() => new Map(cases.filter((c) => c.source === "loan").map((c) => [c.id, c])), [cases]);
  const loans = useMemo<LoanTask[]>(() => (day?.picks ?? []).flatMap((p) => {
    if (!p.case_id || !p.stage) return [];
    const c = byId.get(p.case_id) ?? null;
    const row = day!.rows[p.case_id] ?? null;
    const steps = row ? stepsFor(p.stage, row, !!c?.onHold) : [];
    return [{
      pick: p, c, row, stage: p.stage, steps,
      missing: missingOf(steps).length, toUpload: toUploadOf(steps).length,
      // Until the list is in hand a missing file isn't "closed".
      done: casesReady ? doneOf(p, c, steps, todayStr) : p.done_how,
    }];
  }), [day, byId, todayStr, casesReady]);

  // The member's own day keeps each done mark once.
  useEffect(() => {
    if (!mine || !member) return;
    for (const t of loans) if (t.done && !t.pick.done_how) void saveDone(member, todayStr, t.pick, t.done);
  }, [loans, mine, member, todayStr]);

  const stages = useMemo<StageGroup[]>(() => TRACK_STAGES.map((s) => ({ ...s, tasks: loans.filter((t) => t.stage === s.key) })), [loans]);

  const toggleHand = useCallback(async (t: LoanTask, key: string) => {
    if (!t.c) return;
    const on = !t.row?.hand.includes(key);
    try { await setByHand(t.c.id, key, on); } catch (e) { notify.error(e instanceof Error ? e.message : "Couldn't save. Please try again."); }
  }, []);
  const calledEpc = useCallback(async (t: LoanTask) => {
    if (!t.c || !member) return false;
    if (!(await onTouch(t.c, { contacted: true }))) return false;
    logEpcCalled(t.c.id);
    await saveDone(member, todayStr, t.pick, "by_call");
    return true;
  }, [onTouch, member, todayStr]);
  const promise = useCallback(async (t: LoanTask, date: string) => (t.c ? onTouch(t.c, { followUp: date }) : false), [onTouch]);

  return {
    status: member ? status : "ready", member, readOnly: !mine,
    stages, loans, loansDone: loans.filter((t) => t.done).length,
    epcIds: (day?.picks ?? []).flatMap((p) => (p.epc_id ? [p.epc_id] : [])),
    retry: () => setAttempt((n) => n + 1),
    toggleHand, calledEpc, promise,
  };
}

/** One EPC on the day's service calls: a follow-up owed, or one of today's new EPCs. */
export type EpcTask = { epc: CallEpc; kind: "followup" | "new"; tasks: CallTask[]; done: boolean };

/** The EPC service calls board, read once a day (lib/epc-calls) and held by the page
 *  for CC Robo and the Service Calls tab. */
export function useCallBoard(enabled: boolean) {
  const [board, setBoard] = useState<CallBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetchCallBoard().then((b) => { if (live) setBoard(b); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [enabled]);
  const addCall = useCallback((call: EpcCall) => setBoard((b) => (b ? withCall(b, call) : b)), []);
  return { board, error, addCall };
}

/** A member's EPC calls today, one row per EPC: follow-ups first, then the new EPCs. */
export function epcTasks(board: CallBoard | null, member: string | null, today: string, fixed: string[]): EpcTask[] {
  if (!board || !member || !board.callers.some((c) => c.id === member)) return [];
  const d = buildCallDay(board, member, today, fixed.length ? fixed : undefined);
  const out: EpcTask[] = [];
  const add = (t: CallTask, kind: EpcTask["kind"]) => {
    const g = out.find((x) => x.epc.id === t.epc.id && x.kind === kind);
    if (g) g.tasks.push(t); else out.push({ epc: t.epc, kind, tasks: [t], done: false });
  };
  for (const t of d.followUps) add(t, "followup");
  for (const t of d.batch) add(t, "new");
  return out.map((g) => ({ ...g, done: g.tasks.every((t) => t.calledToday) }));
}
