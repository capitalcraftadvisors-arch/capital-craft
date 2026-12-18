"use client";

// Invoices — the company's GST invoices (epc_invoices, 0129; Partner Portal v2,
// paid — Invoices subscription): filter by status, search, download the PDF,
// cancel (Owner / Admin, with a reason) and re-issue a cancelled one (a new
// number). Issued from a project (Installation done or later; a flow-v3 company's —
// Sustera — at any stage). Viewers read and download; Sales see the invoices of
// their own projects; never Site staff. A flow-v3 company's issuers also get "To
// invoice": the projects made from a customer's quotation with no issued invoice
// yet (from the cached projects and invoices lists), each opening its invoice
// started from that quotation.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FilterTabs, ListCard, ListToolbar, SearchBox, LIST_BTN, LIST_HEAD_ROW, LIST_ROW, LIST_THEAD } from "@/components/partner/ListKit";
import { InvoiceModal, CancelInvoice, PaidButton } from "@/components/partner/ProjectInvoices";
import { NAVY, sectionAllowed } from "@/components/partner/PartnerShell";
import { getBusiness } from "@/lib/auth";
import { canRemoveAny, canWork, hasModule, portalV2 } from "@/lib/epc-roles";
import { fetchSubscription, hasFeature, lockedMsg, planOn } from "@/lib/subscription";
import { showPlanLock } from "@/components/partner/PlanLock";
import { fetchQuoteTemplate, isFlowV3 } from "@/lib/quotation-template";
import { fetchProjects, projectName, type ProjectRow } from "@/lib/projects";
import { fmtDate } from "@/lib/dates";
import { fmtRupees } from "@/lib/money";
import { notify } from "@/lib/notify";
import {
  fetchInvoices, fetchInvoiceStart, invoiceStartOfProject, projectsToInvoice, canReissue, downloadInvoicePdf,
  INVOICE_STATUSES, INVOICE_STATUS_LABEL, INVOICE_STATUS_PILL, type InvoicePrefill, type InvoiceRow, type InvoiceStatus,
} from "@/lib/invoices";

type Filter = "all" | "to_invoice" | InvoiceStatus;
// The invoice pop-up: invoice = the cancelled one being re-issued; project = one from "To invoice"; neither = a new one on its own.
type Form = InvoicePrefill & { invoice: InvoiceRow | null; project: ProjectRow | null };
const size = (kw: number | null) => (kw ? `${+Number(kw).toFixed(2)} kW` : "—");
const matches = (s: string, values: (string | null)[]) => !s || values.some((v) => String(v ?? "").toLowerCase().includes(s));

