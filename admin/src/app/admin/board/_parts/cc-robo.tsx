"use client";

// CC Robo (named by the user, 10/12/2026): the Capital Craft team's guide on My Day
// — its voice, its mute switch and the names it may say. English only (11/12/2026),
// soft and fluent (12/12/2026): the most natural voice the browser has, Indian
// English first, a soft female voice preferred. Edge's natural "Online" voices are
// made on Microsoft's servers, so what CC Robo SAYS never names a customer and never
// carries a mobile, ID or note (the owner, 12/12/2026): the screen shows those.
// Used by the Robo tab (RoboTab) and the main admin's own queue (AdminRobo).

import { useCallback, useEffect, useRef, useState } from "react";
import type { OpsCase } from "@/lib/ops-board";

/** Who works My Day's list and hears the day's brief: Managers and RMs. */
export const briefsRole = (role: string | null | undefined) => role === "MANAGER" || role === "OPERATIONS_USER";
export const caseKey = (c: OpsCase) => `${c.source}:${c.id}`;

// ── What it may say ──
/** "SUN POWER SOLAR PVT LTD" → "Sun Power Solar", for the voice. */
export function sayName(s: string | null | undefined): string {
  if (!s) return "";
  let t = s.replace(/\b(private limited|pvt\.? ?ltd|ltd|llp|opc)\b/gi, " ").replace(/[^A-Za-z0-9&' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (t && t === t.toUpperCase()) t = t.toLowerCase().replace(/\b[a-z]/g, (m) => m.toUpperCase());
  return t;
}
/** 350000 → "3.5 lakh", 10000000 → "1 crore". */
export function sayAmount(v: number): string {
  const trim = (x: string) => (x.includes(".") ? x.replace(/0+$/, "").replace(/\.$/, "") : x);
  if (v >= 1e7) return `${trim((v / 1e7).toFixed(2))} crore`;
  if (v >= 1e5) return `${trim((v / 1e5).toFixed(1))} lakh`;
  return `${Math.round(v).toLocaleString("en-IN")} rupees`;
}
/** A message, a sentence at a time — how it is spoken (Chrome stops one long
 *  utterance after about 15 seconds) and how the typing follows the voice. */
export const splitSentences = (text: string): string[] => text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

// ── The voice: the most natural English voice this browser has — a natural (neural)
// one first (Edge's "… Online (Natural)"), then Google's, then any other; Indian
// English, then British, then American; a soft female voice before the others. ──
const SOFT = /neerja|swara|sonia|libby|aria|jenny|heera|female/;
function bestVoice(vs: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const score = (v: SpeechSynthesisVoice) => {
    const lang = v.lang.replace("_", "-").toLowerCase();
    if (!lang.startsWith("en")) return -1;
    const n = v.name.toLowerCase();
    const tier = /natural|neural/.test(n) ? 300 : /online/.test(n) ? 250 : /google/.test(n) ? 200 : 0;
    return tier + (lang === "en-in" ? 30 : lang === "en-gb" ? 20 : lang === "en-us" ? 10 : 0) + (SOFT.test(n) ? 15 : 0);
  };
  let best: SpeechSynthesisVoice | null = null;
  for (const v of vs) if (score(v) >= 0 && (!best || score(v) > score(best))) best = v;
  return best;
}

// One voice on the page: a new message cuts the one before it (whichever CC Robo said it).
let seq = 0;
let current: { id: number; owner: object; end: () => void } | null = null;
function hush(): void {
  const c = current;
  current = null;
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  c?.end();
}

export type SayOpts = {
  /** Sentence i (splitSentences) starts. */
  onPart?: (i: number) => void;
  /** The last sentence ended, the voice failed, or it was stopped / cut off. */
  onEnd?: () => void;
};

/** say(text, onStart, { onPart, onEnd }) → false when nothing will be spoken (no
 *  voice in this browser, or it is held back until the page is clicked — a tab
 *  opened from a bookmark: blocked, and Play glows). */
export function useRoboVoice() {
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const me = useRef({});
  const [speaking, setSpeaking] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  useEffect(() => {
    if (!canSpeak) return;
    const synth = window.speechSynthesis;
    const owner = me.current;
    const pick = () => { voice.current = bestVoice(synth.getVoices()); };
    pick();
    synth.addEventListener("voiceschanged", pick);
    return () => {
      synth.removeEventListener("voiceschanged", pick);
      if (current?.owner === owner) hush();
    };
  }, [canSpeak]);

  const say = useCallback((text: string, onStart?: () => void, opts?: SayOpts): boolean => {
    hush();
    const parts = splitSentences(text);
    const ua = canSpeak ? (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation : undefined;
    if (!canSpeak || !parts.length || (ua && !ua.hasBeenActive)) {
      if (canSpeak && parts.length) setBlocked(true);
      setSpeaking(false);
      if (opts?.onEnd) setTimeout(opts.onEnd, 0);
      return false;
    }
    const synth = window.speechSynthesis;
    if (synth.paused) synth.resume();
    const v = voice.current ?? (voice.current = bestVoice(synth.getVoices())); // the list can arrive late
    const id = ++seq;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      if (current?.id === id) current = null;
      setSpeaking(false);
      opts?.onEnd?.();
    };
    current = { id, owner: me.current, end };
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = v?.lang ?? "en-IN";
      if (v) u.voice = v;
      u.rate = 0.95;
      u.pitch = 1;
      u.onstart = () => {
        if (current?.id !== id) return;
        if (i === 0) { setSpeaking(true); setBlocked(false); onStart?.(); }
        opts?.onPart?.(i);
      };
      if (i === parts.length - 1) u.onend = () => { if (current?.id === id) end(); };
      u.onerror = (e) => {
        if (current?.id !== id) return;
        if (e.error === "not-allowed") setBlocked(true);
        current = null;
        synth.cancel();
        end();
      };
      synth.speak(u);
    });
    return true;
  }, [canSpeak]);

  const stop = useCallback(() => {
    if (current?.owner === me.current) hush();
    setSpeaking(false);
  }, []);
  return { canSpeak, speaking, blocked, say, stop };
}

