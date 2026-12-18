"use client";

// A project's GST invoices inside the project editor (Partner Portal v2, paid —
// Invoices subscription; epc_invoices, 0129). Shown from Installation done on (a
// flow-v3 company — Sustera — at any stage, canInvoiceAt), never to Site staff:
// the project's invoices (PDF; Owner / Admin cancel with a reason; a cancelled one
// can be re-issued) and "Create invoice" for Owner / Admin / Sales. It opens the
// full-window invoice pop-up: a project made from a customer's quotation starts from
// that record (name, address, state, price, size — a read-only Bill to with
// "Change"), else from the project (a loan project: its site address); the delivery
// address (Ship to) the same as billing unless changed — as on the quotation — terms
// with the due date they give, the GST split shown live. Without the subscription
// the buttons stay visible with a lock. Also exports that pop-up (with no project:
// from an approved quotation, or on its own — it asks the size), the cancel dialog
// and the paid button for Invoices and Quotations.

import { useEffect, useId, useRef, useState } from "react";
import { NAVY } from "@/components/partner/PartnerShell";
import { input, decimal, Field } from "@/components/quotation/form-kit";
import DateField from "@/components/ui/DateField";
import Modal, { OVERLAY, FULL_PANEL } from "@/components/ui/Modal";
import { getBusiness } from "@/lib/auth";
import { canRemoveAny, hasModule, portalV2 } from "@/lib/epc-roles";
import { fetchSubscription, hasFeature, lockedMsg, planOn } from "@/lib/subscription";
import { showPlanLock } from "@/components/partner/PlanLock";
import { fetchKyc, fetchOrgSettings } from "@/lib/org-settings";
import { fetchQuoteTemplate, isFlowV3 } from "@/lib/quotation-template";
import { INDIA_STATES, stateOfGstin } from "@/lib/india-states";
import { addDays, localIsoDate, fmtDate } from "@/lib/dates";
import { amountInput, fmtRupees } from "@/lib/money";
import { invoiceFigures, INVOICE_TERMS, termsLabel } from "@/lib/invoice-calc";
import { canInvoiceAt, type ProjectRow } from "@/lib/projects";
import {
  fetchProjectInvoices, fetchInvoiceStart, fetchSiteAddress, invoiceStartOfProject, issueInvoice, cancelInvoice, canReissue, downloadInvoicePdf,
  INVOICE_STATUS_LABEL, INVOICE_STATUS_PILL, type InvoiceStart, type InvoiceRow, type InvoicePrefill,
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

/** The invoice pop-up, full window: a new invoice (a project's, one from an approved quotation, or one
 *  on its own) or a cancelled one issued again (replaces). Left: the Bill to — a read-only summary with
 *  "Change" while it is `known` (from the customer's quotation) — the GSTIN, date and terms; right: the
 *  GST split, live. */
export function InvoiceModal({ projectId, quoteId = null, kw, start, applicationId = null, known = false, replaces = null, onIssued, onClose }: {
  projectId: string | null; quoteId?: string | null; kw: number | null; start: Partial<InvoiceStart>;
  applicationId?: string | null; // a loan project: its site address fills the address
  known?: boolean;               // the Bill to and the amount are known: shown as a summary until "Change"
  replaces?: InvoiceRow | null; onIssued: (r: InvoiceRow) => void; onClose: () => void;
}) {
  const today = localIsoDate(new Date());
  const titleId = useId();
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
  const [editing, setEditing] = useState(!known); // the Bill to and amount as fields
  const [epcState, setEpcState] = useState<string | null>(null); // null until read
  const [busy, setBusy] = useState(false); // no closing while it issues
  const [error, setError] = useState<string | null>(null);
  const touched = useRef<Set<keyof Draft>>(new Set());
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { touched.current.add(k); setD((x) => ({ ...x, [k]: v })); };
  // Fill in what wasn't typed yet: a loan project's site address and state, else the EPC's own state.
  useEffect(() => {
    void Promise.all([epcStateOf(), applicationId ? fetchSiteAddress(applicationId).catch(() => null) : null]).then(([own, site]) => {
      setEpcState(own);
      const patch: Partial<Draft> = { customer_address: site?.address, customer_state: knownState(site?.state) || (knownState(start.customer_state) ? "" : own) };
      setD((x) => ({ ...x, ...Object.fromEntries(Object.entries(patch).filter(([k, v]) => v && !touched.current.has(k as keyof Draft))) }));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fig = invoiceFigures(Number(d.amount) || 0, d.customer_state, epcState, Number(d.kw) || null);

  async function issue() {
    if (!d.invoice_date) { setError("Enter the invoice date."); return; }
    if (!d.ship_same && !d.ship_address.trim()) { setError("Enter the delivery address."); return; }
    setBusy(true); setError(null);
    try {
      const saved = await issueInvoice({
        project_id: projectId, quote_id: quoteId, kw: Number(d.kw) || null, invoice_date: d.invoice_date, customer_name: d.customer_name, customer_address: d.customer_address,
        customer_gstin: d.customer_gstin, customer_state: d.customer_state, amount: Number(d.amount) || 0, epcState: epcState ?? "",
        ship_address: d.ship_same ? d.customer_address : d.ship_address, terms_days: d.terms_days,
        replaces_id: replaces?.id ?? null,
      });
      setBusy(false);
      onIssued(saved);
    } catch (e) { setError((e as Error).message || "Couldn't issue the invoice."); setBusy(false); }
  }

  const gstin = (
    <Field l="GSTIN">
      <input className={input} value={d.customer_gstin} onChange={(e) => {
        const g = e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 15);
        set("customer_gstin", g);
        if (g.length >= 2 && stateOfGstin(g)) set("customer_state", stateOfGstin(g));
      }} />
    </Field>
  );
  const size = Number(d.kw) ? `${+Number(d.kw).toFixed(2)} kW` : null;
  const th = "px-2.5 py-2 font-semibold", td = "px-2.5 py-2 whitespace-nowrap";
  return (
    <Modal onClose={onClose} busy={busy} closeOnBackdrop="mousedown" overlayClassName={OVERLAY.full} className={FULL_PANEL} aria-labelledby={titleId}>
      <div className="min-h-full flex flex-col">
        <div className="sticky top-0 z-10 flex items-center gap-3 bg-white border-b border-line px-4 sm:px-6 py-3.5">
          <h2 id={titleId} className="text-[17px] sm:text-[19px] font-display font-bold text-cc-ink truncate">{replaces ? `Re-issue ${replaces.invoice_no}` : "New invoice"}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
            className="ml-auto w-9 h-9 shrink-0 grid place-items-center rounded-full text-[22px] leading-none text-text-muted hover:bg-bg-soft disabled:opacity-50">×</button>
        </div>

        <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-6 items-start px-4 sm:px-6 py-5">
          <fieldset disabled={busy} className="grid sm:grid-cols-2 gap-3 min-w-0">
            {editing ? (
              <>
                <Field l="Customer name"><input className={input} value={d.customer_name} onChange={(e) => set("customer_name", e.target.value)} /></Field>
                {gstin}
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
                <Field l="Amount ₹ (incl. GST)"><input className={input} inputMode="decimal" value={d.amount} onChange={(e) => set("amount", amountInput(e.target.value))} /></Field>
                {!projectId && <Field l="System size (kW)"><input className={input} inputMode="decimal" value={d.kw} onChange={(e) => set("kw", decimal(e.target.value))} /></Field>}
              </>
            ) : (
              <>
                {/* Known from the customer's quotation: the Bill to and amount, read-only until "Change" */}
                <div className="sm:col-span-2 rounded-xl border border-line p-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-text-mid">Bill to</div>
                      <div className="text-[15px] font-semibold text-text mt-1">{d.customer_name}</div>
                      <div className="text-[13px] text-text-mid mt-0.5">{d.customer_address}</div>
                    </div>
                    <button type="button" onClick={() => setEditing(true)} className="ml-auto text-[13px] font-semibold text-navy hover:underline">Change</button>
                  </div>
                  <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4 text-[13px]">
                    <div><dt className="text-text-muted">Place of supply</dt><dd className="font-medium text-text mt-0.5">{d.customer_state || "—"}</dd></div>
                    <div><dt className="text-text-muted">Amount (incl. GST)</dt><dd className="font-semibold text-text mt-0.5">{fmtRupees(Number(d.amount) || 0)}</dd></div>
                    {size && <div><dt className="text-text-muted">System size</dt><dd className="font-medium text-text mt-0.5">{size}</dd></div>}
                  </dl>
                </div>
                {gstin}
              </>
            )}
            <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Field l="Invoice date"><DateField value={d.invoice_date} onChange={(v) => set("invoice_date", v)} max={today} className={input} /></Field>
              <Field l="Terms">
                <select className={input} value={d.terms_days} onChange={(e) => set("terms_days", Number(e.target.value))}>
                  {INVOICE_TERMS.map((n) => <option key={n} value={n}>{termsLabel(n)}</option>)}
                </select>
              </Field>
              <Field l="Due date"><div className={input + " bg-bg-soft text-text-mid"}>{fmtDate(addDays(d.invoice_date, d.terms_days))}</div></Field>
            </div>
          </fieldset>

          {/* The GST split, live */}
          <div className="min-w-0 rounded-xl border border-line overflow-x-auto">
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
        </div>

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 bg-white border-t border-line px-4 sm:px-6 py-3">
          {error && <p className="w-full sm:w-auto text-[13px] text-red-600">{error}</p>}
          <button type="button" onClick={onClose} disabled={busy} className="ml-auto px-4 py-2 rounded-xl text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft">Cancel</button>
          <button type="button" onClick={() => void issue()} disabled={busy || epcState === null} className="px-5 py-2 rounded-xl text-white text-[13.5px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
            {busy ? "Issuing…" : replaces ? "Re-issue" : "Issue invoice"}
          </button>
        </div>
      </div>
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
      <Field l="Reason"><textarea className={input + " min-h-[80px]"} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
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
  const [v3, setV3] = useState(false); // flow v3 (Sustera): an invoice at any stage — the template read is cached
  useEffect(() => { fetchQuoteTemplate().then((t) => setV3(isFlowV3(t)), () => {}); }, []);
  // The Invoices feature (never Site staff), from the stage invoices start at.
  const show = portalV2(me) && hasModule(me, "invoices") && canInvoiceAt(project.stage, v3);
  const manage = canRemoveAny(me); // cancels an invoice
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [on, setOn] = useState(false);
  const [form, setForm] = useState<(InvoicePrefill & { replaces: InvoiceRow | null }) | null>(null); // replaces: a re-issue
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
  const create = () => act("new", async () => setForm({ ...(await invoiceStartOfProject(project)), replaces: null }));
  const reissue = (r: InvoiceRow) => act(`re:${r.id}`, async () => setForm({ start: await fetchInvoiceStart(r.id), kw: r.kw ?? project.kw, known: false, replaces: r }));

  return (
    <div className="mb-5">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="text-[12.5px] font-medium text-text-mid">Invoices</div>
        {canIssue && !form && <PaidButton on={on} busy={busy === "new"} label="+ Create invoice" onClick={() => void create()} />}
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
        <InvoiceModal projectId={project.id} kw={form.kw} start={form.start} known={form.known} replaces={form.replaces}
          applicationId={form.replaces || form.known ? null : project.application_id}
          onIssued={(r) => { put(r); setForm(null); }} onClose={() => setForm(null)} />
      )}
      {error && <p className="text-[13px] text-red-600 mt-2">{error}</p>}
      {cancelling && <CancelInvoice invoice={cancelling} onDone={(r) => { put(r); setCancelling(null); }} onClose={() => setCancelling(null)} />}
    </div>
  );
}
