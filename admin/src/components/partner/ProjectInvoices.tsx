"use client";

// A project's GST invoices inside the project editor (Partner Portal v2, paid —
// Invoices subscription; epc_invoices, 0129). Shown from Installation done on,
// never to Site staff: the project's invoices (PDF; Owner / Admin cancel with a
// reason; a cancelled one can be re-issued) and "Create invoice" for Owner /
// Admin / Sales — customer prefilled from the project (a loan project: its site
// address), the delivery address (Ship to) the same as billing unless changed —
// as on the quotation — terms with the due date they give, amount = the project
// cost, the GST split shown live. Without the
// subscription the buttons stay visible with a lock. Also exports the invoice
// form (with no project: from an approved quotation, or on its own — it asks the
// size), its pop-up, the cancel dialog and the paid button for Invoices and Quotations.

import { useEffect, useId, useRef, useState } from "react";
import { NAVY } from "@/components/partner/PartnerShell";
import { input, decimal, Field } from "@/components/quotation/form-kit";
import DateField from "@/components/ui/DateField";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import { getBusiness } from "@/lib/auth";
import { canRemoveAny, hasModule, portalV2 } from "@/lib/epc-roles";
import { fetchSubscription, hasFeature, lockedMsg, planOn } from "@/lib/subscription";
import { showPlanLock } from "@/components/partner/PlanLock";
import { fetchKyc, fetchOrgSettings } from "@/lib/org-settings";
import { INDIA_STATES, stateOfGstin } from "@/lib/india-states";
import { addDays, localIsoDate, fmtDate } from "@/lib/dates";
import { amountInput, fmtRupees } from "@/lib/money";
import { invoiceFigures, INVOICE_TERMS, termsLabel } from "@/lib/invoice-calc";
import { PROJECT_STAGES, type ProjectRow } from "@/lib/projects";
import {
  fetchProjectInvoices, fetchInvoiceStart, fetchSiteAddress, issueInvoice, cancelInvoice, canReissue, downloadInvoicePdf,
  INVOICE_STATUS_LABEL, INVOICE_STATUS_PILL, type InvoiceStart, type InvoiceRow,
} from "@/lib/invoices";

/** A paid-feature action (Invoices): a link-style button, or a lock that says whom to contact
 *  without the subscription (on the plan it opens the pop-up). */
export function PaidButton({ on, busy, label, onClick, className = "", feature = "Invoices" }: { on: boolean; busy?: boolean; label: string; onClick: () => void; className?: string; feature?: string }) {
  const plan = !on && planOn(getBusiness());
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); if (on) onClick(); else if (plan) showPlanLock(feature); }}
      disabled={busy || (!on && !plan)} aria-disabled={plan || undefined}
      title={on ? undefined : lockedMsg()}
      className={["inline-flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap disabled:opacity-60",
        on ? "text-navy hover:underline" : "text-text-muted cursor-not-allowed", className].join(" ")}>
      {!on && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>}
      {label}
    </button>
  );
}

// The EPC's own state (its GSTIN's) — CGST + SGST vs IGST. Both reads are cached for the session.
const epcStateOf = () => Promise.all([fetchOrgSettings(), fetchKyc()])
  .then(([org, kyc]) => stateOfGstin(kyc.gstin_number) || org.state || "", () => "");
const knownState = (s: string | null | undefined) => INDIA_STATES.find((x) => x.toLowerCase() === String(s ?? "").trim().toLowerCase()) ?? "";

type Draft = {
  customer_name: string; customer_address: string; customer_gstin: string; customer_state: string;
  ship_same: boolean; ship_address: string; // the delivery address — the billing one while ship_same
  amount: string; invoice_date: string; terms_days: number; kw: string;
};

