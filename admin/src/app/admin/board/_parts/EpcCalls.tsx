"use client";

// Task Manager → My Day → EPC Calls: the monthly service call to every EPC and each
// of its people (lib/epc-calls, 0155). Follow-ups first, then today's 6–7 new
// people, whole EPCs at a time; each person's row has WhatsApp, Follow up and Done. One read when the
// tab opens; a logged call joins the list in hand. The database sends only what the
// signed-in member may see: an RM her own, a Manager his own + his RMs'.

import { useEffect, useId, useMemo, useState } from "react";
import DateField from "@/components/ui/DateField";
import Modal, { OVERLAY, BACKDROP } from "@/components/ui/Modal";
import { addDays, fmtDate } from "@/lib/dates";
import { notify } from "@/lib/notify";
import { waTel, waUrl } from "@/lib/wa-link";
import {
  CALL_ISSUES, CALL_NEXT_IN, CALL_OUTCOMES, CALL_OUTCOME_LABEL, CALL_REASONS, CALL_ROLE_LABEL, DAILY_NEW,
  buildCallDay, fetchCallBoard, logEpcCall, tagCounts, withCall,
  type CallBoard, type CallOutcome, type CallTask, type EpcCall,
} from "@/lib/epc-calls";
import { dayLabel } from "./rules";

const BTN = "text-[12px] font-semibold px-3 py-1.5 rounded-lg border";
const PRIMARY = "text-[12px] font-semibold px-4 py-2 rounded-lg bg-teal-700 text-white hover:bg-[#0c5f58] disabled:opacity-50";
const SECONDARY = "text-[12px] font-semibold px-3.5 py-2 rounded-lg border border-line text-text-mid hover:bg-bg-tint";
const CHIP = "px-3 py-1.5 rounded-full text-[12px] font-semibold border";
type OnLog = (t: CallTask, mode: "done" | "followup") => void;