const readMuted = (key: string) => { try { return typeof window !== "undefined" && localStorage.getItem(key) === "1"; } catch { return false; } };
/** Voice on / off, kept per member in this browser. */
export function useRoboMute(memberId: string | null) {
  const key = `cc_robo_mute:${memberId ?? ""}`;
  const [muted, setMutedState] = useState(() => readMuted(key));
  useEffect(() => { setMutedState(readMuted(key)); }, [key]);
  const setMuted = useCallback((on: boolean) => {
    setMutedState(on);
    try { if (on) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch { /* storage blocked */ }
  }, [key]);
  return [muted, setMuted] as const;
}

/** Say it again (Play, glowing, when the browser held the voice back) + voice on / off. */
export function VoiceButtons({ muted, blocked, onRepeat, onToggleMute }: { muted: boolean; blocked?: boolean; onRepeat: () => void; onToggleMute: () => void }) {
  const iconBtn = "w-9 h-9 max-sm:w-11 max-sm:h-11 inline-flex items-center justify-center rounded-full text-text-muted hover:bg-bg-soft hover:text-teal-700 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-700/50";
  const play = blocked && !muted;
  return (
    <>
      <button type="button" onClick={onRepeat} title={play ? "Play" : "Say it again"} aria-label={play ? "Play" : "Say it again"}
        className={play ? `${iconBtn} !text-teal-700 bg-teal-50 ring-2 ring-teal-700/40 motion-safe:animate-pulse` : iconBtn}>
        {play
          ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>
          : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>}
      </button>
      <button type="button" onClick={onToggleMute} className={iconBtn} title={muted ? "Voice on" : "Voice off"} aria-label="Mute voice" aria-pressed={muted}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M11 5 6 9H2v6h4l5 4V5z" />
          {muted ? <path d="m22 9-6 6M16 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />}
        </svg>
      </button>
    </>
  );
}
