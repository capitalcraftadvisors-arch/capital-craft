"use client";

// CC Robo (named by the user, 10/12/2026): the Capital Craft team's coach. It reads
// the day out in English (English only, the user 11/12/2026) with the best voice the
// browser has (nothing leaves the computer), built only on My Day's own rules (./rules). Its day is kept in this
// browser (localStorage, per member, per day), so it makes no request of its own.
// Shared by the card on My Day (RobotCoach) and the briefing on the console
// (CcRoboBriefing).

import { useCallback, useEffect, useRef, useState } from "react";
import type { OpsCase } from "@/lib/ops-board";
import { REVIEW_LABEL } from "@/lib/review";
import { rupeesShort } from "@/lib/money";
import { attention, isClosedLoan, loanOutline, nextAction } from "./rules";

// ── The coach's day in this browser ──
/** started / done / skipped: the walk through the tasks; round: the ten being worked
 *  now; at: the task on screen; briefed: the day's tasks were told (once a day); cue:
 *  Start now on the briefing → the card says the first task when My Day opens. */
export type Coach = {
  day: string; started: boolean; done: string[]; skipped: string[]; muted: boolean;
  round?: string[]; at?: string; briefed?: boolean; cue?: boolean;
};
/** Tasks are given ten at a time, most urgent first (the user, 11/12/2026); the next
 *  ten once these are done. */
export const ROUND = 10;
const coachKey = (meId: string | null) => `cc_coach:${meId ?? ""}`;
export function loadCoach(meId: string | null, today: string): Coach {
  const blank: Coach = { day: today, started: false, done: [], skipped: [], muted: false };
  try {
    const s = JSON.parse(localStorage.getItem(coachKey(meId)) || "null") as Coach | null;
    if (!s) return blank;
    return s.day === today ? s : { ...blank, muted: !!s.muted }; // a new day starts fresh
  } catch { return blank; }
}
export function saveCoach(meId: string | null, s: Coach): void {
  try { localStorage.setItem(coachKey(meId), JSON.stringify(s)); } catch { /* storage blocked */ }
}
/** Who gets the day's briefing: the members who work My Day — Managers and RMs. */
export const briefsRole = (role: string | null | undefined) => role === "MANAGER" || role === "OPERATIONS_USER";

// ── What it says ──
export const caseKey = (c: OpsCase) => `${c.source}:${c.id}`;
const sentBack = (c: OpsCase) => (c.source === "loan" ? c.reviews?.find((v) => v.status === "sent_back") : undefined);
export const isRed = (c: OpsCase) => (c.source === "loan" ? loanOutline(c) : attention(c, 1)) === "red";
// ₹3.5 L → "3.5 lakh rupees", said the way the team says it.
const spoken = (v: number) => rupeesShort(v).replace("₹", "").replace(" Cr", " crore").replace(" L", " lakh") + " rupees";

const DO_LOAN: Record<string, string> = {
  ready_login: "Send the documents to a lender.",
  send_lender: "Follow up with the lender and record the decision.",
  docs_pending: "Call the customer for the pending documents.",
  approved: "Record the disbursement.",
  phase1: "Record the second disbursement.",
};
/** What to do on a task (one line). */
export function todoLine(c: OpsCase): string {
  const back = sentBack(c);
  if (back) return `Sent back by Admin: ${REVIEW_LABEL[back.item]}${back.note ? `, ${back.note}` : ""}.`;
  if (c.source === "loan") return DO_LOAN[c.column ?? ""] ?? "Open the file and move it forward.";
  if (c.source === "lead") return "Call the customer and convert this lead.";
  if (c.source === "insurance") return "Speak to the customer and move the insurance forward.";
  return "Speak to the EPC and complete the onboarding.";
}