export default function InvoicesPage() {
  const router = useRouter();
  const me = getBusiness();
  const allowed = portalV2(me) && sectionAllowed(me, "invoices");
  const work = canWork(me), manage = canRemoveAny(me); // cancels an invoice
  // A row opens its project, else its quotation (with that feature); one made on its own has nowhere to open.
  const projects = hasModule(me, "projects"), quotes = hasModule(me, "quotes");
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [v3, setV3] = useState(false); // flow v3 (Sustera) — the template read is cached
  const [jobs, setJobs] = useState<ProjectRow[] | null>(null); // flow v3 issuers: the projects, for "To invoice"
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [on, setOn] = useState(false); // the Invoices subscription (new invoice, re-issue)
  const [busy, setBusy] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<InvoiceRow | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const toInvoiceOn = allowed && work && projects && v3;

  useEffect(() => { if (!allowed) router.replace("/dashboard"); }, [allowed, router]);
  useEffect(() => {
    if (!allowed) return;
    fetchInvoices().then(setRows, () => setFailed(true));
    if (work) fetchSubscription().then((s) => setOn(hasFeature(s, "invoices")), () => {});
    if (work && projects) fetchQuoteTemplate().then((t) => setV3(isFlowV3(t)), () => {});
  }, [allowed, work, projects]);
  useEffect(() => { if (toInvoiceOn) fetchProjects().then(setJobs, () => setJobs([])); }, [toInvoiceOn]);

  const pending = useMemo(() => (jobs && rows ? projectsToInvoice(jobs, rows) : null), [jobs, rows]);
  const count = (f: Filter) => (f === "to_invoice" ? pending?.length ?? 0 : (rows ?? []).filter((r) => f === "all" || r.status === f).length);
  const s = q.trim().toLowerCase();
  const shown = useMemo(() => (rows ?? []).filter((r) => (filter === "all" || r.status === filter) && matches(s, [r.invoice_no, r.customer_name])), [rows, filter, s]);
  const toInvoice = useMemo(() => (pending ?? []).filter((p) => matches(s, [projectName(p), p.mobile, p.city])), [pending, s]);
  const hrefOf = (r: InvoiceRow) => (r.project_id && projects ? `/dashboard/projects?open=${r.project_id}`
    : r.quote_id && quotes ? `/dashboard/quotes/${r.quote_id}` : null);
  const put = (r: InvoiceRow) => setRows((all) => (all?.some((x) => x.id === r.id) ? all.map((x) => (x.id === r.id ? r : x)) : [r, ...(all ?? [])]));

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try { await fn(); } catch (e) { notify.error((e as Error).message || "Something went wrong."); } finally { setBusy(null); }
  }
  // A "To invoice" project: its invoice starts from its customer's quotation (one read, or the kept copy).
  const invoiceProject = (p: ProjectRow) => {
    if (!busy) void act(`new:${p.id}`, async () => setForm({ ...(await invoiceStartOfProject(p)), invoice: null, project: p }));
  };

  if (!allowed) return null;
  const tabs = (["all", ...(toInvoiceOn ? ["to_invoice"] : []), ...INVOICE_STATUSES] as Filter[]).map((k) => ({
    key: k, label: k === "all" ? "All" : k === "to_invoice" ? "To invoice" : INVOICE_STATUS_LABEL[k], count: count(k), alert: k === "to_invoice",
  }));
  return (
    <div>
      <ListToolbar>
        <SearchBox q={q} onQ={setQ} placeholder="Search number, customer" />
        {work && (
          <button type="button" onClick={() => (on ? setForm({ start: {}, kw: null, known: false, invoice: null, project: null }) : showPlanLock("Invoices"))}
            disabled={!on && !planOn(getBusiness())} aria-disabled={!on || undefined} title={on ? undefined : lockedMsg()}
            className={LIST_BTN} style={{ background: NAVY }}>
            + New invoice
          </button>
        )}
      </ListToolbar>

      {failed ? (
        <p className="text-[13px] text-red-600">Couldn&apos;t load your invoices. Please refresh.</p>
      ) : !rows ? (
        <p className="text-[13px] text-text-muted">Loading…</p>
      ) : (
        <ListCard tabs={<FilterTabs label="Status" active={filter} onPick={setFilter} tabs={tabs} />}>
          {filter === "to_invoice" ? (
            <table className="w-full text-[13.5px] min-w-[720px]">
              <thead className={LIST_THEAD}>
                <tr className={LIST_HEAD_ROW}>
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold">City</th>
                  <th className="px-4 py-3 font-semibold text-right">Size</th>
                  <th className="px-4 py-3 font-semibold text-right">Project cost</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {toInvoice.map((p) => (
                  <tr key={p.id} onClick={on ? () => invoiceProject(p) : undefined} className={on ? LIST_ROW : "border-t border-line"}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-text">{projectName(p)}</div>
                      {p.customer_name && p.mobile && <div className="text-[12px] text-text-muted mt-0.5">+91 {p.mobile}</div>}
                    </td>
                    <td className="px-4 py-3 text-text-mid">{p.city || "—"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">{size(p.kw)}</td>
                    <td className="px-4 py-3 text-right font-semibold whitespace-nowrap">{fmtRupees(p.project_cost)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <PaidButton on={on} busy={busy === `new:${p.id}`} label="Create invoice" onClick={() => invoiceProject(p)} />
                    </td>
                  </tr>
                ))}
                {toInvoice.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-[13px] text-text-muted">{pending ? "No projects." : "Loading…"}</td></tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-[13.5px] min-w-[860px]">
              <thead className={LIST_THEAD}>
                <tr className={LIST_HEAD_ROW}>
                  <th className="px-4 py-3 font-semibold">Invoice</th>
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold text-right">Size</th>
                  <th className="px-4 py-3 font-semibold text-right">Total</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} onClick={() => { const h = hrefOf(r); if (h) router.push(h); }} className={hrefOf(r) ? LIST_ROW : "border-t border-line"}>
                    <td className="px-4 py-3 font-semibold text-navy whitespace-nowrap">{r.invoice_no}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{fmtDate(r.invoice_date)}</td>
                    <td className="px-4 py-3 font-medium text-text">{r.customer_name}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">{size(r.kw)}</td>
                    <td className="px-4 py-3 text-right font-semibold whitespace-nowrap">{fmtRupees(r.total)}</td>
                    <td className="px-4 py-3">
                      <span title={r.cancel_reason ?? undefined} className={`px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap ${INVOICE_STATUS_PILL[r.status]}`}>{INVOICE_STATUS_LABEL[r.status]}</span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-4">
                        {manage && r.status === "issued" && (
                          <button type="button" onClick={(e) => { e.stopPropagation(); setCancelling(r); }} className="text-[13px] font-semibold text-red-600 hover:underline">Cancel</button>
                        )}
                        {work && canReissue(r, rows) && (
                          <PaidButton on={on} busy={busy === `re:${r.id}`} label="Re-issue"
                            onClick={() => void act(`re:${r.id}`, async () => setForm({ start: await fetchInvoiceStart(r.id), kw: r.kw, known: false, invoice: r, project: null }))} />
                        )}
                        <button type="button" onClick={(e) => { e.stopPropagation(); void act(`pdf:${r.id}`, () => downloadInvoicePdf(r.id)); }} disabled={busy === `pdf:${r.id}`}
                          className="text-[13px] font-semibold text-navy hover:underline disabled:opacity-60">
                          {busy === `pdf:${r.id}` ? "Preparing…" : "PDF"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-[13px] text-text-muted">No invoices.</td></tr>
                )}
              </tbody>
            </table>
          )}
        </ListCard>
      )}

      {cancelling && <CancelInvoice invoice={cancelling} onDone={(r) => { put(r); setCancelling(null); }} onClose={() => setCancelling(null)} />}
      {form && (
        <InvoiceModal projectId={form.project?.id ?? form.invoice?.project_id ?? null} quoteId={form.invoice?.quote_id ?? null} kw={form.kw}
          start={form.start} known={form.known} replaces={form.invoice}
          applicationId={form.project && !form.known ? form.project.application_id : null}
          onIssued={(r) => { put(r); setForm(null); }} onClose={() => setForm(null)} />
      )}
    </div>
  );
}
