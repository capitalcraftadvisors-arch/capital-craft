"use client";

// Loan View · Credit Fair: the after-approval pop-ups of the Credit Fair box (DA
// confirmation, change offer, add references), and the pieces the Send window
// shares with them: the pop-up shell, the offers table, the UAT pill and the call
// to the loan's Credit Fair routes (/api/admin/loan-app/<id>/creditfair/<action>).
// Each pop-up makes one route call on Send; a reply patches the box's row, never a
// re-read. A step Credit Fair didn't accept keeps the pop-up open with their words.

import { useEffect, useId, useState, type ReactNode } from "react";
import Modal from "@/components/ui/Modal";
import DateField from "@/components/ui/DateField";
import { HAction } from "@/components/view/ViewKit";
import { getBusiness } from "@/lib/auth";
import { askConfirm } from "@/lib/confirm";
import { todayIST } from "@/lib/dates";
import { amountInput, fmtRupees } from "@/lib/money";
import { notify } from "@/lib/notify";
import type { CfAppRow, CfStepReply } from "@/lib/creditfair-steps";
import type { CfOffer } from "@/lib/creditfair-events";
import { CF_DA_MAX_OVER, cfDaError, cfDaFormError, cfReferencesError, type CfReference } from "@/lib/creditfair-requests";
import { sendLoanJson } from "@/app/admin/app/intake/_parts/requests";
import { cfOfferCells, cfRefsFrom, cfStepText, type CfPost } from "./creditfair-ui";
import type { Loan } from "./loan-docs";

/** The loan's Credit Fair route calls: the route's line on a refusal, `fail` when the server
 *  can't be reached; never a throw. */
export function cfPost(loanId: string, fail = "Couldn't send."): CfPost {
  return async (action, body) => {
    try {
      return await sendLoanJson(loanId, `creditfair/${action}`, body, fail);
    } catch {
      return { ok: false, error: fail };
    }
  };
}

export function UatPill() {
  return <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-[6px] bg-warn-tint text-warn-ink">UAT</span>;
}

/** The Credit Fair pop-up: title row, a body that scrolls, the buttons pinned at the bottom. */
export function CfShell({ title, pill, wide, busy, onClose, footer, children }: {
  title: string; pill?: boolean; wide?: boolean; busy: boolean; onClose: () => void; footer: ReactNode; children: ReactNode;
}) {
  const titleId = useId();
  return (
    <Modal onClose={onClose} busy={busy} closeOnEscape closeOnBackdrop="mousedown" aria-labelledby={titleId}
      className={[wide ? "max-w-3xl" : "max-w-lg", "w-full bg-white rounded-lg shadow-lg flex flex-col max-h-[92vh]"].join(" ")}>
      <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <h3 id={titleId} className="font-semibold text-[18px] text-cc-ink truncate">{title}</h3>
          {pill && <UatPill />}
        </div>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
          className="text-[18px] text-cc-muted hover:text-cc-ink leading-none disabled:opacity-40">×</button>
      </div>
      <div className="px-6 pb-2 overflow-y-auto flex-1 min-h-0">{children}</div>
      <div className="px-6 py-4 border-t border-cc-rule flex justify-end gap-2">{footer}</div>
    </Modal>
  );
}

