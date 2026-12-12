"use client";

// Task Manager → My Day → Robo, the default tab (the user, 12/12/2026: "make Robo
// very interactive … cute … UI/UX very legit"): CC Robo writes the day out while it
// says it, like a chat — the greeting, today's loan files stuck with documents per
// stage in chase order (each with an arrow to Tracking and a Done tick), the EPC
// service calls, then praise once everything is done. Fixed rules (./robo-script),
// no typing box. Reads nothing itself: the day comes from useTrackDay and the call
// board the page holds. Kept in this browser per member per day (cc_robo:…):
// greeted, praised, the stages cheered — the first open of the day is said in full,
// later ones are shown at once.

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import { rupeesShort } from "@/lib/money";
import type { CallTask } from "@/lib/epc-calls";
import type { TrackStage } from "@/lib/stage-docs";
import RoboAvatar, { type RoboMood } from "./RoboAvatar";
import { VoiceButtons, splitSentences, useRoboMute, useRoboVoice } from "./cc-robo";
import {
  DONE_LABEL, QUICK, allDoneMsg, brief, cheerMsg, dayFacts, dayLine, daysIn, greetingMsg, nextItem, nextMsg, plural,
  progressMsg, replayMsg, revisitMsg, stageDoneMsg, type BriefLine, type Msg, type QuickKey,
} from "./robo-script";
import type { EpcTask, LoanTask, StageGroup, TrackDay } from "./use-track-day";

type Props = {
  me: { id: string; name: string; role: string | null };
  todayStr: string;
  /** False while the login greeting picture is on screen: no talking until then. */
  ready: boolean;
  day: TrackDay;
  calls: EpcTask[];
  callsState: "loading" | "ready" | "failed";
  onOpenFile: (t: LoanTask) => void;
  onOpenCall: (epcId: string) => void;
  onLogCall: (t: CallTask) => void;
  onMessageEpc: (t: LoanTask) => void;
};

/** A new member or a new day starts a new conversation. */
export default function RoboTab(props: Props) {
  return <Robo key={`${props.me.id}:${props.todayStr}`} {...props} />;
}

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-teal-700/50 focus-visible:ring-offset-1";
const BTN = `inline-flex items-center justify-center rounded-lg px-3.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-[12.5px] font-semibold whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`;
const PRIMARY = `${BTN} bg-teal-700 text-white hover:bg-[#0c5f58]`;
const SECONDARY = `${BTN} border border-line bg-white text-text-mid hover:bg-bg-tint`;
const CHIP = "inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap";
const ROUND = `shrink-0 inline-grid place-items-center w-11 h-11 sm:w-9 sm:h-9 rounded-full ${FOCUS}`;
const PILL = `inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-[13px] font-medium text-text-mid transition-colors hover:border-teal-700/40 hover:bg-teal-50/60 hover:text-teal-700 disabled:opacity-40 disabled:pointer-events-none ${FOCUS}`;

const MS_WORD = 400; // a spoken word, at the voice's rate
const READ_MS = 85;  // a written word with the voice off

// ── The conversation ──
type Card = BriefLine["card"];
type Focus = { kind: "loan"; pick: number } | { kind: "epc"; id: string };
type Turn = {
  id: number; run: number; who: "robo" | "me"; msg: Msg;
  voice: boolean;     // said aloud when it plays (unless muted)
  instant?: boolean;  // shown at once, not typed
  card?: Card; focus?: Focus; praise?: boolean; wave?: boolean;
};
type NewTurn = Omit<Turn, "id" | "run" | "voice" | "who"> & { who?: Turn["who"] };
/** A turn's words, where each part ends, the run's sentence each part starts on, and
 *  how fast each part types to keep pace with the voice. */
type Layout = { words: string[]; partEnd: number[]; partSent: number[]; pace: number[] };

const wordsOf = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const normSay = (s: string) => { const t = s.trim(); return !t || /[.!?]$/.test(t) ? t : `${t}.`; };
const sayOf = (ts: Turn[]) => ts.flatMap((t) => t.msg.map((p) => normSay(p.say))).filter(Boolean).join(" ");
const textOf = (m: Msg) => m.map((p) => p.show).join(" ");
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const readPace = (prev: string | undefined) => (!prev ? READ_MS : /[.!?]$/.test(prev) ? 320 : /[,:;—]$/.test(prev) ? 150 : READ_MS);