/** One task, in full. */
export function sayCase(c: OpsCase, today: string): string {
  const amt = c.amount > 0 ? `, ${spoken(c.amount)}` : "";
  const who = c.source === "loan" ? `${c.name}'s loan${amt}.`
    : c.source === "lead" ? `Lead: ${c.name}${amt}.`
    : c.source === "insurance" ? `${c.name}'s solar insurance.`
    : `EPC onboarding: ${c.name}.`;
  if (sentBack(c)) return `${who} ${todoLine(c)} Please fix this first.`;
  const days = Math.max(0, Math.floor(c.stageHours / 24));
  const parts = [who];
  if (days > 0) parts.push(`It has been in ${c.statusLabel} for ${days} ${days === 1 ? "day" : "days"}.`);
  if (c.followUpAt && c.followUpAt <= today) parts.push(c.followUpAt < today ? "Its follow-up is overdue." : "Its follow-up is due today.");
  else if (isRed(c)) parts.push("This one is urgent.");
  parts.push(todoLine(c));
  return parts.join(" ");
}

/** The day's work in the coach's order: the files Admin sent back, then the red
 *  ones, then today's follow-ups, then the rest (My Day's order within each). */
export function coachOrder(items: OpsCase[], today: string): OpsCase[] {
  const rank = (c: OpsCase) => (sentBack(c) ? 0 : isRed(c) ? 1 : c.followUpAt && c.followUpAt <= today ? 2 : 3);
  return items.filter((c) => !isClosedLoan(c) && nextAction(c))
    .map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}

function hello(): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** The greeting, on the first ten only: who, how many (urgent, sent back) and, for an
 *  overseer, whose they are. */
