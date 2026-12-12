// What CC Robo says on the Robo tab (the user, 12/12/2026) — fixed rules, no AI.
// Each message is a list of parts: `show` goes on the screen (it may name the
// customer), `say` is spoken (never a customer's name, mobile, ID or a note — only
// counts, stages, days, amounts, lender names and an EPC's business name through
// sayName(c.epcTrade)). Morning / afternoon / evening by India time.

import { fmtDate } from "@/lib/dates";
import { TRACK_STAGES, type TrackStage } from "@/lib/stage-docs";
import type { DoneHow } from "@/lib/track-day";
import { sayAmount, sayName } from "./cc-robo";
import type { EpcTask, LoanTask, StageGroup } from "./use-track-day";

export type Part = { show: string; say: string };
export type Msg = Part[];
const both = (t: string): Part => ({ show: t, say: t });

/** "1 file", "3 files". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "a" / "an" before a word or a spoken number ("an 8 lakh", "an 11 lakh"). */
export const an = (w: string) => (/^(8|11|18)(\D|$)|^[aeiou]/i.test(w) ? "an" : "a");

/** How a file got done, as the tick shows it. */
export const DONE_LABEL: Record<DoneHow, string> = { docs: "All in", by_call: "Called EPC", by_message: "Messaged", moved: "Moved", closed: "Closed" };

export function dayPart(now = new Date()): "morning" | "afternoon" | "evening" {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(now));
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