// ── CC Robo's day in this browser ──
type RoboDay = { greeted: boolean; praised: boolean; cheered: string[] };
const roboKey = (m: string, d: string) => `cc_robo:${m}:${d}`;
function readRoboDay(m: string, d: string): RoboDay {
  try {
    const v = JSON.parse(localStorage.getItem(roboKey(m, d)) || "null") as Partial<RoboDay> | null;
    return { greeted: !!v?.greeted, praised: !!v?.praised, cheered: Array.isArray(v?.cheered) ? v.cheered : [] };
  } catch { return { greeted: false, praised: false, cheered: [] }; }
}
function writeRoboDay(m: string, d: string, v: RoboDay): void {
  try {
    // One day kept per member: yesterday's goes.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(`cc_robo:${m}:`) && k !== roboKey(m, d)) localStorage.removeItem(k);
    }
    localStorage.setItem(roboKey(m, d), JSON.stringify(v));
  } catch { /* storage blocked */ }
}

function useReducedMotion(): boolean {
  const [on, setOn] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const m = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!m) return;
    const sync = () => setOn(m.matches);
    m.addEventListener("change", sync);
    return () => m.removeEventListener("change", sync);
  }, []);
  return on;
}

function Robo({ me, todayStr, ready, day, calls, callsState, onOpenFile, onOpenCall, onLogCall, onMessageEpc }: Props) {
  const name = me.name;
  const reduced = useReducedMotion();
  const [muted, setMuted] = useRoboMute(me.id);
  const { canSpeak, speaking, blocked, say, stop } = useRoboVoice();

  const mem = useRef<RoboDay | null>(null);
  if (mem.current === null) mem.current = readRoboDay(me.id, todayStr);
  const remember = (patch: Partial<RoboDay>) => {
    mem.current = { ...mem.current!, ...patch };
    writeRoboDay(me.id, todayStr, mem.current);
  };
  const [first] = useState(() => !mem.current!.greeted);

  // Turns: Robo's messages and the questions asked. A run = the turns added together,
  // said as one speech and typed in step with it.
  const ids = useRef({ turn: 1, run: 1 });
  const [turns, setTurns] = useState<Turn[]>(() => (first ? [{ id: 0, run: 0, who: "robo", msg: greetingMsg(name), voice: true, wave: true }] : []));
  const append = (items: NewTurn[], voice: boolean) => {
    const run = ids.current.run++;
    const made: Turn[] = items.map((x) => ({ who: "robo", ...x, id: ids.current.turn++, run, voice }));
    setTurns((ts) => [...ts, ...made]);
  };
  const opening = useRef(0); // runs up to this one are the day's opening (Play says them all)

  const layout = useMemo(() => {
    const m = new Map<number, Layout>();
    const sentOf = new Map<number, number>();
    for (const t of turns) {
      let s = sentOf.get(t.run) ?? 0;
      let last = s - 1;
      const L: Layout = { words: [], partEnd: [], partSent: [], pace: [] };
      for (const p of t.msg) {
        const w = wordsOf(p.show);
        L.words.push(...w);
        L.partEnd.push(L.words.length);
        const said = t.who === "robo" && !t.instant ? normSay(p.say) : "";
        const n = said ? splitSentences(said).length : 0;
        L.partSent.push(n ? s : last);
        if (n) { last = s; s += n; }
        L.pace.push(clamp((wordsOf(said).length * MS_WORD * 0.85) / Math.max(1, w.length), 45, 480));
      }
      sentOf.set(t.run, s);
      m.set(t.id, L);
    }
    return m;
  }, [turns]);

  // ── The player: one turn at a time, a word at a time; with the voice on, each part
  // waits for its sentence to be said. ──
  const [pos, setPos] = useState({ i: 0, w: 0 });
  const [run, setRun] = useState<{ id: number; mode: "voice" | "read"; sentence: number; ended: boolean } | null>(null);
  const sentWords = useRef<number[]>([]);
  const failed = day.status === "failed";

  useEffect(() => {
    if (!ready || failed) return;
    const T = turns[pos.i];
    if (!T) return;
    if (T.instant) { setPos({ i: pos.i + 1, w: 0 }); return; }
    const L = layout.get(T.id);
    if (!L) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (ms: number, fn: () => void) => { timer = setTimeout(fn, ms); };
    const clear = () => clearTimeout(timer);

    if (!run || run.id !== T.run) {
      // The last speech still going (its words all shown): wait — cut it if it hangs.
      if (run && !run.ended) { later(20000, stop); return clear; }
      later(reduced ? 0 : 520, () => {
        const own = turns.filter((t) => t.run === T.run && t.who === "robo" && !t.instant);
        const text = sayOf(own);
        sentWords.current = splitSentences(text).map((s) => wordsOf(s).length);
        const id = T.run;
        const ok = T.voice && !muted && !!text && say(text, undefined, {
          onPart: (i) => setRun((r) => (r && r.id === id ? { ...r, sentence: Math.max(r.sentence, i) } : r)),
          onEnd: () => setRun((r) => (r && r.id === id && !r.ended ? { ...r, ended: true } : r)),
        });
        setRun({ id, mode: ok ? "voice" : "read", sentence: -1, ended: !ok });
      });
      return clear;
    }

    const total = L.words.length;
    const voiceOn = run.mode === "voice" && !run.ended;
    if (pos.w >= total) {
      const N = turns[pos.i + 1];
      if (!N) return;
      if (N.run !== T.run || N.instant) { setPos({ i: pos.i + 1, w: 0 }); return; }
      later(reduced ? 0 : voiceOn ? 150 : 420, () => setPos({ i: pos.i + 1, w: 0 }));
      return clear;
    }
    if (reduced) { setPos({ i: pos.i, w: total }); return; }
    if (voiceOn) {
      const cp = L.partEnd.findIndex((e) => pos.w < e);
      let vp = -1;
      L.partSent.forEach((s, j) => { if (s <= run.sentence) vp = j; });
      if (vp > cp) { setPos({ i: pos.i, w: L.partEnd[cp] }); return; } // the voice is ahead: catch up
      if (vp < cp) {
        // Waiting for the voice; if it never comes, type on without it.
        const said = run.sentence >= 0 ? sentWords.current[run.sentence] ?? 12 : 4;
        later(4500 + 450 * said, () => setRun((r) => (r && r.id === run.id ? { ...r, mode: "read" } : r)));
        return clear;
      }
      later(L.pace[cp], () => setPos({ i: pos.i, w: pos.w + 1 }));
      return clear;
    }
    later(readPace(L.words[pos.w - 1]), () => setPos({ i: pos.i, w: pos.w + 1 }));
    return clear;
  }, [ready, failed, turns, pos, run, layout, reduced, muted, say, stop]);

  // Everything shown at once, the voice stopped (Skip; the day failed to load). A
  // Skip before the day is in shows the brief at once too.
  const skipped = useRef(false);
  const skip = () => {
    skipped.current = true;
    stop();
    setRun((r) => (r ? { ...r, ended: true } : r));
    setPos({ i: turns.length, w: 0 });
  };
  useEffect(() => {
    if (!failed) return;
    stop();
    setRun((r) => (r ? { ...r, ended: true } : r));
    setPos({ i: turns.length, w: 0 });
  }, [failed, turns.length, stop]);

  // ── The day, once it is in: the brief (first open) or shown at once (later) ──
  const dataReady = day.status === "ready" && callsState !== "loading";
  const facts = useMemo(() => dayFacts(day.stages, calls), [day.stages, calls]);
  const built = useRef(false);
  useEffect(() => {
    if (!dataReady || built.current) return;
    built.current = true;
    const lines = brief(facts, callsState === "failed");
    const already: string[] = facts.stages.filter((s) => !s.open).map((s) => s.key);
    if (facts.calls && facts.callsDone === facts.calls) already.push("calls");
    remember({ greeted: true, cheered: [...new Set([...mem.current!.cheered, ...already])] });
    if (first && !skipped.current) {
      append(lines.map(({ msg, card }) => ({ msg, card })), true);
    } else if (first) {
      append(lines.map(({ msg, card }) => ({ msg, card, instant: true })), false);
    } else {
      append([{ msg: revisitMsg(name, facts.done, facts.total) }], false);
      if (lines.length > 1) append(lines.slice(1).map(({ msg, card }) => ({ msg, card, instant: true })), false);
    }
    opening.current = ids.current.run - 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, from the day as it first comes in
  }, [dataReady]);

  // A stage finished → "… is all done. Well done!" once; everything → praise, once a day.
  useEffect(() => {
    if (!built.current || day.status !== "ready") return;
    const m = mem.current!;
    if (facts.total && facts.done >= facts.total) {
      if (m.praised) return;
      remember({ praised: true });
      append([{ msg: allDoneMsg(name), praise: true }], true);
      return;
    }
    const fresh: (TrackStage | "calls")[] = facts.stages.filter((s) => !s.open && !m.cheered.includes(s.key)).map((s) => s.key);
    if (callsState === "ready" && facts.calls && facts.callsDone === facts.calls && !m.cheered.includes("calls")) fresh.push("calls");
    if (!fresh.length) return;
    remember({ cheered: [...m.cheered, ...fresh] });
    append(fresh.map((k) => ({ msg: stageDoneMsg(k) })), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs as the work gets done
  }, [facts, day.status, callsState]);

  // The praise on screen → CC Robo celebrates for a few seconds.
  const praiseAt = turns.findIndex((t) => t.praise);
  const praiseOn = praiseAt >= 0 && (pos.i > praiseAt || (pos.i === praiseAt && pos.w > 0));
  const [party, setParty] = useState(false);
  useEffect(() => {
    if (!praiseOn) return;
    setParty(true);
    const t = setTimeout(() => setParty(false), 5200);
    return () => clearTimeout(t);
  }, [praiseOn]);

  // A tap on CC Robo: a little cheer (said only when it isn't already talking).
  const [cheer, setCheer] = useState<{ n: number; text: string } | null>(null);
  const onAvatar = () => {
    const n = (cheer?.n ?? -1) + 1;
    const m = cheerMsg(n)[0];
    setCheer({ n, text: m.show });
    if (!muted && !speaking && (!run || run.ended)) say(m.say);
  };
  useEffect(() => {
    if (!cheer) return;
    const t = setTimeout(() => setCheer(null), 3200);
    return () => clearTimeout(t);
  }, [cheer]);

  // Play: the latest message said again (the whole opening while it's the latest).
  const replay = () => {
    const last = [...turns].reverse().find((t) => t.who === "robo");
    if (!last) return;
    const whole = last.run <= opening.current;
    const own = turns.filter((t) => t.who === "robo" && (whole ? t.run <= opening.current : t.run === last.run));
    setPos({ i: turns.length, w: 0 });
    const id = last.run;
    const ok = say(sayOf(own), undefined, {
      onEnd: () => setRun((r) => (r && r.id === id && !r.ended ? { ...r, ended: true } : r)),
    });
    setRun({ id, mode: "read", sentence: -1, ended: !ok });
  };
  const toggleMute = () => { if (!muted) stop(); setMuted(!muted); };

  const ask = (k: QuickKey) => {
    const q = QUICK.find((x) => x.key === k)!;
    let item: NewTurn;
    if (k === "next") {
      const n = nextItem(day.stages, calls);
      item = { msg: nextMsg(n), focus: !n ? undefined : "t" in n ? { kind: "loan", pick: n.t.pick.id } : { kind: "epc", id: n.e.epc.id } };
    } else {
      item = { msg: k === "progress" ? progressMsg(facts) : replayMsg(facts, callsState === "failed") };
    }
    append([{ who: "me", msg: [{ show: q.label, say: "" }], instant: true }], false);
    append([item], true);
  };

  // Follow the conversation down while it's being read at the bottom.
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = endRef.current;
    if (!el || pos.i === 0) return;
    const top = el.getBoundingClientRect().top;
    if (top > window.innerHeight && top < window.innerHeight + 460) el.scrollIntoView({ block: "end", behavior: reduced ? "auto" : "smooth" });
  }, [pos.i, turns.length, reduced]);

  const cur = turns[pos.i];
  const typing = pos.i < turns.length;
  const allDone = dataReady && facts.total > 0 && facts.done >= facts.total;
  const mood: RoboMood = failed ? "down" : party ? "celebrate" : speaking ? "talking" : cheer ? "happy"
    : (typing && !!cur && pos.w === 0 && !cur.instant) || (!dataReady && !typing) ? "thinking"
    : allDone ? "happy" : muted ? "muted" : "idle";

  // Screen readers: each message once as it starts (the voice says it when it's on).
  let live = "";
  for (let i = Math.min(pos.i, turns.length - 1); i >= 0; i--) {
    const t = turns[i];
    if (t.who === "robo" && !t.instant && (i < pos.i || pos.w > 0)) { live = textOf(t.msg); break; }
  }

  return (
    <section aria-label="CC Robo" className="mx-auto w-full max-w-[760px]">
      <style>{CSS}</style>
      <header className="sticky top-0 z-10 -mx-2 px-2 py-3 flex items-center gap-3 border-b border-line/80 bg-white/90 backdrop-blur">
        <div className="relative">
          <RoboAvatar mood={mood} wave={!!cur?.wave} size={44} onClick={onAvatar} label="CC Robo" />
          {cheer && (
            <div key={cheer.n} aria-hidden="true" className="ccr-pop absolute left-0 top-full mt-2 z-20 whitespace-nowrap rounded-2xl rounded-tl-md bg-teal-700 px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-md">
              {cheer.text}
            </div>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-[14.5px] font-bold leading-tight text-text">CC Robo</p>
          <p className="truncate text-[12px] text-text-muted">{dayLine(todayStr)}</p>
        </div>
        <div className="ml-auto flex items-center gap-2 sm:gap-4">
          {dataReady && facts.total > 0 && <Ring done={facts.done} total={facts.total} />}
          {canSpeak && <span className="flex items-center"><VoiceButtons muted={muted} blocked={blocked} onRepeat={replay} onToggleMute={toggleMute} /></span>}
        </div>
      </header>

      <div className="pt-6 pb-2">
        {turns.map((t, i) => {
          if (!t.instant && i > pos.i) return null;
          const L = layout.get(t.id);
          if (!L) return null;
          const full = !!t.instant || i < pos.i || L.words.length <= pos.w;
          const n = full ? L.words.length : pos.w;
          const text = L.words.slice(0, n).join(" ");
          if (t.who === "me") {
            return (
              <div key={t.id} className="ccr-in mt-7 flex justify-end">
                <p className="max-w-[80%] rounded-2xl rounded-br-md bg-bg-soft border border-line px-3.5 py-2 text-[14px] text-text">{text}</p>
              </div>
            );
          }
          if (t.praise) return <Praise key={t.id} text={text} full={full} />;
          const head = i === 0 || turns[i - 1].who !== "robo" || !!turns[i - 1].praise;
          return (
            <div key={t.id} className={`flex gap-3 ${i === 0 ? "" : head ? "mt-7" : "mt-4"}`}>
              <div className="w-8 shrink-0 pt-0.5">{head && <RoboAvatar mood="idle" size={30} still label="" />}</div>
              <div className="min-w-0 flex-1">
                {n === 0 ? <Dots /> : (
                  <p className="ccr-in text-[15px] leading-7 text-text" aria-hidden={full ? undefined : true}>
                    {text}{!full && <span className="ccr-caret" aria-hidden="true" />}
                  </p>
                )}
                {full && t.focus && <FocusLink f={t.focus} loans={day.loans} calls={calls} onOpenFile={onOpenFile} onOpenCall={onOpenCall} />}
                {full && t.card && (
                  <CardFor card={t.card} stages={day.stages} calls={calls} readOnly={day.readOnly}
                    onOpenFile={onOpenFile} onMessageEpc={onMessageEpc} calledEpc={day.calledEpc} onOpenCall={onOpenCall} onLogCall={onLogCall} />
                )}
              </div>
            </div>
          );
        })}

        {!failed && !dataReady && !typing && (
          <div className={`flex gap-3 ${turns.length ? "mt-4" : ""}`}>
            <div className="w-8 shrink-0 pt-0.5">{!turns.length && <RoboAvatar mood="idle" size={30} still label="" />}</div>
            <Dots />
          </div>
        )}

        {failed && (
          <div className={`flex gap-3 ${turns.length ? "mt-7" : ""}`}>
            <div className="w-8 shrink-0 pt-0.5"><RoboAvatar mood="down" size={30} still label="" /></div>
            <div className="min-w-0 flex-1">
              <p role="alert" className="text-[15px] leading-7 text-text">I couldn&apos;t load today&apos;s list.</p>
              <button type="button" onClick={day.retry} className={`${PRIMARY} mt-2`}>Try again</button>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {!failed && (dataReady || typing || speaking) && (
        <div role="group" aria-label="Ask CC Robo" className="mt-5 mb-2 flex flex-wrap items-center gap-2 sm:pl-11">
          {dataReady && QUICK.map((q) => (
            <button key={q.key} type="button" onClick={() => ask(q.key)} disabled={typing} className={PILL}>{q.label}</button>
          ))}
          {(typing || speaking) && (
            <button type="button" onClick={skip} className={`${PILL} ml-auto`}>
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2" fill="currentColor" /></svg>
              Skip
            </button>
          )}
        </div>
      )}

      <p className="sr-only" aria-live={muted || !canSpeak || blocked ? "polite" : "off"}>{live}</p>
      <p className="sr-only" aria-live={muted || !canSpeak || blocked ? "polite" : "off"}>{cheer?.text ?? ""}</p>
    </section>
  );
}

// ── Pieces ──
function Dots() {
  return (
    <span className="inline-flex h-7 items-center gap-1.5" aria-hidden="true">
      <span className="ccr-dot" /><span className="ccr-dot" /><span className="ccr-dot" />
    </span>
  );
}

/** Today's progress: loan files + EPC rows done, as a ring. */
function Ring({ done, total }: { done: number; total: number }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  return (
    <div role="img" aria-label={`Today: ${done} of ${total} done`} className="flex items-center gap-2">
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" className="-rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" strokeWidth="4" className="stroke-teal-100" />
        <circle cx="20" cy="20" r={r} fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-teal-700 transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, done / Math.max(1, total)))} />
      </svg>
      <div className="leading-tight" aria-hidden="true">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-text-muted max-sm:hidden">Today</p>
        <p className="whitespace-nowrap text-[14px] font-bold tabular-nums text-text">{done} / {total}</p>
      </div>
    </div>
  );
}

