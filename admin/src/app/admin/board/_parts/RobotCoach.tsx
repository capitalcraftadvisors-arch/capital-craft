"use client";

// Task Manager → My Day: the CC Robo card (./cc-robo). It walks through the day's
// work one task at a time — Call / WhatsApp / Open / Skip / Done — and stays on My
// Day all day. Coming from the console's briefing with Start now, it says the first
// task; opening My Day before the console, it gives the day's briefing itself (once).

import { useEffect, useMemo, useState } from "react";
import type { OpsCase } from "@/lib/ops-board";
import { tel } from "@/lib/gozerobils";
import { waTel } from "@/lib/wa-link";
import {
  FINISHED, RobotFace, VoiceButtons, briefing, caseKey, coachOrder, greeting, loadCoach, saveCoach, sayCase, useRoboVoice,
  type Coach,
} from "./cc-robo";

export default function RobotCoach({ items, name, meId, showTeam, autoBrief, todayStr, onOpen, onWhatsApp, onOpenCalls }: {
  items: OpsCase[]; name: string; meId: string | null; showTeam: boolean; autoBrief: boolean; todayStr: string;
  onOpen: (href: string) => void; onWhatsApp: (c: OpsCase) => void; onOpenCalls: () => void;
}) {
  const [st, setSt] = useState<Coach>(() => loadCoach(meId, todayStr));
  useEffect(() => { saveCoach(meId, st); }, [st, meId]);

  const ordered = useMemo(() => coachOrder(items, todayStr), [items, todayStr]);
  const queueOf = (s: Coach) => {
    const open = ordered.filter((c) => !s.done.includes(caseKey(c)));
    const later = s.skipped.map((k) => open.find((c) => caseKey(c) === k)).filter((c): c is OpsCase => !!c);
    const q = [...open.filter((c) => !s.skipped.includes(caseKey(c))), ...later];
    // The task on screen stays until Done / Skip, even when a WhatsApp re-sorts My Day.
    const i = s.at ? q.findIndex((c) => caseKey(c) === s.at) : -1;
    return i > 0 ? [q[i], ...q.slice(0, i), ...q.slice(i + 1)] : q;
  };
  const queue = queueOf(st);
  const cur = queue[0] ?? null;
  const doneN = ordered.length - queue.length;

  const { canSpeak, speaking, say, stop } = useRoboVoice();
  const speak = (text: string) => { if (!st.muted) say(text); };
  const greet = greeting(ordered, name, meId, showTeam);
  const line = !st.started ? (ordered.length ? greet : `${greet} Ab EPC calls kar lijiye.`) : cur ? sayCase(cur, todayStr) : FINISHED;

  // Once, on arrival: the hand-off from the briefing's Start now, or the day's
  // briefing when My Day is the first place opened today.
  useEffect(() => {
    if (st.cue) {
      setSt((s) => ({ ...s, cue: false }));
      if (cur && !st.muted) say(`Chaliye shuru karte hain. Pehla kaam: ${sayCase(cur, todayStr)}`);
    } else if (autoBrief && !st.briefed) {
      setSt((s) => ({ ...s, briefed: true }));
      if (!st.muted) say(briefing(ordered, greet, null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the card first shows
  }, []);

  const start = () => {
    setSt((s) => ({ ...s, started: true, briefed: true, at: cur ? caseKey(cur) : undefined }));
    speak(cur ? `${greet} Chaliye shuru karte hain. Pehla kaam: ${sayCase(cur, todayStr)}` : line);
  };
  const advance = (how: "done" | "skip") => {
    if (!cur) return;
    const k = caseKey(cur);
    const next: Coach = how === "done"
      ? { ...st, at: undefined, done: [...st.done, k], skipped: st.skipped.filter((x) => x !== k) }
      : { ...st, at: undefined, skipped: [...st.skipped.filter((x) => x !== k), k] };
    const after = queueOf(next)[0];
    setSt({ ...next, at: after ? caseKey(after) : undefined });
    speak(after ? `Agla kaam: ${sayCase(after, todayStr)}` : FINISHED);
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
          {st.started && ordered.length > 0 && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">{cur ? `${doneN + 1} / ${ordered.length}` : `${ordered.length} / ${ordered.length}`}</span>
          )}
          <span className="ml-auto flex items-center">
            {canSpeak && <VoiceButtons muted={st.muted} onRepeat={() => say(line)} onToggleMute={toggleMute} />}
          </span>
        </div>
        <p className="text-[14px] leading-relaxed text-text">{line}</p>
        {st.started && ordered.length > 0 && (
          <div className="mt-2 h-1.5 rounded-full bg-grey-line overflow-hidden">
            <div className="h-full rounded-full bg-teal-700 transition-[width]" style={{ width: `${(doneN / ordered.length) * 100}%` }} />
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!st.started && ordered.length > 0 ? (
            <button type="button" onClick={start} className={primary}>Start</button>
          ) : cur ? (
            <>
              {ten && <a href={tel(ten)} className={btn}>Call</a>}
              {ten && <button type="button" onClick={() => onWhatsApp(cur)} className={btn}>WhatsApp</button>}
              <button type="button" onClick={() => onOpen(cur.href)} className={btn}>Open</button>
              <button type="button" onClick={() => advance("skip")} className={btn}>Skip</button>
              <button type="button" onClick={() => advance("done")} className={primary}>Done</button>
            </>
          ) : (
            <button type="button" onClick={onOpenCalls} className={primary}>EPC Calls</button>
          )}
        </div>
      </div>
    </section>
  );
}
