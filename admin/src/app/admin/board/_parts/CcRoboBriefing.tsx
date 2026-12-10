"use client";

// CC Robo's briefing (the user, 10/12/2026): the first time each day a Manager or
// RM opens the console, CC Robo pops up after the welcome and tells them the day's
// tasks — My Day's list (rules.myDayList, in CC Robo's order) and today's EPC calls
// — once. Then it's their choice: Start now (My Day opens and CC Robo walks them
// through it) or Later (the CC Robo card waits on My Day). Two reads, once a day;
// both stay in the tab, so My Day / EPC Calls opened next reuse them.

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import Modal, { OVERLAY, BACKDROP } from "@/components/ui/Modal";
import { getBusiness, greetingName } from "@/lib/auth";
import { todayIST } from "@/lib/dates";
import { keepOpsCases, loadOpsCases, type OpsCase } from "@/lib/ops-board";
import { buildCallDay, fetchCallBoard } from "@/lib/epc-calls";
import { myDayFor, myDayList, myDayTeamIds } from "./rules";
import { saveTm, tmState } from "./tm-state";
import {
  ROUND, RobotFace, VoiceButtons, briefing, briefsRole, caseKey, coachOrder, greeting, isRed, loadCoach, saveCoach, todoLine, useRoboVoice,
} from "./cc-robo";

export default function CcRoboBriefing({ ready }: { ready: boolean }) {
  const router = useRouter();
  const [me] = useState(() => getBusiness());
  const [today] = useState(todayIST);
  const meId = me?.id ?? null;
  const isManager = me?.role === "MANAGER";
  const [day, setDay] = useState<{ ordered: OpsCase[]; calls: number | null } | null>(null);
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const { canSpeak, speaking, say, stop } = useRoboVoice();
  const titleId = useId();

  // The day's work — read only while today's briefing is still due.
  useEffect(() => {
    if (!briefsRole(me?.role) || loadCoach(meId, today).briefed) return;
    let live = true;
    (async () => {
      const { cases, users } = await loadOpsCases();
      const list = myDayList(cases, myDayTeamIds(users, meId, me?.role, false), isManager, today, 1);
      const mine = myDayFor(list, tmState().owner ?? "all", meId, isManager);
      let calls: number | null = null;
      try {
        const d = buildCallDay(await fetchCallBoard(), meId, today);
        calls = [...d.followUps, ...d.batch].filter((t) => !t.calledToday).length;
      } catch { /* the tasks are still told */ }
      if (live) setDay({ ordered: coachOrder(mine, today), calls });
    })().catch(() => { /* no briefing today; the card on My Day still works */ });
    return () => { live = false; };
  }, [me, meId, isManager, today]);

  const name = greetingName(me);
  const greet = day ? greeting(day.ordered, name, meId, isManager) : "";
  const spokenText = day ? briefing(day.ordered, greet, day.calls) : "";

  // Shown once, when the welcome has gone: marked told, then said.
  useEffect(() => {
    if (!ready || !day || open) return;
    const st = loadCoach(meId, today);
    if (st.briefed) return;
    saveCoach(meId, { ...st, briefed: true });
    setMuted(st.muted);
    setOpen(true);
    if (!st.muted) say(spokenText);
  }, [ready, day, open, meId, today, say, spokenText]);

  if (!open || !day) return null;
  const { ordered, calls } = day;
  const top = ordered.slice(0, ROUND);

  const later = () => { stop(); setOpen(false); };
  const go = (mtab: "tasks" | "calls") => {
    stop();
    if (mtab === "tasks") {
      const st = loadCoach(meId, today);
      saveCoach(meId, { ...st, briefed: true, started: true, cue: true, round: top.map(caseKey), at: top[0] ? caseKey(top[0]) : undefined });
      keepOpsCases();
    }
    saveTm({ view: "myday", mtab });
    router.push("/admin/board");
  };
  const toggleMute = () => {
    const st = loadCoach(meId, today);
    if (!muted) stop();
    saveCoach(meId, { ...st, muted: !muted });
    setMuted(!muted);
  };

  const primary = "text-[12px] font-semibold px-4 py-2 rounded-lg bg-teal-700 text-white hover:bg-[#0c5f58]";
  const secondary = "text-[12px] font-semibold px-3.5 py-2 rounded-lg border border-line text-text-mid hover:bg-bg-tint";
  return (
    <Modal onClose={later} closeOnEscape overlayClassName={OVERLAY.layered} backdropClassName={BACKDROP}
      className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-card-lg shadow-lg p-5" aria-labelledby={titleId}>
      <div className="flex items-start gap-4">
        <RobotFace speaking={speaking} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span id={titleId} className="text-[15px] font-bold text-text">CC Robo</span>
            <span className="ml-auto flex items-center">
              {canSpeak && <VoiceButtons muted={muted} onRepeat={() => say(spokenText)} onToggleMute={toggleMute} />}
            </span>
          </div>
          <p className="text-[14px] leading-relaxed text-text" aria-live="polite">{greet}</p>
        </div>
      </div>

      {ordered.length > 0 && (
        <ol className="mt-4 rounded-xl border border-line divide-y divide-line max-h-[280px] overflow-y-auto">
          {top.map((c, i) => (
            <li key={caseKey(c)} className="px-3.5 py-2 flex items-start gap-3 text-[13px]">
              <span className="w-5 shrink-0 text-text-muted font-semibold">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-text truncate flex items-center gap-1.5">
                  {c.name}
                  {c.followUpAt && c.followUpAt <= today
                    ? <span title="Follow-up due" className="text-[10px]">⏰</span>
                    : isRed(c) && <span title="Urgent" className="w-2 h-2 rounded-full bg-red-600 shrink-0" />}
                </div>
                <div className="text-[12px] text-text-mid">{todoLine(c)}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {!!calls && (
        <div className="mt-2 rounded-xl border border-line px-3.5 py-2.5 flex items-center justify-between text-[13px]">
          <span className="font-semibold text-text">EPC Calls</span>
          <span className="text-[10.5px] font-bold px-1.5 rounded-full bg-grey-pill text-slate-700">{calls}</span>
        </div>
      )}

      <div className="flex justify-end gap-2 mt-5">
        {ordered.length > 0 || calls ? (
          <>
            <button type="button" onClick={later} className={secondary}>Later</button>
            <button type="button" onClick={() => go(ordered.length ? "tasks" : "calls")} className={primary}>Start now</button>
          </>
        ) : (
          <button type="button" onClick={later} className={primary}>OK</button>
        )}
      </div>
    </Modal>
  );
}