const ARROW_ICON = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const CHECK = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>;

function Arrow({ label, describedBy, onClick, btnRef }: { label: string; describedBy: string; onClick: () => void; btnRef?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={btnRef} type="button" onClick={onClick} aria-label={label} aria-describedby={describedBy} title={label}
      className={`${ROUND} text-teal-700 transition-colors hover:bg-teal-50`}>
      {ARROW_ICON}
    </button>
  );
}

/** The round Done tick: filled once the work shows; an open one offers how. */
function Tick({ done, how, label, expanded, onClick, btnRef }: {
  done: boolean; how?: string; label: string; expanded?: boolean; onClick?: () => void; btnRef?: Ref<HTMLButtonElement>;
}) {
  if (done) {
    return (
      <span role="img" aria-label={how ? `Done: ${how}` : "Done"} className={ROUND}>
        <span className="ccr-tick grid h-7 w-7 place-items-center rounded-full bg-teal-700 text-white shadow-[0_4px_10px_-4px_rgba(15,118,110,.7)]">{CHECK}</span>
      </span>
    );
  }
  const ring = "grid h-7 w-7 place-items-center rounded-full border-2 border-text-muted/40 bg-white text-transparent transition-colors";
  if (!onClick) return <span className={ROUND} aria-hidden="true"><span className={ring} /></span>;
  return (
    <button ref={btnRef} type="button" onClick={onClick} aria-label={label} aria-expanded={expanded} title={label} className={`${ROUND} group`}>
      <span className={`${ring} group-hover:border-teal-700 group-hover:text-teal-700/50 ${expanded ? "!border-teal-700 !text-teal-700/50" : ""}`}>{CHECK}</span>
    </button>
  );
}