/** The header's date: "Saturday, 12/12/2026". */
export function dayLine(todayStr: string): string {
  const wd = new Date(`${todayStr}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long" });
  return wd && wd !== "Invalid Date" ? `${wd}, ${fmtDate(todayStr)}` : fmtDate(todayStr);
}

/** Whole days a file has been in its stage (null: no longer on the board). */
export const daysIn = (t: LoanTask) => (t.c ? Math.floor(t.c.stageHours / 24) : null);

// ── The day, in numbers ──
export type StageFacts = { key: TrackStage; label: string; total: number; open: number; oldest: number };
export type DayFacts = {
  stages: StageFacts[];          // the stages with files today, in chase order
  files: number; filesDone: number;
  newEpcs: number; followUps: number; // EPC rows still to call
  calls: number; callsDone: number;   // EPC rows
  total: number; done: number;
};
export function dayFacts(stages: StageGroup[], calls: EpcTask[]): DayFacts {
  const st = stages.filter((s) => s.tasks.length).map((s) => {
    const open = s.tasks.filter((t) => !t.done);
    return { key: s.key, label: s.label, total: s.tasks.length, open: open.length, oldest: Math.max(0, ...open.map((t) => daysIn(t) ?? 0)) };
  });
  const files = st.reduce((n, s) => n + s.total, 0);
  const filesDone = files - st.reduce((n, s) => n + s.open, 0);
  const open = calls.filter((e) => !e.done);
  const callsDone = calls.length - open.length;
  return {
    stages: st, files, filesDone,
    newEpcs: open.filter((e) => e.kind === "new").length, followUps: open.filter((e) => e.kind === "followup").length,
    calls: calls.length, callsDone, total: files + calls.length, done: filesDone + callsDone,
  };
}

/** The next thing to do: the first open file in chase order, then the first open EPC. */
export type Next = { t: LoanTask } | { e: EpcTask } | null;
export function nextItem(stages: StageGroup[], calls: EpcTask[]): Next {
  for (const s of stages) { const t = s.tasks.find((x) => !x.done); if (t) return { t }; }
  const e = calls.find((x) => !x.done);
  return e ? { e } : null;
}

// ── The lines ──
export const greetingMsg = (name: string): Msg =>
  [both(`Good ${dayPart()}${name ? `, ${name}` : ""}! I hope you have a wonderful day today.`)];

export function overviewMsg(f: DayFacts): Msg {
  const bits: string[] = [];
  const files = f.files - f.filesDone;
  if (files) bits.push(`${plural(files, "loan file")} to chase for documents`);
  if (f.newEpcs) bits.push(`${plural(f.newEpcs, "EPC service call")}`);
  if (f.followUps) bits.push(`${plural(f.followUps, "follow-up call")}`);
  if (!bits.length) return [both(f.total ? "Everything on today's list is already done." : "Nothing is pending for you today. Enjoy a calm, happy day!")];
  return [both(`Today you have ${list(bits)}.`)];
}

const OPENERS = ["First", "Next", "Then", "After that", "Also"];
/** The opener of section i of n: First, Next, Then … And finally (none when alone). */
const opener = (i: number, n: number) => (n === 1 ? "" : i === n - 1 ? "And finally" : OPENERS[Math.min(i, OPENERS.length - 1)]);
const lead = (op: string, subject: string) => (op ? `${op}, ${subject}` : cap(subject));

const STAGE_LINE: Record<TrackStage, { subject: string; line: (n: number) => string }> = {
  second: { subject: "the 2nd disbursement", line: (n) => `${plural(n, "file")} ${n === 1 ? "is" : "are"} waiting for completion documents` },
  first: { subject: "the 1st disbursement", line: (n) => `${plural(n, "file")} ${n === 1 ? "needs its" : "need their"} 1st tranche documents` },
  approval: { subject: "approval", line: (n) => `${plural(n, "file")} ${n === 1 ? "needs" : "need"} approval papers — the sanction letter, disbursement advice or details` },
  lender: { subject: "sent to lender", line: (n) => `${plural(n, "file")} ${n === 1 ? "has" : "have"} a request from the lender` },
  login: { subject: "document pending", line: (n) => `${plural(n, "file")} ${n === 1 ? "needs" : "need"} documents before login` },
};
export function stageMsg(s: StageFacts, i: number, n: number): Msg {
  const L = STAGE_LINE[s.key];
  if (!s.open) return [both(`${lead(opener(i, n), L.subject)} is all done already.`)];
  const wait = s.oldest >= 2 ? ` ${s.open === 1 ? "It has" : "The oldest has"} waited ${s.oldest} days.` : "";
  return [both(`${lead(opener(i, n), L.subject)}: ${L.line(s.open)}.${wait}`)];
}

export function callsMsg(f: DayFacts, i: number, n: number, failed: boolean): Msg {
  const subject = "your EPC service calls";
  if (failed) return [both("I couldn't load your EPC service calls just now.")];
  if (!f.newEpcs && !f.followUps) return [both(`${lead(opener(i, n), subject)} are all done already.`)];
  const bits = [f.newEpcs ? `${plural(f.newEpcs, "EPC")} today` : "", f.followUps ? plural(f.followUps, "follow-up") : ""].filter(Boolean);
  return [both(`${lead(opener(i, n), subject)}: ${bits.join(", and ")}.`)];
}

export const closeMsg = (files: boolean): Msg =>
  [both(`Tap the arrow on ${files ? "a file" : "an EPC"} to start. Let's make it a great day!`)];

/** The day's brief, in order: the overview, each stage (with its card), the calls
 *  (with theirs), the close. An empty day: one happy line. */
export type BriefLine = { msg: Msg; card?: { kind: "stage"; key: TrackStage } | { kind: "calls" } };
export function brief(f: DayFacts, callsFailed: boolean): BriefLine[] {
  const out: BriefLine[] = [{ msg: overviewMsg(f) }];
  if (!f.total && !callsFailed) return out;
  const n = f.stages.length + (f.calls || callsFailed ? 1 : 0);
  f.stages.forEach((s, i) => out.push({ msg: stageMsg(s, i, n), card: { kind: "stage", key: s.key } }));
  if (f.calls || callsFailed) out.push({ msg: callsMsg(f, n - 1, n, callsFailed), card: callsFailed ? undefined : { kind: "calls" } });
  if (f.done < f.total) out.push({ msg: closeMsg(f.files > f.filesDone) });
  return out;
}

export function revisitMsg(name: string, done: number, total: number): Msg {
  const hi = `Welcome back${name ? `, ${name}` : ""}.`;
  if (!total) return [both(`${hi} Nothing is pending today.`)];
  if (done >= total) return [both(`${hi} All ${total} are done for today.`)];
  return [both(`${hi} ${done} of ${total} done. Let's keep going!`)];
}

export const stageDoneMsg = (key: TrackStage | "calls"): Msg =>
  [both(key === "calls" ? "Service calls are all done. Well done!" : `${TRACK_STAGES.find((s) => s.key === key)!.label} is all done. Well done!`)];

export const allDoneMsg = (name: string): Msg =>
  [both(`Wonderful work${name ? `, ${name}` : ""}! You've completed your daily tasks for today.`)];

// ── Quick replies ──
export const QUICK = [
  { key: "next", label: "What's next?" },
  { key: "progress", label: "How am I doing?" },
  { key: "again", label: "Read it again" },
] as const;
export type QuickKey = (typeof QUICK)[number]["key"];

const STAGE_SAY: Record<TrackStage, string> = { second: "2nd disbursement", first: "1st disbursement", approval: "approval", lender: "sent to lender", login: "document pending" };
export function nextMsg(n: Next): Msg {
  if (!n) return [both("Everything is done for today. You're all clear!")];
  if ("t" in n) {
    const { t } = n;
    const days = daysIn(t);
    const label = TRACK_STAGES.find((s) => s.key === t.stage)!.label;
    const id = t.row?.displayId ? ` (${t.row.displayId})` : "";
    const trade = t.c?.epcTrade ?? null;
    const amt = t.c && t.c.amount >= 1e5 ? `${sayAmount(t.c.amount)} ` : "";
    const what = `${amt}${STAGE_SAY[t.stage]} file`;
    const waited = days == null ? "" : ` It has waited ${plural(days, "day")}${t.missing ? `, with ${plural(t.missing, "document")} missing` : ""}.`;
    return [{
      show: `Next: ${t.c?.name ?? "a file"}${id}, ${label.toLowerCase()}${days == null ? "" : `, ${plural(days, "day")}`}${trade ? `, from ${trade}` : ""}.`,
      say: `Next is ${an(what)} ${what}${trade ? ` from ${sayName(trade)}` : ""}.${waited}`,
    }];
  }
  const { e } = n;
  const people = plural(e.tasks.filter((x) => !x.calledToday).length || e.tasks.length, "person", "people");
  return [{
    show: `Next: your ${e.kind === "followup" ? "follow-up" : "service"} call to ${e.epc.name}${e.epc.city ? `, ${e.epc.city}` : ""} — ${people}.`,
    say: e.kind === "followup" ? `Next is a follow-up service call, ${people} to call.` : `Next is a service call to one of today's new EPCs, ${people} to call.`,
  }];
}

export function progressMsg(f: DayFacts): Msg {
  if (!f.total) return [both("Nothing is on today's list. Enjoy the calm!")];
  if (f.done >= f.total) return [both(`All ${f.total} done. You've completed your daily tasks for today!`)];
  if (!f.done) return [both(`Nothing ticked yet, and ${f.total} to go. Let's start with the first one!`)];
  const split = f.files && f.calls ? `: ${f.filesDone} of ${plural(f.files, "file")} and ${f.callsDone} of ${plural(f.calls, "call")}` : "";
  const cheer = f.done * 2 === f.total ? " Halfway there. Keep going!" : f.done * 2 > f.total ? " More than halfway there!" : " Keep going, you're doing well!";
  return [both(`You've done ${f.done} of ${f.total}${split}.${cheer}`)];
}

/** Read it again: the day as it stands now, in one message. */
export const replayMsg = (f: DayFacts, callsFailed: boolean): Msg => brief(f, callsFailed).flatMap((l) => l.msg);

/** A tap on CC Robo. */
const CHEERS = [
  "Beep boop! You've got this.",
  "Hello! I'm right here with you.",
  "One file at a time. You're doing great!",
  "High five!",
  "Hee hee, that tickles!",
  "Let's tick one more together!",
];
export const cheerMsg = (i: number): Msg => [both(CHEERS[i % CHEERS.length])];
