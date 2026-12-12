"use client";

// Task Manager → My Day, the main admin only: CC Robo shows his own queue — the
// loans waiting for his check (the oldest, biggest first; each opens on the stage to
// check), how many he sent back that the team hasn't fixed yet, and the insurance
// applications that are his. The Robo tab's look (12/12/2026); speaks only when
// asked (Play), never a customer's name; voice on / off kept like the Robo tab.

import { useMemo, type ReactNode } from "react";
import type { OpsCase } from "@/lib/ops-board";
import { REVIEW_LABEL, REVIEW_TAB } from "@/lib/review";
import { rupeesShort } from "@/lib/money";
import { isClosedLoan, lane } from "./rules";
import RoboAvatar from "./RoboAvatar";
import { VoiceButtons, caseKey, sayAmount, sayName, useRoboMute, useRoboVoice } from "./cc-robo";
import { an, dayLine, dayPart, plural } from "./robo-script";

const CHECKS = 10;    // checks listed (the rest counted)
const INSURANCE = 5;  // insurance applications listed

const days = (c: OpsCase) => Math.max(1, Math.floor(c.stageHours / 24));
const pendingOf = (c: OpsCase) => c.reviews?.find((v) => v.status === "pending");

export default function AdminRobo({ items, name, meId, todayStr, onOpen }: {
  items: OpsCase[]; name: string; meId: string | null; todayStr: string; onOpen: (href: string) => void;
}) {
  const { checks, sentBack, insurance } = useMemo(() => ({
    checks: items.filter((c) => c.source === "loan" && !!pendingOf(c)).sort((a, b) => days(b) * b.amount - days(a) * a.amount),
    sentBack: items.filter((c) => c.source === "loan" && !isClosedLoan(c) && c.reviews?.some((v) => v.status === "sent_back")).length,
    insurance: items.filter((c) => c.source === "insurance" && c.ownerUserId === meId && lane(c, todayStr) !== "wait"),
  }), [items, meId, todayStr]);

  const [muted, setMuted] = useRoboMute(meId);
  const { canSpeak, speaking, blocked, say, stop } = useRoboVoice();
  const n = checks.length;
  const hi = `Good ${dayPart()}${name ? `, ${name}` : ""}!`;
  const waits = n ? `${plural(n, "file")} ${n === 1 ? "waits" : "wait"} for your check.` : "No file waits for your check.";
  const back = sentBack ? `${sentBack} sent back ${sentBack === 1 ? "is" : "are"} with the team.` : "";
  const ins = insurance.length ? `${plural(insurance.length, "insurance application")} ${insurance.length === 1 ? "is" : "are"} yours.` : "";
  // Said: counts, the check's name, the amount and the EPC's business name — no customer.
  const first = checks[0];
  const firstLine = first ? (() => {
    const what = `${first.amount >= 1e5 ? `${sayAmount(first.amount)} ` : ""}file`;
    const from = sayName(first.epcTrade) ? ` from ${sayName(first.epcTrade)}` : "";
    return `First, the ${REVIEW_LABEL[pendingOf(first)!.item].toLowerCase()} of ${an(what)} ${what}${from}. It has waited ${plural(days(first), "day")}.`;
  })() : "";
  const line = [hi, waits, firstLine, back, ins].filter(Boolean).join(" ");

  const open = (c: OpsCase) => {
    const v = pendingOf(c);
    onOpen(v ? `${c.href}?tab=${REVIEW_TAB[v.item]}` : c.href);
  };

  return (
    <section aria-label="CC Robo" className="mx-auto mb-6 w-full max-w-[760px]">
      <header className="flex items-center gap-3 border-b border-line/80 pb-3">
        <RoboAvatar mood={speaking ? "talking" : muted ? "muted" : n ? "idle" : "happy"} size={44} label="CC Robo" />
        <div className="min-w-0">
          <p className="text-[14.5px] font-bold leading-tight text-text">CC Robo</p>
          <p className="truncate text-[12px] text-text-muted">{dayLine(todayStr)}</p>
        </div>
        {canSpeak && (
          <span className="ml-auto flex items-center">
            <VoiceButtons muted={muted} blocked={blocked} onRepeat={() => say(line)} onToggleMute={() => { if (!muted) stop(); setMuted(!muted); }} />
          </span>
        )}
      </header>

      <div className="flex gap-3 pt-6">
        <div className="w-8 shrink-0 pt-0.5"><RoboAvatar mood="idle" size={30} still label="" /></div>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-7 text-text">
            {hi} {waits}
            {back && <span className="text-text-mid"> {back}</span>}
            {ins && <span className="text-text-mid"> {ins}</span>}
          </p>
          {n > 0 && (
            <List title="Waiting for your check" count={n} more={n - CHECKS}>
              {checks.slice(0, CHECKS).map((c) => (
                <Row key={caseKey(c)} c={c} sub={[REVIEW_LABEL[pendingOf(c)!.item], c.lender, c.epcName]} onOpen={() => open(c)} />
              ))}
            </List>
          )}
          {insurance.length > 0 && (
            <List title="Insurance" count={insurance.length} more={insurance.length - INSURANCE}>
              {insurance.slice(0, INSURANCE).map((c) => (
                <Row key={caseKey(c)} c={c} sub={[c.statusLabel, c.epcName]} onOpen={() => open(c)} />
              ))}
            </List>
          )}
        </div>
      </div>
    </section>
  );
}

function List({ title, count, more, children }: { title: string; count: number; more: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-3 overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-line bg-bg-soft px-4 py-2.5">
        <h3 className="text-[13px] font-bold text-text">{title}</h3>
        <span className="text-[12px] tabular-nums text-text-muted">{count}</span>
      </div>
      <ul className="divide-y divide-line">{children}</ul>
      {more > 0 && <p className="border-t border-line px-4 py-2 text-[12px] text-text-muted">+{more} more</p>}
    </section>
  );
}

function Row({ c, sub, onOpen }: { c: OpsCase; sub: (string | null)[]; onOpen: () => void }) {
  const d = days(c);
  return (
    <li>
      <button type="button" onClick={onOpen}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-bg-soft outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700/50 max-sm:min-h-[44px]">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-text">{c.name}{c.amount > 0 ? ` · ${rupeesShort(c.amount)}` : ""}</span>
          <span className="block truncate text-[12px] text-text-muted">{sub.filter(Boolean).join(" · ")}</span>
        </span>
        <span className="shrink-0 text-[12px] font-semibold tabular-nums text-text-mid">{plural(d, "day")}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-teal-700"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </button>
    </li>
  );
}