function CardHead({ title, sub, done, total }: { title: string; sub: string; done: number; total: number }) {
  const all = done >= total;
  return (
    <div className="flex items-center gap-2 border-b border-line bg-bg-soft px-4 py-2.5">
      <h3 className="text-[13px] font-bold text-text">{title}</h3>
      <span className="text-[12px] text-text-muted">{sub}</span>
      <span role="img" aria-label={`${done} of ${total} done`} className="ml-auto flex items-center gap-2">
        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-grey-line" aria-hidden="true">
          <span className="block h-full rounded-full bg-teal-700 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.round((done / Math.max(1, total)) * 100)}%` }} />
        </span>
        <span className={`text-[12px] font-semibold tabular-nums ${all ? "text-teal-700" : "text-text-mid"}`} aria-hidden="true">{done}/{total}</span>
      </span>
    </div>
  );
}

type RowActions = {
  readOnly: boolean;
  onOpenFile: (t: LoanTask) => void;
  onMessageEpc: (t: LoanTask) => void;
  calledEpc: (t: LoanTask) => Promise<boolean>;
  onOpenCall: (epcId: string) => void;
  onLogCall: (t: CallTask) => void;
};

function CardFor({ card, stages, calls, ...a }: { card: NonNullable<Card>; stages: StageGroup[]; calls: EpcTask[] } & RowActions) {
  if (card.kind === "calls") {
    if (!calls.length) return null;
    const done = calls.filter((e) => e.done).length;
    return (
      <section aria-label="Service calls" className="ccr-card mt-3 overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        <CardHead title="Service calls" sub={plural(calls.length, "EPC")} done={done} total={calls.length} />
        <ul className="divide-y divide-line">
          {calls.map((e) => <CallRow key={`${e.kind}:${e.epc.id}`} e={e} {...a} />)}
        </ul>
      </section>
    );
  }
  const g = stages.find((s) => s.key === card.key);
  if (!g?.tasks.length) return null;
  const done = g.tasks.filter((t) => t.done).length;
  return (
    <section aria-label={g.label} className="ccr-card mt-3 overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
      <CardHead title={g.label} sub={plural(g.tasks.length, "file")} done={done} total={g.tasks.length} />
      <ul className="divide-y divide-line">
        {g.tasks.map((t) => <LoanRow key={t.pick.id} t={t} {...a} />)}
      </ul>
    </section>
  );
}

