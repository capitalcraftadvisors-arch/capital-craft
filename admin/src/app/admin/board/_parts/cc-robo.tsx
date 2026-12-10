"use client";

// CC Robo (named by the user, 10/12/2026): the Capital Craft team's coach. It reads
// the day out in Hinglish with the browser's own voice (nothing leaves the
// computer), built only on My Day's own rules (./rules). Its day is kept in this
// browser (localStorage, per member, per day), so it makes no request of its own.
// Shared by the card on My Day (RobotCoach) and the briefing on the console
// (CcRoboBriefing).

import { useCallback, useEffect, useRef, useState } from "react";
import type { OpsCase } from "@/lib/ops-board";
import { REVIEW_LABEL } from "@/lib/review";
import { rupeesShort } from "@/lib/money";
import { attention, isClosedLoan, loanOutline, nextAction } from "./rules";

// ── The coach's day in this browser ──
/** started / done / skipped: the walk through the tasks; at: the task on screen;
 *  briefed: the day's tasks were told (once a day); cue: Start now on the briefing →
 *  the card says the first task when My Day opens. */
export type Coach = {
  day: string; started: boolean; done: string[]; skipped: string[]; muted: boolean;
  at?: string; briefed?: boolean; cue?: boolean;
};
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
// ₹3.5 L → "3.5 lakh", said the way the team says it.
const spoken = (v: number) => rupeesShort(v).replace("₹", "").replace(" Cr", " crore").replace(" L", " lakh") + (v < 1e5 ? " rupaye" : "");

const DO_LOAN: Record<string, string> = {
  ready_login: "Documents lender ko bhejiye.",
  send_lender: "Lender se follow up kijiye aur decision record kijiye.",
  docs_pending: "Customer ko call karke pending documents mangaiye.",
  approved: "Disbursement record kijiye.",
  phase1: "Doosra disbursement record kijiye.",
};
/** What to do on a task, in Hinglish (one line). */
export function todoLine(c: OpsCase): string {
  const back = sentBack(c);
  if (back) return `Admin ne wapas bheji: ${REVIEW_LABEL[back.item]}${back.note ? `, ${back.note}` : ""}.`;
  if (c.source === "loan") return DO_LOAN[c.column ?? ""] ?? "File kholiye aur aage badhaiye.";
  if (c.source === "lead") return "Customer ko call karke lead convert kijiye.";
  if (c.source === "insurance") return "Customer se baat karke insurance aage badhaiye.";
  return "EPC se baat karke onboarding poora kijiye.";
}

/** One task, in full. */
export function sayCase(c: OpsCase, today: string): string {
  const amt = c.amount > 0 ? `, ${spoken(c.amount)}` : "";
  const who = c.source === "loan" ? `${c.name} ka loan${amt}.`
    : c.source === "lead" ? `Lead ${c.name}${amt}.`
    : c.source === "insurance" ? `${c.name} ka solar insurance.`
    : `EPC ${c.name}.`;
  if (sentBack(c)) return `${who} ${todoLine(c)} Pehle ise theek kijiye.`;
  const days = Math.max(0, Math.floor(c.stageHours / 24));
  const parts = [who];
  if (days > 0) parts.push(`${days} din se ${c.statusLabel} mein hai.`);
  if (c.followUpAt && c.followUpAt <= today) parts.push(c.followUpAt < today ? "Iska follow-up pehle ka reh gaya hai." : "Aaj iska follow-up hai.");
  else if (isRed(c)) parts.push("Ye urgent hai.");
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

/** The greeting: who, how many tasks (urgent, sent back) and, for an overseer, the team's split. */
export function greeting(ordered: OpsCase[], name: string, meId: string | null, showTeam: boolean): string {
  const hi = `${hello()} ${name}! Main CC Robo hoon.`;
  if (!ordered.length) return `${hi} Aaj koi kaam pending nahi hai.`;
  const urgent = ordered.filter(isRed).length;
  const backs = ordered.filter((c) => sentBack(c)).length;
  const parts = [`${hi} Aaj ${ordered.length} kaam hain${urgent ? `, ${urgent} urgent` : ""}.`];
  if (backs) parts.push(`${backs} ${backs === 1 ? "file" : "files"} Admin ne wapas bheji ${backs === 1 ? "hai" : "hain"}, pehle ${backs === 1 ? "woh" : "woh sab"}.`);
  if (showTeam) {
    const by = new Map<string, number>();
    for (const c of ordered) {
      const who = !c.ownerUserId ? "" : c.ownerUserId === meId ? "Aapke" : `${c.ownerName ?? "Team"} ke`;
      by.set(who, (by.get(who) ?? 0) + 1);
    }
    const team = [...by.entries()].filter(([w]) => w).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} ${n}`);
    if (team.length > 1) parts.push(`Team mein: ${team.join(", ")}.`);
    const none = by.get("") ?? 0;
    if (none) parts.push(`${none} kisi ko assign nahi ${none === 1 ? "hai" : "hain"}.`);
  }
  return parts.join(" ");
}

/** The day's briefing, said once: the greeting, the first three tasks, today's EPC
 *  calls (when known), then the choice — now or later. */
export function briefing(ordered: OpsCase[], greet: string, calls: number | null): string {
  const line = (c: OpsCase) => `${c.name}, ${todoLine(c).replace(/\.$/, "")}`;
  const parts = [greet];
  const [a, b, c] = ordered;
  if (a) parts.push(`Sabse pehle: ${line(a)}.`);
  if (b) parts.push(`Phir: ${line(b)}.`);
  if (c) parts.push(`Uske baad: ${line(c)}.`);
  if (ordered.length > 3) parts.push(`Baaki ${ordered.length - 3} kaam list mein hain.`);
  if (calls) parts.push(`Aur aaj ${calls} EPC ${calls === 1 ? "call hai" : "calls hain"}.`);
  else if (calls == null && !ordered.length) parts.push("Ab EPC calls kar lijiye.");
  if (ordered.length || calls) parts.push("Abhi shuru karein, ya baad mein?");
  return parts.join(" ");
}

export const FINISHED = "Shabaash! Aaj ke saare kaam ho gaye. Ab EPC calls kar lijiye.";

// ── The voice: an Indian English voice reads Roman Hinglish best; Hindi next. ──
export function useRoboVoice() {
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  useEffect(() => {
    if (!canSpeak) return;
    const synth = window.speechSynthesis;
    const pick = () => {
      const vs = synth.getVoices();
      const by = (lang: string) => vs.find((v) => v.lang.replace("_", "-").toLowerCase() === lang);
      voice.current = by("en-in") ?? by("hi-in") ?? null;
    };
    pick();
    synth.addEventListener("voiceschanged", pick);
    return () => { synth.removeEventListener("voiceschanged", pick); synth.cancel(); };
  }, [canSpeak]);
  const say = useCallback((text: string) => {
    if (!canSpeak) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice.current?.lang ?? "en-IN";
    if (voice.current) u.voice = voice.current;
    u.rate = 0.95;
    u.onstart = () => setSpeaking(true);
    u.onend = u.onerror = () => setSpeaking(false);
    synth.speak(u);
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
