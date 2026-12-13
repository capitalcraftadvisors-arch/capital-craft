"use client";

// Task Manager → My Day → Tracking (the user, 12/12/2026): today's loan files per
// stage, in chase order (2nd disbursement > 1st disbursement > Approval > Sent to
// lender > Document pending). Each file = its documents as a bar (in the system,
// received by hand, missing — a tap marks one received by hand) + View, Called EPC
// and Message EPC. All in, called or messaged → Done, and CC Robo's tick fills too.
// Reads nothing itself: the day comes from useTrackDay.

import { Fragment, useEffect, useId, useRef, useState } from "react";
import StepTracker, { type TrackerStep } from "@/components/StepTracker";
import { fmtDate, fmtDateTime } from "@/lib/dates";
import { tel } from "@/lib/gozerobils";
import { notify } from "@/lib/notify";
import { TRACK_STAGES, missingOf, toUploadOf, type StepState, type TrackStage } from "@/lib/stage-docs";
import type { DoneHow } from "@/lib/track-day";
import { waTel } from "@/lib/wa-link";
import FollowUpDate from "./FollowUpDate";
import type { LoanTask, TrackDay } from "./use-track-day";

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-teal-700/50 focus-visible:ring-offset-1";
const BTN = `inline-flex items-center justify-center rounded-lg px-3 py-1.5 min-h-[44px] sm:min-h-0 text-[12px] font-semibold whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`;
const PRIMARY = `${BTN} bg-teal-700 text-white hover:bg-[#0c5f58]`;
const SECONDARY = `${BTN} border border-line bg-white text-text-mid hover:bg-bg-tint`;
const CHIP = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap";
const BLINK = "motion-safe:animate-pulse !bg-[#cdeee4]";
// The table's own zebra, set per file so an open "Will send by" row keeps it.
const STRIPE = "color-mix(in srgb, var(--acc-page, #e6f5ed) 45%, white)";

const STATE: Record<StepState, TrackerStep["state"]> = { in: "done", hand: "hand", na: "warn", missing: "todo" };
const DONE_HOW: Record<DoneHow, string> = { docs: "All in", by_call: "Called EPC", by_message: "Messaged", moved: "Moved", closed: "Closed" };

const caseId = (t: LoanTask) => t.pick.case_id ?? String(t.pick.id);

function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const sync = () => setOn(m.matches);
    sync();
    m.addEventListener("change", sync);
    return () => m.removeEventListener("change", sync);
  }, [query]);
  return on;
}