function LoanRow({ t, readOnly, onOpenFile, onMessageEpc, calledEpc }: { t: LoanTask } & RowActions) {
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLLIElement>(null);
  const tick = useRef<HTMLButtonElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  // Esc or a click elsewhere closes the choice.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); tick.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [open]);
  useEffect(() => { if (t.done) setOpen(false); }, [t.done]);

  const called = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await calledEpc(t).catch(() => false);
    setBusy(false);
    if (ok) { setOpen(false); arrow.current?.focus(); }
  };
  const days = daysIn(t);
  const amount = t.c?.amount ?? 0;
  const meta = [t.row?.displayId, amount > 0 ? rupeesShort(amount) : null, days ? plural(days, "day") : null].filter(Boolean).join(" · ");
  return (
    <li ref={box} className={t.done ? "bg-bg-soft/60" : undefined}>
      <div className="flex items-center gap-1.5 px-4 py-2 sm:gap-2.5">
        <div className="min-w-0 flex-1">
          <p id={nameId} className={`truncate text-[14px] font-semibold ${t.done ? "text-text-muted" : "text-text"}`}>{t.c?.name ?? t.row?.displayId ?? "File"}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-text-muted">
            {meta && <span className="tabular-nums">{meta}</span>}
            {!t.done && t.missing > 0 && <span className={`${CHIP} bg-warn-tint text-warn-ink`}>{t.missing} missing</span>}
            {!t.done && t.toUpload > 0 && <span className={`${CHIP} bg-cc-blue-wash text-cc-blue`}>Upload {t.toUpload}</span>}
            {!t.done && t.pick.carried && <span className={`${CHIP} bg-grey-chip text-text-mid`}>From yesterday</span>}
          </div>
        </div>
        {t.done && <span className="whitespace-nowrap text-[11.5px] font-medium text-text-muted max-sm:hidden">{DONE_LABEL[t.done]}</span>}
        <Arrow btnRef={arrow} label="Open in Tracking" describedBy={nameId} onClick={() => onOpenFile(t)} />
        <Tick done={!!t.done} how={t.done ? DONE_LABEL[t.done] : undefined} label="Mark done" expanded={open} btnRef={tick}
          onClick={readOnly || !t.c ? undefined : () => setOpen((o) => !o)} />
      </div>
      {open && !t.done && (
        <div role="group" aria-label="Mark done" className="ccr-in flex flex-wrap items-center justify-end gap-2 px-4 pb-3">
          <button type="button" autoFocus onClick={() => void called()} disabled={busy} className={PRIMARY}>{busy ? "Saving…" : "Called EPC"}</button>
          <button type="button" onClick={() => { setOpen(false); onMessageEpc(t); }} className={SECONDARY}>Message EPC</button>
        </div>
      )}
    </li>
  );
}