/** Credit Fair's offers, one radio per row. */
export function OfferTable({ offers, value, onChange, disabled }: {
  offers: CfOffer[]; value: string | null; onChange: (id: string) => void; disabled?: boolean;
}) {
  const name = useId();
  if (!offers.length) return <p className="text-[13px] text-cc-muted">No offers.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-cc-muted">
            <th className="w-8 py-1.5" />
            {["Tenure", "Interest", "EMI", "Fee", "Advance"].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#f1f5f3]">
          {offers.map((o) => {
            const c = cfOfferCells(o);
            const on = value === o.id;
            return (
              <tr key={o.id} onClick={() => { if (!disabled) onChange(o.id); }}
                className={["cursor-pointer", on ? "bg-cc-tint" : "hover:bg-cc-wash"].join(" ")}>
                <td className="py-2 pl-1">
                  <input type="radio" name={name} checked={on} disabled={disabled} onChange={() => onChange(o.id)}
                    aria-label={c.tenure} className="h-4 w-4 accent-cc-green" />
                </td>
                <td className="py-2 pr-3 font-medium text-cc-ink">{c.tenure}</td>
                <td className="py-2 pr-3 text-cc-ink">{c.interest}</td>
                <td className="py-2 pr-3 text-cc-ink">{c.emi}</td>
                <td className="py-2 pr-3 text-cc-ink">{c.fee}</td>
                <td className="py-2 pr-3 text-cc-ink">{c.advance}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const inputCls = "w-full border border-cc-line rounded-[8px] px-3 py-2.5 text-[14px] text-cc-ink focus:border-cc-blue outline-none bg-white";
const labelCls = "block text-[12px] text-cc-muted mb-1";

/** A step's answer: done → `onDone` + close; otherwise Credit Fair's words stay in the pop-up. */
function useStep(loanId: string, onDone: (row: CfAppRow) => void, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: string, body: Record<string, unknown>, sent: string): Promise<boolean> {
    setBusy(true); setError(null);
    const r = await cfPost(loanId)(action, body);
    setBusy(false);
    if (!r.ok) { setError(r.error); return false; }
    const reply = r.data as CfStepReply;
    if (reply.row) onDone(reply.row);
    if (reply.step?.state === "done") { notify.success(sent); onClose(); return true; }
    setError(cfStepText(reply.step));
    return false;
  }
  return { busy, error, setError, run };
}

// ── DA confirmation (once only) ──────────────────────────────────────
export function DaDialog({ loan, row, base, onClose, onDone }: {
  loan: Loan; row: CfAppRow; base: number | null; onClose: () => void; onDone: (row: CfAppRow) => void;
}) {
  const [amount, setAmount] = useState(() => (loan.sanctioned_amount != null ? amountInput(String(loan.sanctioned_amount)) : ""));
  const [name, setName] = useState(() => getBusiness()?.contact_name ?? "");
  const [designation, setDesignation] = useState("");
  const [date, setDate] = useState(() => String(loan.approval_details?.approval_date ?? "").slice(0, 10));
  const step = useStep(loan.id, onDone, onClose);
  const today = todayIST();

  async function send() {
    if (step.busy || !row.application_no) return;
    const amt = Math.round(Number(amount));
    const problem = cfDaFormError({ name, designation, date }, today) ?? cfDaError(amt, base);
    if (problem) { step.setError(problem); return; }
    if (!(await askConfirm(`Send the DA confirmation for ${fmtRupees(amt)}?\nIt can be sent only once.`))) return;
    await step.run("da", { amount: amt, approverName: name.trim(), approverDesignation: designation.trim(), approvedDate: date }, "DA confirmation sent.");
  }

  return (
    <CfShell title="Send DA confirmation" busy={step.busy} onClose={onClose}
      footer={<>
        <HAction onClick={onClose} disabled={step.busy}>Cancel</HAction>
        <HAction variant="primary" onClick={() => void send()} disabled={step.busy}>{step.busy ? "Sending…" : "Send"}</HAction>
      </>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block">
          <span className={labelCls}>Sanctioned amount</span>
          <input type="text" inputMode="decimal" className={inputCls} value={amount} onChange={(e) => setAmount(amountInput(e.target.value))} />
          {base != null && <span className="block text-[12px] text-cc-muted mt-1">Up to {fmtRupees(base + CF_DA_MAX_OVER)}</span>}
        </label>
        <div>
          <p className={labelCls}>Approval date</p>
          <DateField className={inputCls} value={date} max={today} onChange={setDate} ariaLabel="Approval date" />
        </div>
        <label className="block">
          <span className={labelCls}>Approver name</span>
          <input type="text" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className={labelCls}>Designation</span>
          <input type="text" className={inputCls} value={designation} onChange={(e) => setDesignation(e.target.value)} />
        </label>
      </div>
      {step.error && <p className="text-[13px] text-red-700 mt-3">{step.error}</p>}
    </CfShell>
  );
}

// ── Change offer ─────────────────────────────────────────────────────
export function OfferDialog({ loan, row, offers: given, onClose, onDone }: {
  loan: Loan; row: CfAppRow; offers: CfOffer[] | null; onClose: () => void; onDone: (row: CfAppRow) => void;
}) {
  const [offers, setOffers] = useState<CfOffer[] | null>(given);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pick, setPick] = useState<string | null>(row.offer_id);
  const step = useStep(loan.id, onDone, onClose);

  // Credit Fair's offers, read when this pop-up opens without an offers update to use.
  async function load(fresh: boolean) {
    setLoading(true); setLoadError(null);
    const r = await cfPost(loan.id, "Couldn't load.")("offers", fresh ? { fresh: true } : {});
    setLoading(false);
    if (!r.ok) { setLoadError(r.error); return; }
    setOffers(Array.isArray(r.data?.offers) ? r.data.offers : []);
  }
  useEffect(() => {
    if (!given) void load(false);
    // Once, when the pop-up opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changed = !!pick && pick !== row.offer_id;
  return (
    <CfShell title="Change offer" busy={step.busy} onClose={onClose}
      footer={<>
        <HAction onClick={onClose} disabled={step.busy}>Cancel</HAction>
        <HAction variant="primary" onClick={() => { if (pick) void step.run("offer", { offerId: pick }, "Offer changed."); }}
          disabled={step.busy || !changed}>{step.busy ? "Sending…" : "Send"}</HAction>
      </>}>
      {loading ? (
        <p className="text-[13px] text-cc-muted">Loading…</p>
      ) : loadError ? (
        <div className="flex items-center gap-3">
          <p className="text-[13px] text-red-700">{loadError}</p>
          <HAction small variant="outline" onClick={() => void load(true)}>Check again</HAction>
        </div>
      ) : (
        <OfferTable offers={offers ?? []} value={pick} onChange={setPick} disabled={step.busy} />
      )}
      {step.error && <p className="text-[13px] text-red-700 mt-3">{step.error}</p>}
    </CfShell>
  );
}

// ── Add references (names and mobiles go to Credit Fair only, never kept) ──
const BLANK: CfReference = { name: "", phone: "", relation: "" };
export function ReferencesDialog({ loan, row, onClose, onDone }: {
  loan: Loan; row: CfAppRow; onClose: () => void; onDone: (row: CfAppRow) => void;
}) {
  const [rows, setRows] = useState<CfReference[]>([BLANK, BLANK]);
  const step = useStep(loan.id, onDone, onClose);
  const refs = cfRefsFrom(rows);
  const problem = cfReferencesError(refs);
  const typed = rows.some((r) => r.name || r.phone || r.relation);
  const set = (i: number, k: keyof CfReference, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  async function send() {
    if (step.busy || problem || !row.application_no) return;
    if (await step.run("references", { references: refs }, "References sent.")) setRows([BLANK, BLANK]);
  }

  return (
    <CfShell title="Add references" busy={step.busy} onClose={onClose}
      footer={<>
        <HAction onClick={onClose} disabled={step.busy}>Cancel</HAction>
        <HAction variant="primary" onClick={() => void send()} disabled={step.busy || !!problem}>{step.busy ? "Sending…" : "Send"}</HAction>
      </>}>
      <div className="grid grid-cols-[1.4fr_1fr_1fr] gap-x-2 gap-y-2 items-end">
        <span className={labelCls}>Name</span>
        <span className={labelCls}>Mobile</span>
        <span className={labelCls}>Relation</span>
        {rows.map((r, i) => (
          <div key={i} className="contents">
            <input type="text" className={inputCls} value={r.name} onChange={(e) => set(i, "name", e.target.value)}
              aria-label={`Reference ${i + 1} name`} autoComplete="off" />
            <input type="text" inputMode="numeric" maxLength={10} className={inputCls} value={r.phone}
              onChange={(e) => set(i, "phone", e.target.value.replace(/\D/g, ""))} aria-label={`Reference ${i + 1} mobile`} autoComplete="off" />
            <input type="text" className={inputCls} value={r.relation} onChange={(e) => set(i, "relation", e.target.value)}
              aria-label={`Reference ${i + 1} relation`} autoComplete="off" />
          </div>
        ))}
      </div>
      {(step.error || (typed && problem)) && <p className="text-[13px] text-red-700 mt-3">{step.error ?? problem}</p>}
    </CfShell>
  );
}