/** A new invoice, or a cancelled one issued again (replaces). */
export function InvoiceForm({ projectId, quoteId = null, kw, start, applicationId, replaces, title, titleId, onIssued, onClose, onBusy, className = "rounded-2xl border border-line p-4 sm:p-5" }: {
  projectId: string | null; quoteId?: string | null; kw: number | null; start: Partial<InvoiceStart>;
  title?: string; titleId?: string; // a pop-up's heading (a re-issue has its own)
  applicationId?: string | null;   // a loan project: its site address fills the address
  replaces?: InvoiceRow | null;
  onIssued: (r: InvoiceRow) => void; onClose: () => void;
  onBusy?: (busy: boolean) => void; // a pop-up around the form: no closing while issuing
  className?: string;
}) {
  const today = localIsoDate(new Date());
  const [d, setD] = useState<Draft>(() => {
    const ship = (start.ship_address ?? "").trim();
    const same = !ship || ship === (start.customer_address ?? "").trim();
    return {
      customer_name: start.customer_name ?? "", customer_address: start.customer_address ?? "",
      customer_gstin: start.customer_gstin ?? "", customer_state: knownState(start.customer_state),
      ship_same: same, ship_address: same ? "" : ship,
      amount: start.amount ? String(start.amount) : "", invoice_date: today, terms_days: start.terms_days ?? 0,
      kw: kw != null ? String(kw) : "",
    };
  });
  const [epcState, setEpcState] = useState<string | null>(null); // null until read
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const touched = useRef<Set<keyof Draft>>(new Set());
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { touched.current.add(k); setD((x) => ({ ...x, [k]: v })); };
  // Fill in what wasn't typed yet: a loan project's site address and state, else the EPC's own state.
  useEffect(() => {
    void Promise.all([epcStateOf(), applicationId ? fetchSiteAddress(applicationId).catch(() => null) : null]).then(([own, site]) => {
      setEpcState(own);
      const patch: Partial<Draft> = { customer_address: site?.address, customer_state: knownState(site?.state) || (start.customer_state ? "" : own) };
      setD((x) => ({ ...x, ...Object.fromEntries(Object.entries(patch).filter(([k, v]) => v && !touched.current.has(k as keyof Draft))) }));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fig = invoiceFigures(Number(d.amount) || 0, d.customer_state, epcState, Number(d.kw) || null);

  async function issue() {
    if (!d.invoice_date) { setError("Enter the invoice date."); return; }
    if (!d.ship_same && !d.ship_address.trim()) { setError("Enter the delivery address."); return; }
    setBusy(true); onBusy?.(true); setError(null);
    try {
      onIssued(await issueInvoice({
        project_id: projectId, quote_id: quoteId, kw: Number(d.kw) || null, invoice_date: d.invoice_date, customer_name: d.customer_name, customer_address: d.customer_address,
        customer_gstin: d.customer_gstin, customer_state: d.customer_state, amount: Number(d.amount) || 0, epcState: epcState ?? "",
        ship_address: d.ship_same ? d.customer_address : d.ship_address, terms_days: d.terms_days,
        replaces_id: replaces?.id ?? null,
      }));
    } catch (e) { setError((e as Error).message || "Couldn't issue the invoice."); setBusy(false); onBusy?.(false); }
  }

  const th = "px-2.5 py-2 font-semibold", td = "px-2.5 py-2 whitespace-nowrap";
  return (
    <div className={className}>
      {(replaces || title) && <div id={titleId} className="text-[16px] font-display font-bold text-cc-ink mb-4">{replaces ? `Re-issue ${replaces.invoice_no}` : title}</div>}
      <fieldset disabled={busy} className="grid sm:grid-cols-2 gap-3">
        <Field l="Customer name" req><input className={input} value={d.customer_name} onChange={(e) => set("customer_name", e.target.value)} /></Field>
        <Field l="GSTIN">
          <input className={input} value={d.customer_gstin} onChange={(e) => {
            const g = e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 15);
            set("customer_gstin", g);
            if (g.length >= 2 && stateOfGstin(g)) set("customer_state", stateOfGstin(g));
          }} />
        </Field>
        <div className="sm:col-span-2">
          <Field l="Billing address"><textarea className={input + " min-h-[60px]"} value={d.customer_address} onChange={(e) => set("customer_address", e.target.value)} /></Field>
        </div>
        <div className="sm:col-span-2">
          <Field l="Delivery address">
            <label className="flex items-center gap-2 text-[13px] text-text-mid">
              <input type="checkbox" checked={d.ship_same} onChange={(e) => set("ship_same", e.target.checked)} className="h-4 w-4 accent-navy" />
              Same as billing
            </label>
            {!d.ship_same && <textarea className={input + " min-h-[60px]"} value={d.ship_address} onChange={(e) => set("ship_address", e.target.value)} autoFocus />}
          </Field>
        </div>
        <Field l="Place of supply">
          <select className={input} value={d.customer_state} onChange={(e) => set("customer_state", e.target.value)}>
            <option value="">—</option>
            {INDIA_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field l="Amount ₹ (incl. GST)" req><input className={input} inputMode="decimal" value={d.amount} onChange={(e) => set("amount", amountInput(e.target.value))} /></Field>
        {!projectId && <Field l="System size (kW)"><input className={input} inputMode="decimal" value={d.kw} onChange={(e) => set("kw", decimal(e.target.value))} /></Field>}
        <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Field l="Invoice date" req><DateField value={d.invoice_date} onChange={(v) => set("invoice_date", v)} max={today} className={input} /></Field>
          <Field l="Terms">
            <select className={input} value={d.terms_days} onChange={(e) => set("terms_days", Number(e.target.value))}>
              {INVOICE_TERMS.map((n) => <option key={n} value={n}>{termsLabel(n)}</option>)}
            </select>
          </Field>
          <Field l="Due date"><div className={input + " bg-bg-soft text-text-mid"}>{fmtDate(addDays(d.invoice_date, d.terms_days))}</div></Field>
        </div>
      </fieldset>

      {/* The GST split, live */}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-[13px] min-w-[520px]">
          <thead>
            <tr className="text-left text-[11.5px] uppercase tracking-wide text-text-muted border-b border-line">
              <th className={th}>HSN/SAC</th>
              <th className={th + " text-right"}>Taxable</th>
              <th className={th + " text-right"}>GST</th>
              {fig.intra ? <><th className={th + " text-right"}>CGST</th><th className={th + " text-right"}>SGST</th></> : <th className={th + " text-right"}>IGST</th>}
              <th className={th + " text-right"}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {fig.lines.map((l) => (
              <tr key={l.hsn} className="border-b border-line">
                <td className={td}>{l.hsn}</td>
                <td className={td + " text-right"}>{fmtRupees(l.taxable)}</td>
                <td className={td + " text-right"}>{l.rate}%</td>
                {fig.intra ? <><td className={td + " text-right"}>{fmtRupees(l.cgst)}</td><td className={td + " text-right"}>{fmtRupees(l.sgst)}</td></> : <td className={td + " text-right"}>{fmtRupees(l.igst)}</td>}
                <td className={td + " text-right"}>{fmtRupees(l.amount)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={td}>Total</td>
              <td className={td + " text-right"}>{fmtRupees(fig.taxable)}</td>
              <td className={td} />
              {fig.intra ? <><td className={td + " text-right"}>{fmtRupees(fig.cgst)}</td><td className={td + " text-right"}>{fmtRupees(fig.sgst)}</td></> : <td className={td + " text-right"}>{fmtRupees(fig.igst)}</td>}
              <td className={td + " text-right"}>{fmtRupees(fig.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {error && <p className="text-[13px] text-red-600 mt-3">{error}</p>}
      <div className="flex items-center gap-2 mt-4">
        <button type="button" onClick={onClose} disabled={busy} className="ml-auto px-4 py-2 rounded-xl text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">Cancel</button>
        <button type="button" onClick={() => void issue()} disabled={busy || epcState === null} className="px-5 py-2 rounded-xl text-white text-[13.5px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
          {busy ? "Issuing…" : replaces ? "Re-issue" : "Issue invoice"}
        </button>
      </div>
    </div>
  );
}

/** The invoice form in a pop-up: a new invoice (from an approved quotation, or on its own) or a re-issue. */
export function InvoiceModal({ projectId, quoteId, kw, start, replaces = null, onIssued, onClose }: {
  projectId: string | null; quoteId: string | null; kw: number | null; start: Partial<InvoiceStart>;
  replaces?: InvoiceRow | null; onIssued: (r: InvoiceRow) => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false); // no closing while it issues
  const titleId = useId();
  return (
    <Modal onClose={onClose} busy={busy} closeOnBackdrop="mousedown" overlayClassName={OVERLAY.soft} className="bg-white rounded-2xl shadow-xl w-full max-w-[680px] max-h-[92vh] overflow-y-auto" aria-labelledby={titleId}>
      <InvoiceForm className="p-6" projectId={projectId} quoteId={quoteId} kw={kw} start={start} replaces={replaces} title="New invoice" titleId={titleId}
        onBusy={setBusy} onIssued={(r) => { setBusy(false); onIssued(r); }} onClose={onClose} />
    </Modal>
  );
}

/** Owner / Admin: cancel an issued invoice, with the reason (it stays, marked cancelled). */
export function CancelInvoice({ invoice, onDone, onClose }: { invoice: InvoiceRow; onDone: (r: InvoiceRow) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  async function go() {
    if (!reason.trim()) { setError("Enter the reason."); return; }
    setBusy(true); setError(null);
    try { onDone(await cancelInvoice(invoice, reason)); }
    catch (e) { setError((e as Error).message || "Couldn't cancel the invoice."); setBusy(false); }
  }
  return (
    <Modal onClose={onClose} busy={busy} closeOnBackdrop="mousedown" overlayClassName={OVERLAY.softTop} className="bg-white rounded-2xl shadow-xl w-full max-w-[440px] p-6" aria-labelledby={titleId}>
      <div id={titleId} className="text-[16px] font-display font-bold text-cc-ink mb-4">Cancel {invoice.invoice_no}</div>
      <Field l="Reason" req><textarea className={input + " min-h-[80px]"} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      {error && <p className="text-[13px] text-red-600 mt-3">{error}</p>}
      <div className="flex items-center gap-2 mt-5">
        <button type="button" onClick={onClose} disabled={busy} className="ml-auto px-4 py-2.5 rounded-xl text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">Close</button>
        <button type="button" onClick={() => void go()} disabled={busy} className="px-5 py-2.5 rounded-xl text-white text-[13.5px] font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-60">
          {busy ? "Cancelling…" : "Cancel invoice"}
        </button>
      </div>
    </Modal>
  );
}

export default function ProjectInvoices({ project, canIssue }: { project: ProjectRow; canIssue: boolean }) {
  const me = getBusiness();
  const installed = PROJECT_STAGES.indexOf(project.stage) >= PROJECT_STAGES.indexOf("installation_done");
  // The Invoices feature (never Site staff); invoices exist only from Installation done.
  const show = portalV2(me) && hasModule(me, "invoices") && installed;
  const manage = canRemoveAny(me); // cancels an invoice
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [on, setOn] = useState(false);
  const [form, setForm] = useState<{ start: Partial<InvoiceStart>; replaces: InvoiceRow | null } | null>(null);
  const [cancelling, setCancelling] = useState<InvoiceRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!show) return;
    fetchProjectInvoices(project.id).then(setRows, (e) => { setRows([]); setError((e as Error).message); });
    if (canIssue) fetchSubscription().then((s) => setOn(hasFeature(s, "invoices")), () => {});
  }, [show, project.id, canIssue]);
  if (!show) return null;

  const put = (r: InvoiceRow) => setRows((all) => (all?.some((x) => x.id === r.id) ? all.map((x) => (x.id === r.id ? r : x)) : [r, ...(all ?? [])]));
  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message || "Something went wrong."); } finally { setBusy(null); }
  }
  const create = () => setForm({ replaces: null, start: { customer_name: project.customer_name ?? "", customer_address: project.city ?? "", amount: project.project_cost ?? 0 } });
  const reissue = (r: InvoiceRow) => act(`re:${r.id}`, async () => setForm({ replaces: r, start: await fetchInvoiceStart(r.id) }));

  return (
    <div className="mb-5">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="text-[12.5px] font-medium text-text-mid">Invoices</div>
        {canIssue && !form && <PaidButton on={on} label="+ Create invoice" onClick={create} />}
      </div>
      {rows && rows.length > 0 && (
        <div className="rounded-xl border border-line divide-y divide-line">
          {rows.map((r) => (
            <div key={r.id} className="flex items-center gap-3 flex-wrap px-3.5 py-2.5 text-[13px]">
              <span className="font-semibold text-navy whitespace-nowrap">{r.invoice_no}</span>
              <span className="text-text-muted whitespace-nowrap">{fmtDate(r.invoice_date)}</span>
              <span className="ml-auto font-semibold whitespace-nowrap">{fmtRupees(r.total)}</span>
              <span title={r.cancel_reason ?? undefined} className={`px-2.5 py-0.5 rounded-full text-[12px] font-semibold ${INVOICE_STATUS_PILL[r.status]}`}>{INVOICE_STATUS_LABEL[r.status]}</span>
              <button type="button" onClick={() => void act(`pdf:${r.id}`, () => downloadInvoicePdf(r.id))} disabled={busy === `pdf:${r.id}`}
                className="text-[13px] font-semibold text-navy hover:underline disabled:opacity-60">{busy === `pdf:${r.id}` ? "Preparing…" : "PDF"}</button>
              {manage && r.status === "issued" && (
                <button type="button" onClick={() => setCancelling(r)} className="text-[13px] font-semibold text-red-600 hover:underline">Cancel</button>
              )}
              {canIssue && !form && canReissue(r, rows) && <PaidButton on={on} busy={busy === `re:${r.id}`} label="Re-issue" onClick={() => void reissue(r)} />}
            </div>
          ))}
        </div>
      )}
      {form && (
        <div className={rows?.length ? "mt-3" : ""}>
          <InvoiceForm projectId={project.id} kw={project.kw} start={form.start} replaces={form.replaces}
            applicationId={form.replaces ? null : project.application_id}
            onIssued={(r) => { put(r); setForm(null); }} onClose={() => setForm(null)} />
        </div>
      )}
      {error && <p className="text-[13px] text-red-600 mt-2">{error}</p>}
      {cancelling && <CancelInvoice invoice={cancelling} onDone={(r) => { put(r); setCancelling(null); }} onClose={() => setCancelling(null)} />}
    </div>
  );
}