function CallRow({ e, readOnly, onOpenCall, onLogCall }: { e: EpcTask } & RowActions) {
  const nameId = useId();
  const next = e.tasks.find((t) => !t.calledToday) ?? e.tasks[0];
  return (
    <li className={e.done ? "bg-bg-soft/60" : undefined}>
      <div className="flex items-center gap-1.5 px-4 py-2 sm:gap-2.5">
        <div className="min-w-0 flex-1">
          <p id={nameId} className={`truncate text-[14px] font-semibold ${e.done ? "text-text-muted" : "text-text"}`}>{e.epc.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-text-muted">
            <span className={`${CHIP} ${e.kind === "followup" ? "bg-warn-tint text-warn-ink" : "bg-teal-50 text-teal-700"}`}>{e.kind === "followup" ? "Follow-up" : "New"}</span>
            <span>{[e.epc.city, plural(e.tasks.length, "person", "people")].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
        {e.done && <span className="whitespace-nowrap text-[11.5px] font-medium text-text-muted max-sm:hidden">Called</span>}
        <Arrow label="Open in Service Calls" describedBy={nameId} onClick={() => onOpenCall(e.epc.id)} />
        <Tick done={e.done} how="Called" label="Log a call" onClick={readOnly || !next ? undefined : () => onLogCall(next)} />
      </div>
    </li>
  );
}

/** "What's next?" → straight to it. */
function FocusLink({ f, loans, calls, onOpenFile, onOpenCall }: {
  f: Focus; loans: LoanTask[]; calls: EpcTask[]; onOpenFile: (t: LoanTask) => void; onOpenCall: (epcId: string) => void;
}) {
  const cls = `mt-2 inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-[12.5px] font-semibold text-teal-700 transition-colors hover:bg-teal-100 ${FOCUS}`;
  if (f.kind === "loan") {
    const t = loans.find((x) => x.pick.id === f.pick);
    return t && !t.done ? <button type="button" onClick={() => onOpenFile(t)} className={cls}>Open in Tracking {ARROW_ICON}</button> : null;
  }
  const e = calls.find((x) => x.epc.id === f.id);
  return e && !e.done ? <button type="button" onClick={() => onOpenCall(e.epc.id)} className={cls}>Open in Service Calls {ARROW_ICON}</button> : null;
}

// The praise: a big happy CC Robo and a short burst of confetti.
const CONFETTI = Array.from({ length: 30 }, (_, i) => {
  const a = (i / 30) * Math.PI * 2;
  const d = 110 + ((i * 53) % 90);
  return {
    x: Math.round(Math.cos(a) * d * 1.5), y: Math.round(Math.sin(a) * d * 0.6 - 40), r: ((i * 67) % 360) + 180,
    c: ["#0f766e", "#5eead4", "#f5b800", "#fb7185", "#178a5c", "#38bdf8"][i % 6], d: (i % 6) * 0.03, w: i % 3 ? 7 : 5, h: i % 2 ? 11 : 7,
  };
});
function Praise({ text, full }: { text: string; full: boolean }) {
  return (
    <div className="ccr-card relative mt-7 overflow-hidden rounded-3xl border border-teal-100 bg-gradient-to-b from-teal-50/80 to-white px-6 pb-8 pt-7 text-center">
      {text && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {CONFETTI.map((p, i) => (
            <span key={i} className="ccr-conf"
              style={{ background: p.c, width: p.w, height: p.h, animationDelay: `${p.d}s`, "--x": `${p.x}px`, "--y": `${p.y}px`, "--r": `${p.r}deg` } as CSSProperties} />
          ))}
        </div>
      )}
      <div className="flex justify-center"><RoboAvatar mood="celebrate" size={96} label="" /></div>
      <p className="mx-auto mt-4 min-h-[1.5em] max-w-[460px] font-display text-[19px] font-bold leading-snug text-text sm:text-[22px]" aria-hidden={full ? undefined : true}>
        {text ? <>{text}{!full && <span className="ccr-caret" aria-hidden="true" />}</> : <Dots />}
      </p>
    </div>
  );
}

// The movements (classes prefixed ccr-); none with prefers-reduced-motion.
const CSS = `
  .ccr-dot { display: inline-block; width: 7px; height: 7px; border-radius: 9999px; background: #0f766e; opacity: .35; }
  .ccr-caret { display: inline-block; width: 2px; height: 1.05em; margin-left: 3px; vertical-align: -0.17em; border-radius: 1px; background: #0f766e; }
  .ccr-conf { position: absolute; left: 50%; top: 84px; border-radius: 2px; opacity: 0; }
  @media (prefers-reduced-motion: no-preference) {
    .ccr-dot { animation: ccr-dot 1.1s ease-in-out infinite; }
    .ccr-dot:nth-child(2) { animation-delay: .15s; }
    .ccr-dot:nth-child(3) { animation-delay: .3s; }
    .ccr-caret { animation: ccr-caret 1s steps(2, start) infinite; }
    .ccr-in { animation: ccr-in .42s cubic-bezier(.2,.8,.2,1) both; }
    .ccr-card { animation: ccr-card .55s cubic-bezier(.2,.8,.2,1) both; }
    .ccr-tick { animation: ccr-tick .42s cubic-bezier(.3,1.6,.5,1) both; }
    .ccr-pop { animation: ccr-pop .3s cubic-bezier(.3,1.4,.5,1) both; }
    .ccr-conf { animation: ccr-burst 1.7s cubic-bezier(.15,.7,.3,1) forwards; }
  }
  @keyframes ccr-dot { 0%, 70%, 100% { transform: translateY(0); opacity: .3; } 35% { transform: translateY(-4px); opacity: 1; } }
  @keyframes ccr-caret { to { visibility: hidden; } }
  @keyframes ccr-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  @keyframes ccr-card { from { opacity: 0; transform: translateY(14px) scale(.985); } to { opacity: 1; transform: none; } }
  @keyframes ccr-tick { from { opacity: 0; transform: scale(.4); } to { opacity: 1; transform: scale(1); } }
  @keyframes ccr-pop { from { opacity: 0; transform: translateY(4px) scale(.9); } to { opacity: 1; transform: none; } }
  @keyframes ccr-burst {
    0% { opacity: 1; transform: translate(-50%, 0) rotate(0deg) scale(.4); }
    55% { opacity: 1; transform: translate(calc(-50% + var(--x)), var(--y)) rotate(var(--r)) scale(1); }
    100% { opacity: 0; transform: translate(calc(-50% + var(--x) * 1.12), calc(var(--y) + 80px)) rotate(calc(var(--r) * 1.5)) scale(.9); }
  }
`;