export function greeting(ordered: OpsCase[], name: string, meId: string | null, showTeam: boolean): string {
  const hi = `${hello()}, ${name}. I'm CC Robo.`;
  if (!ordered.length) return `${hi} You have no pending tasks today.`;
  const top = ordered.slice(0, ROUND);
  const urgent = top.filter(isRed).length;
  const backs = top.filter((c) => sentBack(c)).length;
  const of = urgent ? `, ${urgent} of them urgent` : "";
  const parts = [ordered.length > ROUND
    ? `${hi} Here are your top ${ROUND} tasks${of}.`
    : `${hi} You have ${top.length} ${top.length === 1 ? "task" : "tasks"} today${of}.`];
  if (backs) parts.push(`Admin has sent back ${backs} ${backs === 1 ? "file, so let's fix it" : "files, so let's fix those"} first.`);
  if (showTeam) {
    const by = new Map<string, number>();
    for (const c of top) {
      const who = !c.ownerUserId ? "" : c.ownerUserId === meId ? "you" : c.ownerName ?? "Team";
      by.set(who, (by.get(who) ?? 0) + 1);
    }
    const team = [...by.entries()].filter(([w]) => w).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} ${w === "you" ? "have" : "has"} ${n}`);
    if (team.length > 1) parts.push(`Across the team, ${team.join(", ")}.`);
    const none = by.get("") ?? 0;
    if (none) parts.push(`${none} ${none === 1 ? "is" : "are"} not assigned to anyone.`);
  }
  return parts.join(" ");
}

/** The day's briefing, said once: the greeting, the first three tasks, today's EPC
 *  calls (when known), then the choice — now or later. */
export function briefing(ordered: OpsCase[], greet: string, calls: number | null): string {
  const line = (c: OpsCase) => `${c.name}. ${todoLine(c).replace(/\.$/, "")}`;
  const parts = [greet];
  const top = ordered.slice(0, ROUND);
  const [a, b, c] = top;
  if (a) parts.push(`First, ${line(a)}.`);
  if (b) parts.push(`Next, ${line(b)}.`);
  if (c) parts.push(`After that, ${line(c)}.`);
  if (top.length > 3) parts.push(`The other ${top.length - 3} are on the list.`);
  if (calls) parts.push(`You also have ${calls} EPC ${calls === 1 ? "call" : "calls"} today.`);
  else if (calls == null && !ordered.length) parts.push("Now, your EPC calls.");
  if (ordered.length || calls) parts.push("Shall we start now, or later?");
  return parts.join(" ");
}

export const FINISHED = "Well done! All of today's tasks are complete. Now, your EPC calls.";
export const roundDone = (next: number) => `Well done! This round is complete. Shall we take the next ${next} ${next === 1 ? "task" : "tasks"}?`;

// ── The voice: the best English voice this browser has — a natural (neural) one
// first (Edge's "… Online (Natural)"), then Google's, then any other; Indian English
// preferred, then British, then American. ──
function bestVoice(vs: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const score = (v: SpeechSynthesisVoice) => {
    const lang = v.lang.replace("_", "-").toLowerCase();
    if (!lang.startsWith("en")) return -1;
    const n = v.name.toLowerCase();
    const tier = /natural|neural/.test(n) ? 300 : /online/.test(n) ? 250 : /google/.test(n) ? 200 : 0;
    return tier + (lang === "en-in" ? 30 : lang === "en-gb" ? 20 : lang === "en-us" ? 10 : 0);
  };
  let best: SpeechSynthesisVoice | null = null;
  for (const v of vs) if (score(v) >= 0 && (!best || score(v) > score(best))) best = v;
  return best;
}

export function useRoboVoice() {
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  useEffect(() => {
    if (!canSpeak) return;
    const synth = window.speechSynthesis;
    const pick = () => { voice.current = bestVoice(synth.getVoices()); };
    pick();
    synth.addEventListener("voiceschanged", pick);
    return () => { synth.removeEventListener("voiceschanged", pick); synth.cancel(); };
  }, [canSpeak]);
  const say = useCallback((text: string) => {
    if (!canSpeak) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const v = voice.current ?? (voice.current = bestVoice(synth.getVoices())); // the list can arrive late
    // A sentence at a time: Chrome stops one long utterance after about 15 seconds.
    const parts = text.split(/(?<=[.!?])\s+/).filter(Boolean);
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = v?.lang ?? "en-IN";
      if (v) u.voice = v;
      if (i === 0) u.onstart = () => setSpeaking(true);
      if (i === parts.length - 1) u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      synth.speak(u);
    });
  }, [canSpeak]);
  const stop = useCallback(() => {
    if (canSpeak) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [canSpeak]);
  return { canSpeak, speaking, say, stop };
}

// ── Looks ──
export function RobotFace({ speaking }: { speaking: boolean }) {
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true" className="shrink-0">
      <line x1="26" y1="4" x2="26" y2="11" stroke="#0f766e" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="26" cy="4" r="3" fill="#0f766e" className={speaking ? "animate-pulse" : undefined} />
      <rect x="6" y="11" width="40" height="34" rx="11" fill="#0f766e" />
      <circle cx="19" cy="25" r="4" fill="#fff" />
      <circle cx="33" cy="25" r="4" fill="#fff" />
      <rect x="19" y={speaking ? 33 : 35} width="14" height={speaking ? 6 : 3} rx="2" fill="#fff" className={speaking ? "animate-pulse" : undefined} />
    </svg>
  );
}

/** Say it again + voice on / off. */
export function VoiceButtons({ muted, onRepeat, onToggleMute }: { muted: boolean; onRepeat: () => void; onToggleMute: () => void }) {
  const iconBtn = "w-8 h-8 inline-flex items-center justify-center rounded-lg text-text-muted hover:bg-bg-tint hover:text-text";
  return (
    <>
      <button type="button" onClick={onRepeat} className={iconBtn} title="Say it again" aria-label="Say it again">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
      </button>
      <button type="button" onClick={onToggleMute} className={iconBtn} title={muted ? "Voice on" : "Voice off"} aria-label={muted ? "Voice on" : "Voice off"} aria-pressed={muted}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M11 5 6 9H2v6h4l5 4V5z" />
          {muted ? <path d="m22 9-6 6M16 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />}
        </svg>
      </button>
    </>
  );
}
