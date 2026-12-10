"use client";

// Task Manager → My Day: the CC Robo card (./cc-robo). It walks through the day's
// work ten tasks at a time, most urgent first, one task on screen — Call / WhatsApp /
// Comment / Open / Skip / Done; the next ten once these are done — and stays on My
// Day all day. Coming from the console's briefing with Start now, it says the first
// task; opening My Day before the console, it gives the day's briefing itself (once).

import { useEffect, useMemo, useState } from "react";
import type { OpsCase } from "@/lib/ops-board";
import { tel } from "@/lib/gozerobils";
import { waTel } from "@/lib/wa-link";
import { COMMENT_TBL } from "./rules";
import {
  FINISHED, ROUND, RobotFace, VoiceButtons, briefing, caseKey, coachOrder, greeting, loadCoach, roundDone, saveCoach, sayCase, useRoboVoice,
  type Coach,
} from "./cc-robo";

export default function RobotCoach({ items, name, meId, showTeam, autoBrief, todayStr, onOpen, onWhatsApp, onComment, onOpenCalls }: {
  items: OpsCase[]; name: string; meId: string | null; showTeam: boolean; autoBrief: boolean; todayStr: string;
  onOpen: (href: string) => void; onWhatsApp: (c: OpsCase) => void; onComment: (c: OpsCase) => void; onOpenCalls: () => void;
}) {
  const [st, setSt] = useState<Coach>(() => loadCoach(meId, todayStr));
  useEffect(() => { saveCoach(meId, st); }, [st, meId]);

  const ordered = useMemo(() => coachOrder(items, todayStr), [items, todayStr]);
  const byKey = useMemo(() => new Map(ordered.map((c) => [caseKey(c), c])), [ordered]);
  // Everything not done yet, skipped ones last.
  const poolOf = (s: Coach) => {
    const open = ordered.filter((c) => !s.done.includes(caseKey(c)));
    return [...open.filter((c) => !s.skipped.includes(caseKey(c))), ...open.filter((c) => s.skipped.includes(caseKey(c)))];
  };
  const roundOf = (s: Coach) => s.round ?? poolOf(s).slice(0, ROUND).map(caseKey);
  // This round's tasks still to do; a skipped one leaves the round for a later one.
  const queueOf = (s: Coach) => {
    const q = roundOf(s).filter((k) => !s.done.includes(k) && !s.skipped.includes(k))
      .map((k) => byKey.get(k)).filter((c): c is OpsCase => !!c);
    // The task on screen stays until Done / Skip, even when a WhatsApp re-sorts My Day.
    const i = s.at ? q.findIndex((c) => caseKey(c) === s.at) : -1;
    return i > 0 ? [q[i], ...q.slice(0, i), ...q.slice(i + 1)] : q;
  };
  const round = roundOf(st);
  const queue = queueOf(st);
  const cur = queue[0] ?? null;
  const doneN = round.length - queue.length;
  const nextN = cur ? 0 : Math.min(ROUND, poolOf(st).length);

  const { canSpeak, speaking, say, stop } = useRoboVoice();
  const speak = (text: string) => { if (!st.muted) say(text); };
  const greet = greeting(ordered, name, meId, showTeam);
  const line = !st.started ? (ordered.length ? greet : `${greet} Now, your EPC calls.`)
    : cur ? sayCase(cur, todayStr) : nextN ? roundDone(nextN) : FINISHED;

  // Once, on arrival: the hand-off from the briefing's Start now, or the day's
  // briefing when My Day is the first place opened today.
  useEffect(() => {
    if (st.cue) {
      setSt((s) => ({ ...s, cue: false }));
      if (cur && !st.muted) say(`Let's begin. First task: ${sayCase(cur, todayStr)}`);
    } else if (autoBrief && !st.briefed) {
      setSt((s) => ({ ...s, briefed: true }));
      if (!st.muted) say(briefing(ordered, greet, null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the card first shows
  }, []);

  const start = () => {
    setSt((s) => ({ ...s, started: true, briefed: true, round, at: cur ? caseKey(cur) : undefined }));
    speak(cur ? `${greet} Let's begin. First task: ${sayCase(cur, todayStr)}` : line);
  };
  const advance = (how: "done" | "skip") => {
    if (!cur) return;
    const k = caseKey(cur);
    const next: Coach = how === "done"
      ? { ...st, round, at: undefined, done: [...st.done, k], skipped: st.skipped.filter((x) => x !== k) }
      : { ...st, round, at: undefined, skipped: [...st.skipped.filter((x) => x !== k), k] };
    const after = queueOf(next)[0];
    setSt({ ...next, at: after ? caseKey(after) : undefined });
    const left = Math.min(ROUND, poolOf(next).length);
    speak(after ? `Next task: ${sayCase(after, todayStr)}` : left ? roundDone(left) : FINISHED);
  };
  // The next ten: the most urgent of what's left, skipped ones last.
  const nextRound = () => {
    const keys = poolOf(st).slice(0, ROUND).map(caseKey);
    const first = keys[0] ? byKey.get(keys[0]) : undefined;
    setSt((s) => ({ ...s, round: keys, skipped: s.skipped.filter((k) => !keys.includes(k)), at: keys[0] }));
    if (first) speak(`Here are your next ${keys.length} ${keys.length === 1 ? "task" : "tasks"}. First task: ${sayCase(first, todayStr)}`);
  };
  const toggleMute = () => {
    if (!st.muted) stop();
    setSt((s) => ({ ...s, muted: !s.muted }));
  };

  const ten = cur ? waTel(cur.mobile) : "";
  const btn = "text-[12px] font-semibold px-3.5 py-2 rounded-lg border border-line text-text-mid hover:bg-bg-tint";
  const primary = "text-[12px] font-semibold px-4 py-2 rounded-lg bg-teal-700 text-white hover:bg-[#0c5f58]";
  return (
    <section className="mb-4 rounded-xl border bg-white cc-table-card p-4 flex gap-4 items-start" aria-label="CC Robo" aria-live="polite">
      <RobotFace speaking={speaking} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-bold text-text">CC Robo</span>
          {st.started && round.length > 0 && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">{cur ? `${doneN + 1} / ${round.length}` : `${round.length} / ${round.length}`}</span>
          )}
          <span className="ml-auto flex items-center">
            {canSpeak && <VoiceButtons muted={st.muted} onRepeat={() => say(line)} onToggleMute={toggleMute} />}
          </span>
        </div>
        <p className="text-[14px] leading-relaxed text-text">{line}</p>
        {st.started && round.length > 0 && (
          <div className="mt-2 h-1.5 rounded-full bg-grey-line overflow-hidden">
            <div className="h-full rounded-full bg-teal-700 transition-[width]" style={{ width: `${(doneN / round.length) * 100}%` }} />
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!st.started && ordered.length > 0 ? (
            <button type="button" onClick={start} className={primary}>Start</button>
          ) : cur ? (
            <>
              {ten && <a href={tel(ten)} className={btn}>Call</a>}
              {ten && <button type="button" onClick={() => onWhatsApp(cur)} className={btn}>WhatsApp</button>}
              {COMMENT_TBL[cur.source] && <button type="button" onClick={() => onComment(cur)} className={btn}>Comment</button>}
              <button type="button" onClick={() => onOpen(cur.href)} className={btn}>Open</button>
              <button type="button" onClick={() => advance("skip")} className={btn}>Skip</button>
              <button type="button" onClick={() => advance("done")} className={primary}>Done</button>
            </>
          ) : nextN ? (
            <>
              <button type="button" onClick={nextRound} className={primary}>Next {nextN}</button>
              <button type="button" onClick={onOpenCalls} className={btn}>EPC Calls</button>
            </>
          ) : (
            <button type="button" onClick={onOpenCalls} className={primary}>EPC Calls</button>
          )}
        </div>
      </div>
    </section>
  );
}