export default function EpcCalls({ meId, todayStr }: { meId: string | null; todayStr: string }) {
  const [board, setBoard] = useState<CallBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null); // "all" | a caller's id; default: my own
  const [logFor, setLogFor] = useState<{ t: CallTask; mode: "done" | "followup" } | null>(null);
  const onLog: OnLog = (t, mode) => setLogFor({ t, mode });

  useEffect(() => {
    let live = true;
    fetchCallBoard().then((b) => { if (live) setBoard(b); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);

  const callers = useMemo(() => board?.callers ?? [], [board]);
  const scope = picked ?? (callers.some((c) => c.id === meId) && meId ? meId : "all");
  const nameOf = (id: string) => callers.find((c) => c.id === id)?.name ?? "—";
  const day = useMemo(() => {
    if (!board) return null;
    const whole = buildCallDay(board, scope === "all" ? null : scope, todayStr);
    // Everyone = each caller's own day, side by side.
    const parts = scope === "all" ? callers.map((c) => buildCallDay(board, c.id, todayStr)) : [whole];
    return {
      whole,
      followUps: parts.flatMap((p) => p.followUps),
      batch: parts.flatMap((p) => p.batch),
      more: parts.flatMap((p) => p.more),
    };
  }, [board, callers, scope, todayStr]);

  if (error) return <p className="text-[13px] text-danger-ink">{error}</p>;
  if (!board || !day) return <p className="text-text-muted">Loading…</p>;

  const left = [...day.followUps, ...day.batch].filter((t) => !t.calledToday).length;
  const showCaller = scope === "all";
  const w = day.whole;
  const issues = tagCounts(w.monthCalls, "issues").filter((t) => t.key !== "none");
  const reasons = tagCounts(w.monthCalls, "reasons").filter((t) => t.key !== "growing");
  const onSaved = (call: EpcCall) => { setBoard((b) => (b ? withCall(b, call) : b)); setLogFor(null); notify.success("Saved"); };

  return (
    <div>
      <div className="mb-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">{dayLabel(todayStr)}</p>
        <div className="flex items-center gap-3 flex-wrap mt-1">
          <h2 className="text-[22px] font-display font-bold text-text">EPC Calls</h2>
          <span className="text-[13px] text-text-muted">· {left} to call today{w.doneToday > 0 ? ` · ${w.doneToday} done` : ""}</span>
          {callers.length > 1 && (
            <select value={scope} onChange={(e) => setPicked(e.target.value)} aria-label="Whose calls"
              className="ml-auto rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-medium text-text outline-none focus:border-teal-700 cursor-pointer">
              <option value="all">Everyone</option>
              {callers.map((c) => <option key={c.id} value={c.id}>{c.id === meId ? "Me" : c.name}</option>)}
            </select>
          )}
        </div>
      </div>

      <div className="lg:flex lg:gap-5 items-start">
        <div className="flex-1 min-w-0 space-y-4">
          {day.followUps.length === 0 && day.batch.length === 0 && day.more.length === 0 ? (
            <div className="text-[13px] text-text-muted border border-dashed border-line rounded-lg p-10 text-center">
              Every EPC has had its call this month. 🎉
            </div>
          ) : (
            <>
              {day.followUps.length > 0 && (
                <Section title="Follow-ups" count={day.followUps.length}>
                  {day.followUps.map((t) => <PersonRow key={t.key} t={t} withEpc caller={showCaller ? nameOf(t.caller) : null} onLog={onLog} />)}
                </Section>
              )}
              {day.batch.length > 0 && (
                <Section title="Today" count={day.batch.length} of={showCaller ? undefined : DAILY_NEW}>
                  <EpcGroups tasks={day.batch} showCaller={showCaller} nameOf={nameOf} onLog={onLog} />
                </Section>
              )}
              {day.more.length > 0 && (
                <Section title="Next" count={day.more.length}>
                  <EpcGroups tasks={day.more} showCaller={showCaller} nameOf={nameOf} onLog={onLog} />
                </Section>
              )}
            </>
          )}
        </div>

        <aside className="lg:w-72 shrink-0 mt-4 lg:mt-0 space-y-4">
          <div className="rounded-lg border border-line bg-white p-4">
            <p className="text-[12px] font-bold uppercase tracking-wide text-text-mid mb-3">This month</p>
            <Meter label="People reached" n={w.reached} of={w.people} />
            <Meter label="EPCs fully reached" n={w.epcsReached} of={w.epcs} />
          </div>
          <TagCard title="Issues with our team" rows={issues} labels={CALL_ISSUES} color="#b42318" />
          <TagCard title="Why business isn't growing" rows={reasons} labels={CALL_REASONS} color="#185fa5" />
        </aside>
      </div>

      {logFor && <CallPopup t={logFor.t} mode={logFor.mode} todayStr={todayStr} onSaved={onSaved} onClose={() => setLogFor(null)} />}
    </div>
  );
}

function Section({ title, count, of, children }: { title: string; count: number; of?: number; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-white overflow-hidden cc-table-card">
      <div className="px-4 py-2.5 border-b border-line flex items-center gap-2">
        <span className="text-[13px] font-bold text-text">{title}</span>
        <span className="text-[10.5px] font-bold px-1.5 rounded-full bg-grey-pill text-slate-700">{of ? `${count}/${of}` : count}</span>
      </div>
      {children}
    </section>
  );
}

// People grouped under their EPC, with the EPC's loan figures (the reason for the call).
function EpcGroups({ tasks, showCaller, nameOf, onLog }: {
  tasks: CallTask[]; showCaller: boolean; nameOf: (id: string) => string; onLog: OnLog;
}) {
  const groups: CallTask[][] = [];
  for (const t of tasks) {
    const g = groups[groups.length - 1];
    if (g && g[0].epc.id === t.epc.id) g.push(t); else groups.push([t]);
  }
  return (
    <>
      {groups.map((g) => {
        const e = g[0].epc;
        return (
          <div key={e.id} className="border-b border-line last:border-0">
            <div className="px-4 py-2 bg-bg-soft flex items-center gap-2 flex-wrap text-[12px]">
              <span className="text-[13px] font-semibold text-text">{e.name}</span>
              {e.city && <span className="text-text-muted">{e.city}</span>}
              {showCaller && <span className="text-text-mid">· {nameOf(g[0].caller)}</span>}
              <span className="ml-auto text-text-mid">
                {e.loansTotal === 0 ? "No loans yet" : (
                  <>
                    <span className={e.loans90d === 0 ? "font-semibold text-danger-ink" : "font-semibold text-text"}>{e.loans90d}</span> loans in 90 days · last {fmtDate(e.lastLoanAt)}
                  </>
                )}
              </span>
            </div>
            {g.map((t) => <PersonRow key={t.key} t={t} caller={null} onLog={onLog} />)}
          </div>
        );
      })}
    </>
  );
}

function PersonRow({ t, withEpc, caller, onLog }: { t: CallTask; withEpc?: boolean; caller: string | null; onLog: OnLog }) {
  const ten = waTel(t.person.mobile);
  const last = t.calledToday ? t.last : null;
  const ok = last?.outcome === "connected";
  return (
    <div className={["px-4 py-2.5 flex items-center gap-3 flex-wrap border-b border-cc-row-line-soft last:border-0", last ? "bg-bg-soft/60" : ""].join(" ")}>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-text flex items-center gap-2">
          <span className="truncate">{t.person.name}</span>
          <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-grey-pill text-slate-700 shrink-0">{CALL_ROLE_LABEL[t.person.role]}</span>
        </div>
        <div className="text-[11.5px] text-text-muted truncate">
          {ten ? `+91 ${ten}` : "—"}
          {withEpc ? ` · ${t.epc.name}` : ""}
          {caller ? ` · ${caller}` : ""}
          {t.kind === "followup" && t.prev ? ` · ${CALL_OUTCOME_LABEL[t.prev.outcome]} ${fmtDate(t.prev.calledAt)}` : ""}
        </div>
      </div>
      {last && (
        <span className={["text-[11px] font-bold px-2 py-0.5 rounded-full", ok ? "bg-[#e3f5ec] text-[#178a5c]" : "bg-warn-tint text-warn-ink"].join(" ")}>
          {ok ? "✓ Done" : `${CALL_OUTCOME_LABEL[last.outcome]}${last.followUpOn ? ` · ${fmtDate(last.followUpOn)}` : ""}`}
        </span>
      )}
      <span className="flex items-center gap-2">
        {ten && <a href={waUrl(ten, "")} target="_blank" rel="noopener noreferrer" className={BTN + " border-whatsapp text-whatsapp hover:bg-whatsapp/[0.06]"}>WhatsApp</a>}
        {!ok && (
          <>
            <button type="button" onClick={() => onLog(t, "followup")} className={BTN + " border-teal-700 text-teal-700 hover:bg-teal-700/[0.06]"}>Follow up</button>
            <button type="button" onClick={() => onLog(t, "done")} className={BTN + " border-transparent bg-teal-700 text-white hover:bg-[#0c5f58]"}>Done</button>
          </>
        )}
      </span>
    </div>
  );
}

function Meter({ label, n, of }: { label: string; n: number; of: number }) {
  const pct = of ? Math.round((n / of) * 100) : 0;
  return (
    <div className="mb-3 last:mb-0">
      <div className="flex justify-between text-[12px] mb-1"><span className="text-text">{label}</span><span className="font-semibold text-text">{n} / {of}</span></div>
      <div className="h-2 rounded-full bg-grey-line overflow-hidden"><div className="h-full rounded-full bg-teal-700" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

// What the EPCs said on this month's calls, most-said first.
function TagCard({ title, rows, labels, color }: { title: string; rows: { key: string; n: number }[]; labels: Record<string, string>; color: string }) {
  if (!rows.length) return null;
  const max = Math.max(...rows.map((r) => r.n));
  return (
    <div className="rounded-lg border border-line bg-white p-4">
      <p className="text-[12px] font-bold uppercase tracking-wide text-text-mid mb-3">{title}</p>
      {rows.map((r) => (
        <div key={r.key} className="mb-2.5 last:mb-0">
          <div className="flex justify-between text-[12px] mb-1"><span className="text-text">{labels[r.key] ?? r.key}</span><span className="font-semibold text-text">{r.n}</span></div>
          <div className="h-2 rounded-full bg-grey-line overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(r.n / max) * 100}%`, backgroundColor: color }} /></div>
        </div>
      ))}
    </div>
  );
}

// A call, from the row's two buttons:
//   Done       the call happened — any issue with our team, why business isn't growing, a note
//   Follow up  it didn't happen — why (didn't pick up by default), the follow-up date, a note
function CallPopup({ t, mode, todayStr, onSaved, onClose }: {
  t: CallTask; mode: "done" | "followup"; todayStr: string; onSaved: (c: EpcCall) => void; onClose: () => void;
}) {
  const done = mode === "done";
  const [outcome, setOutcome] = useState<CallOutcome>(done ? "connected" : "no_answer");
  const [issues, setIssues] = useState<string[]>([]);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [next, setNext] = useState(done ? "" : addDays(todayStr, CALL_NEXT_IN.no_answer ?? 1));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titleId = useId();
  const needsDate = !done && CALL_NEXT_IN[outcome] != null; // a wrong number has no follow-up
  const pick = (o: CallOutcome) => {
    setOutcome(o); setErr(null);
    const n = CALL_NEXT_IN[o];
    setNext(n == null ? "" : addDays(todayStr, n));
  };
  // "No issue" / "Business is growing" stand alone; any other choice clears them.
  const toggle = (set: React.Dispatch<React.SetStateAction<string[]>>, key: string, solo: string) =>
    set((cur) => (key === solo ? (cur.includes(solo) ? [] : [solo]) : cur.includes(key) ? cur.filter((k) => k !== key) : [...cur.filter((k) => k !== solo), key]));

  async function save() {
    if (needsDate && !next) { setErr("Choose the follow-up date."); return; }
    setBusy(true); setErr(null);
    try {
      onSaved(await logEpcCall({
        epcId: t.epc.id, person: t.person, outcome, note,
        issues: done ? issues : [], reasons: done ? reasons : [],
        followUpOn: needsDate ? next : null,
      }));
    } catch (e) {
      setBusy(false);
      setErr((e as Error).message || "Couldn't save the call.");
    }
  }

  return (
    <Modal onClose={onClose} busy={busy} overlayClassName={OVERLAY.layered} backdropClassName={BACKDROP}
      className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-card-lg shadow-lg p-5" aria-labelledby={titleId}>
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <div id={titleId} className="text-[15px] font-bold text-text">{done ? "Calling done" : "Follow up"}</div>
          <div className="text-[12px] text-text-muted">{t.person.name} · {CALL_ROLE_LABEL[t.person.role]} · {t.epc.name}</div>
        </div>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="text-[18px] text-text-muted hover:text-text leading-none p-1">✕</button>
      </div>

      {done ? (
        <>
          <TagPicker label="Issues with our team" options={CALL_ISSUES} value={issues} disabled={busy} onToggle={(k) => toggle(setIssues, k, "none")} />
          <TagPicker label="Why business isn't growing" options={CALL_REASONS} value={reasons} disabled={busy} onToggle={(k) => toggle(setReasons, k, "growing")} />
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="What happened">
            {CALL_OUTCOMES.filter((o) => o !== "connected").map((o) => (
              <button key={o} type="button" onClick={() => pick(o)} disabled={busy} aria-pressed={outcome === o}
                className={[CHIP, outcome === o ? "bg-teal-700 border-teal-700 text-white" : "bg-white border-line text-text-mid hover:bg-bg-tint"].join(" ")}>
                {CALL_OUTCOME_LABEL[o]}
              </button>
            ))}
          </div>
          {needsDate && (
            <div className="mb-4">
              <span className="block text-[12px] font-semibold text-text-mid mb-1.5">Follow-up date</span>
              <div className="flex items-center gap-2 flex-wrap">
                <DateField value={next} onChange={setNext} min={addDays(todayStr, 1)} disabled={busy} ariaLabel="Follow-up date"
                  className="border border-line rounded-lg px-3 py-2 text-[13px] outline-none focus:border-teal-700" />
                {([["Tomorrow", 1], ["3 days", 3], ["1 week", 7]] as const).map(([l, n]) => (
                  <button key={l} type="button" onClick={() => setNext(addDays(todayStr, n))} disabled={busy}
                    className="px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border border-line text-text-mid hover:bg-bg-tint">{l}</button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <label className="block mb-1">
        <span className="block text-[12px] font-semibold text-text-mid mb-1.5">Note</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} disabled={busy}
          className="w-full border border-line rounded-lg px-3 py-2 text-[13px] outline-none focus:border-teal-700 resize-none" />
      </label>

      {err && <p className="text-[12.5px] text-danger-ink mt-2">{err}</p>}
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" onClick={onClose} disabled={busy} className={SECONDARY}>Cancel</button>
        <button type="button" onClick={() => void save()} disabled={busy} className={PRIMARY}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </Modal>
  );
}

function TagPicker({ label, options, value, disabled, onToggle }: {
  label: string; options: Record<string, string>; value: string[]; disabled: boolean; onToggle: (k: string) => void;
}) {
  return (
    <div className="mb-4" role="group" aria-label={label}>
      <span className="block text-[12px] font-semibold text-text-mid mb-1.5">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(options).map(([k, l]) => {
          const on = value.includes(k);
          return (
            <button key={k} type="button" onClick={() => onToggle(k)} disabled={disabled} aria-pressed={on}
              className={[CHIP, on ? "bg-teal-700 border-teal-700 text-white" : "bg-white border-line text-text-mid hover:bg-bg-tint"].join(" ")}>
              {l}
            </button>
          );
        })}
      </div>
    </div>
  );
}