export default function TrackingTab({ todayStr, day, members, member, onMember, stage, onStage, focus, onView, onMessageEpc }: {
  todayStr: string;
  day: TrackDay;
  members: { id: string; name: string }[];
  member: string | null;
  onMember: (id: string) => void;
  stage: TrackStage;
  onStage: (s: TrackStage) => void;
  /** A file opened from CC Robo's arrow: scrolled to and blinking for a moment. */
  focus: string | null;
  onView: (t: LoanTask) => void;
  onMessageEpc: (t: LoanTask) => void;
}) {
  const uid = useId();
  const wide = useMedia("(min-width: 1024px)");   // table, else cards — the id goes on the one shown
  const coarse = useMedia("(pointer: coarse)");   // a phone: Called EPC dials
  const ready = day.status === "ready";
  const group = day.stages.find((g) => g.key === stage);
  const tasks = group?.tasks ?? [];

  // Stage pills: a tab list (arrow keys), the active one kept in view on phones.
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const n = day.stages.length;
    const j = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n
      : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    onStage(day.stages[j].key);
    tabs.current[j]?.focus();
  };
  useEffect(() => {
    const el = tabs.current[TRACK_STAGES.findIndex((s) => s.key === stage)];
    const box = el?.parentElement;
    if (el && box && box.scrollWidth > box.clientWidth) box.scrollTo({ left: el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2 });
  }, [stage]);

  // The file from CC Robo: into view, blinking ~2.6s.
  const [blink, setBlink] = useState<string | null>(focus);
  useEffect(() => { if (focus) setBlink(focus); }, [focus]);
  useEffect(() => {
    if (!blink || !ready) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(`track-${blink}`)?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    const t = setTimeout(() => setBlink(null), 2600);
    return () => clearTimeout(t);
  }, [blink, ready, wide, stage]);

  // Received by hand: one file at a time.
  const [handBusy, setHandBusy] = useState<string | null>(null);
  const hand = async (t: LoanTask, key: string) => {
    if (handBusy) return;
    setHandBusy(caseId(t));
    try { await day.toggleHand(t, key); } finally { setHandBusy(null); }
  };
  const bar = (t: LoanTask): TrackerStep[] => t.steps.map((s) => ({
    key: s.key, label: s.label, short: s.short, state: s.reminder && s.state === "hand" ? "done" : STATE[s.state], optional: s.optional,
    onToggle: s.byHand && !day.readOnly && s.state !== "in" && t.c ? () => void hand(t, s.key) : undefined,
  }));

  // Called EPC → an optional "Will send by" date under the file.
  const [calling, setCalling] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ id: string; date: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const called = async (t: LoanTask) => {
    if (calling) return;
    const id = caseId(t);
    setCalling(id);
    const ok = await day.calledEpc(t).catch(() => false);
    setCalling(null);
    if (ok) setAsk({ id, date: "" });
  };
  const closeAsk = (id: string) => {
    setAsk(null);
    // Back to the file's Called EPC (the one on screen: table or card).
    Array.from(document.querySelectorAll<HTMLElement>(`[data-called="${id}"]`)).find((el) => el.offsetParent)?.focus();
  };
  const savePromise = async (t: LoanTask) => {
    if (!ask?.date || saving) return;
    setSaving(true);
    const ok = await day.promise(t, ask.date).catch(() => false);
    setSaving(false);
    if (!ok) return;
    notify.success("Saved");
    closeAsk(caseId(t));
  };
  const promiseFor = (t: LoanTask) => (!day.readOnly && t.c && ask?.id === caseId(t) ? (
    <WillSendBy todayStr={todayStr} date={ask.date} busy={saving}
      onDate={(date) => setAsk((a) => (a ? { ...a, date } : a))}
      onSave={() => void savePromise(t)} onClose={() => closeAsk(caseId(t))} />
  ) : null);

  const actions = (t: LoanTask, full: boolean) => (
    <Actions t={t} readOnly={day.readOnly} coarse={coarse} busy={calling === caseId(t)} full={full}
      onView={() => onView(t)} onCalled={() => void called(t)} onMessage={() => onMessageEpc(t)} />
  );
  const doneN = tasks.filter((t) => t.done).length;

  return (
    <div>
      <div className="flex items-center gap-3 mb-3">
        <div role="tablist" aria-label="Stages"
          className="relative flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto -mx-1 px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {day.stages.map((g, i) => {
            const on = g.key === stage;
            const n = g.tasks.filter((t) => t.done).length;
            const all = n === g.tasks.length && n > 0;
            return (
              <button key={g.key} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab"
                id={`${uid}-tab-${g.key}`} aria-selected={on} aria-controls={`${uid}-panel`} tabIndex={on ? 0 : -1}
                onClick={() => onStage(g.key)} onKeyDown={(e) => onTabKey(e, i)}
                className={[`shrink-0 inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 min-h-[44px] sm:min-h-0 text-[12.5px] font-semibold whitespace-nowrap transition-colors ${FOCUS}`,
                  on ? "bg-teal-700 border-teal-700 text-white shadow-sm" : "bg-white border-line text-text-mid hover:bg-bg-tint"].join(" ")}>
                {g.label}
                {ready && (
                  <>
                    <span aria-hidden="true" className={["text-[10.5px] font-bold px-1.5 py-px rounded-full tabular-nums",
                      on ? "bg-white/20 text-white" : all ? "bg-[#e3f5ec] text-[#178a5c]" : "bg-grey-pill text-slate-700"].join(" ")}>
                      {n}/{g.tasks.length}
                    </span>
                    <span className="sr-only">, {n} of {g.tasks.length} done</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
        {members.length > 0 && (
          <select value={member ?? ""} onChange={(e) => onMember(e.target.value)} aria-label="Whose day"
            className="shrink-0 max-w-[40%] sm:max-w-none rounded-lg border border-line bg-white px-2.5 py-1.5 min-h-[44px] sm:min-h-0 text-[12px] font-medium text-text outline-none focus:border-teal-700 cursor-pointer">
            {!members.some((m) => m.id === member) && <option value="" disabled hidden>—</option>}
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
      </div>

      <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${stage}`} aria-busy={day.status === "loading"}>
        {/* Keyed by stage: a switch isn't announced, a file turning Done is. */}
        <p key={stage} aria-live="polite" className="sr-only">{ready ? `${doneN} of ${tasks.length} done` : ""}</p>

        {day.status === "failed" ? (
          <div role="alert" className="flex items-center gap-3 flex-wrap rounded-xl border border-line bg-white px-4 py-3">
            <span className="text-[13px] text-text-mid">Couldn&rsquo;t load today&rsquo;s list.</span>
            <button type="button" onClick={day.retry} className={SECONDARY}>Try again</button>
          </div>
        ) : !ready ? (
          <Skeleton />
        ) : tasks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-[13px] text-text-muted">Nothing here today.</p>
        ) : (
          <>
            {/* lg+: the table */}
            <div className="hidden lg:block rounded-xl border bg-white overflow-x-auto cc-table-card">
              <table className="w-full text-[13px] cc-table">
                <thead>
                  <tr>
                    <th scope="col" className="text-left px-4 py-2.5">Borrower</th>
                    <th scope="col" className="text-left px-3 py-2.5 w-[38%]">Documents</th>
                    <th scope="col" className="text-left px-3 py-2.5">Now</th>
                    <th scope="col" className="text-left px-3 py-2.5">Last update</th>
                    <th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t, i) => {
                    const id = caseId(t);
                    const sendBy = promiseFor(t);
                    const bg = { backgroundColor: i % 2 ? STRIPE : "#fff" };
                    return (
                      <Fragment key={t.pick.id}>
                        <tr id={wide ? `track-${id}` : undefined} style={bg}
                          className={[!t.c ? "opacity-60" : "", sendBy ? "!border-b-0" : "", blink === id ? BLINK : ""].join(" ")}>
                          <td className="px-4 py-3 align-middle"><Who t={t} /></td>
                          <td className="px-3 py-3 align-middle">
                            <Bar t={t} steps={bar(t)} labels={t.steps.length <= 6 ? "below" : "none"} busy={handBusy === id} />
                          </td>
                          <td className="px-3 py-3 align-middle"><Now t={t} todayStr={todayStr} /></td>
                          <td className="px-3 py-3 align-middle whitespace-nowrap tabular-nums text-text-mid">
                            {t.c?.lastContactedAt ? fmtDateTime(t.c.lastContactedAt) : "—"}
                          </td>
                          <td className="px-4 py-3 align-middle text-right">{actions(t, false)}</td>
                        </tr>
                        {sendBy && (
                          <tr style={bg}>
                            <td colSpan={5} className="px-4 pb-3 pt-0">{sendBy}</td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Below lg: a card per file */}
            <ul className="lg:hidden space-y-3">
              {tasks.map((t) => {
                const id = caseId(t);
                const sendBy = promiseFor(t);
                return (
                  <li key={t.pick.id} id={wide ? undefined : `track-${id}`}
                    className={["rounded-xl border border-line bg-white p-4 shadow-sm", !t.c ? "opacity-60" : "", blink === id ? BLINK : ""].join(" ")}>
                    <Who t={t} />
                    <div className="mt-3"><Bar t={t} steps={bar(t)} labels="none" busy={handBusy === id} /></div>
                    <div className="mt-3"><Now t={t} todayStr={todayStr} /></div>
                    <div className="mt-3">{actions(t, true)}</div>
                    {sendBy && <div className="mt-3">{sendBy}</div>}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function Who({ t }: { t: LoanTask }) {
  const displayId = t.row?.displayId ?? null;
  const epc = t.c?.epcTrade ?? t.c?.epcName ?? null;
  const sub = [t.c ? displayId : null, epc].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 lg:max-w-[240px]">
      <div className="font-semibold text-text truncate">{t.c?.name ?? displayId ?? "—"}</div>
      {sub && <div className="text-[11.5px] text-text-muted truncate">{sub}</div>}
    </div>
  );
}

function Bar({ t, steps, labels, busy }: { t: LoanTask; steps: TrackerStep[]; labels: "below" | "none"; busy: boolean }) {
  if (!steps.length) return <span className="text-text-muted">—</span>;
  const n = t.steps.filter((s) => s.state === "in").length;
  return <StepTracker steps={steps} tone="teal" labels={labels} disabled={busy} ariaLabel={`Documents: ${n} of ${steps.length} in`} />;
}

function Now({ t, todayStr }: { t: LoanTask; todayStr: string }) {
  const miss = t.done ? [] : missingOf(t.steps);
  const up = toUploadOf(t.steps);
  const by = t.c?.followUpAt && t.c.followUpAt > todayStr ? t.c.followUpAt : null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 min-w-0 lg:max-w-[260px]">
      {!t.c ? (
        <span className={`${CHIP} bg-grey-chip text-text-muted`}>Closed</span>
      ) : t.done ? (
        <>
          <span className={`${CHIP} bg-[#e3f5ec] text-[#178a5c]`}>
            <svg aria-hidden="true" viewBox="0 0 12 12" className="w-3 h-3"><path d="M2.5 6.3l2.3 2.2 4.7-4.9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Done
          </span>
          <span className="text-[11.5px] text-text-muted">{DONE_HOW[t.done]}</span>
        </>
      ) : miss.length ? (
        <>
          <span className={`${CHIP} bg-warn-tint text-warn-ink`}>{miss.length} missing</span>
          <span className="text-[12px] text-text-mid truncate" title={miss.map((s) => s.label).join(", ")}>
            {miss[0].label}{miss.length > 1 ? ` +${miss.length - 1} more` : ""}
          </span>
        </>
      ) : (
        <span className="text-text-muted">—</span>
      )}
      {up.length > 0 && <span className={`${CHIP} bg-teal-700/10 text-teal-700`} title={up.map((s) => s.label).join(", ")}>Upload {up.length}</span>}
      {by && <span className="text-[11.5px] text-text-muted tabular-nums">By {fmtDate(by)}</span>}
    </div>
  );
}

function Actions({ t, readOnly, coarse, busy, full, onView, onCalled, onMessage }: {
  t: LoanTask; readOnly: boolean; coarse: boolean; busy: boolean; full: boolean;
  onView: () => void; onCalled: () => void; onMessage: () => void;
}) {
  const act = !readOnly && !!t.c;
  const ten = act && coarse ? waTel(t.c?.epcMobile) : "";
  const callCls = `${t.done ? SECONDARY : PRIMARY}${full ? " w-full" : ""}`;
  const w = full ? " w-full" : "";
  return (
    <div className={full ? `grid gap-2 ${act ? "grid-cols-3" : "grid-cols-1"}` : "inline-flex items-center gap-2"}>
      <button type="button" onClick={onView} className={SECONDARY + w}>View</button>
      {act && (ten ? (
        <a href={tel(ten)} onClick={onCalled} data-called={caseId(t)} aria-busy={busy} className={callCls}>Call EPC</a>
      ) : (
        <button type="button" onClick={onCalled} disabled={busy} aria-busy={busy} data-called={caseId(t)} className={callCls}>
          {busy ? "Saving…" : "Called EPC"}
        </button>
      ))}
      {act && <button type="button" onClick={onMessage} className={SECONDARY + w}>Message EPC</button>}
    </div>
  );
}

function WillSendBy({ todayStr, date, busy, onDate, onSave, onClose }: {
  todayStr: string; date: string; busy: boolean;
  onDate: (d: string) => void; onSave: () => void; onClose: () => void;
}) {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-white px-3 py-2.5 text-left">
      <span id={labelId} className="text-[12px] font-semibold text-text-mid">Will send by</span>
      <FollowUpDate value={date} onChange={onDate} todayStr={todayStr} disabled={busy} />
      <span className="flex items-center gap-1.5 ml-auto">
        <button type="button" onClick={onSave} disabled={!date || busy} className={PRIMARY}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
          className={`inline-flex items-center justify-center w-11 h-11 sm:w-8 sm:h-8 rounded-lg text-[15px] text-text-muted hover:text-text hover:bg-bg-tint ${FOCUS}`}>
          <span aria-hidden="true">✕</span>
        </button>
      </span>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="rounded-xl border border-line bg-white">
      <span className="sr-only">Loading…</span>
      <div className="motion-safe:animate-pulse" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-6 px-4 py-4 border-b border-cc-row-line-soft last:border-0">
            <div className="space-y-2 lg:w-48 shrink-0">
              <div className="h-3 w-32 rounded bg-grey-line" />
              <div className="h-2.5 w-20 rounded bg-grey-line" />
            </div>
            <div className="flex items-center flex-1">
              {[0, 1, 2, 3, 4, 5].map((j) => (
                <Fragment key={j}>
                  <span className="w-4 h-4 rounded-full bg-grey-line shrink-0" />
                  {j < 5 && <span className="h-0.5 flex-1 mx-1 bg-grey-line" />}
                </Fragment>
              ))}
            </div>
            <div className="h-5 w-24 rounded-full bg-grey-line" />
            <div className="h-8 w-56 rounded-lg bg-grey-line hidden lg:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
