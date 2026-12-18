"use client";

// Quotations — every quotation the company made, newest first, in Residential /
// Commercial tabs: search, status filter, open (edit), download. "New quotation"
// asks for the template — Simple (standard) or the company's Custom one.
// "From bill photo" (Partner Portal v2) drafts one from the customer's electricity bill.
// Flow v3 (Sustera Ventures, the gozerobils builder — 19/12/2026): one list of
// customers instead, each with its Quotation, PCR and Customer agreement
// (components/quotation/CustomerApplications).

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { NAVY, SectionGate } from "@/components/partner/PartnerShell";
import NewQuoteChooser from "@/components/partner/NewQuoteChooser";
import BillToQuote, { BillButton } from "@/components/partner/BillToQuote";
import CustomTemplateBanner from "@/components/partner/CustomTemplateBanner";
import CustomerApplications from "@/components/quotation/CustomerApplications";
import { FilterTabs, ListCard, ListToolbar, SearchBox, LIST_BTN, LIST_HEAD_ROW, LIST_ROW, LIST_THEAD } from "@/components/partner/ListKit";
import { downloadQuotation } from "@/components/quotation/form-kit";
import { customOf, fetchQuote, fetchQuotes, downloadQuotePdf, setQuoteStatus, QUOTE_STATUSES, QUOTE_STATUS_LABEL, QUOTE_STATUS_PILL, type QuoteRow, type QuoteStatus } from "@/lib/quotes";
import { invoiceStartOfQuote, type InvoiceStart } from "@/lib/invoices";
import { InvoiceModal, PaidButton } from "@/components/partner/ProjectInvoices";
import { fetchQuoteTemplate, isFlowV3, keepQuoteSerial, type QuoteTemplate } from "@/lib/quotation-template";
import { fmtDate } from "@/lib/dates";
import { fmtRupees } from "@/lib/money";
import { getBusiness } from "@/lib/auth";
import { canWork, hasModule, portalV2 } from "@/lib/epc-roles";
import { fetchSubscription, fetchWhatsAppOn, hasFeature } from "@/lib/subscription";
import { whatsAppQuote } from "@/lib/wa-share";
import { notify } from "@/lib/notify";
import WhatsAppButton from "@/components/partner/WhatsAppButton";

type Segment = "residential" | "commercial";
const SEGMENTS: [Segment, string][] = [["residential", "Residential"], ["commercial", "Commercial"]];

export default function QuotesPage() {
  return <SectionGate section="quotation"><Quotations /></SectionGate>;
}

// The company's template (a cached read) decides the page.
function Quotations() {
  const [tpl, setTpl] = useState<QuoteTemplate | null | undefined>(undefined);
  useEffect(() => { fetchQuoteTemplate().then(setTpl, () => setTpl(null)); }, []);
  if (tpl === undefined) return <p className="text-[13px] text-text-muted">Loading…</p>;
  if (tpl && isFlowV3(tpl)) {
    // A saved quotation used its number: the next one is suggested, with no read.
    const onSerial = (n: number) => { keepQuoteSerial(n); setTpl((t) => t && { ...t, serial_next: Math.max(t.serial_next ?? 1, n) }); };
    return <CustomerApplications tpl={tpl} onSerial={onSerial} />;
  }
  return <QuotesList tpl={tpl} />;
}

function QuotesList({ tpl }: { tpl: QuoteTemplate | null }) {
  const router = useRouter();
  const me = getBusiness();
  const work = canWork(me);
  const ownerName = (me?.contact_name || "").trim() || "—"; // a quotation with no staff member = the owner's
  const [rows, setRows] = useState<QuoteRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [segment, setSegment] = useState<Segment>("residential");
  const [status, setStatus] = useState<QuoteStatus | "all">("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [choose, setChoose] = useState(false);
  const [fromBill, setFromBill] = useState(false); // "From bill photo" (Partner Portal v2)

  // The Commercial tab is kept in the address (?seg=commercial), so Back / "← Quotations" return to it.
  useEffect(() => { if (new URLSearchParams(window.location.search).get("seg") === "commercial") setSegment("commercial"); }, []);
  useEffect(() => { fetchQuotes().then(setRows, () => setFailed(true)); }, []);
  // One-tap WhatsApp share (Partner Portal v2, paid).
  const v2 = portalV2(me);
  const [wa, setWa] = useState(false);
  useEffect(() => { if (v2) fetchWhatsAppOn().then(setWa, () => {}); }, [v2]);
  // Invoices (paid, and the Invoices feature): an approved quotation's invoice, its details filled in from the quotation.
  const invoices = v2 && work && hasModule(me, "invoices");
  const [invOn, setInvOn] = useState(false);
  const [invoicing, setInvoicing] = useState<{ quote: QuoteRow; start: InvoiceStart } | null>(null);
  useEffect(() => { if (invoices) fetchSubscription().then((s) => setInvOn(hasFeature(s, "invoices")), () => {}); }, [invoices]);
  async function invoice(r: QuoteRow) {
    setBusy(`inv:${r.id}`);
    try { setInvoicing({ quote: r, start: invoiceStartOfQuote((await fetchQuote(r.id)).doc, r.total) }); }
    catch (e) { notify.error((e as Error).message); } finally { setBusy(null); }
  }
  async function changeStatus(r: QuoteRow, s: QuoteStatus) {
    if (s === r.status) return;
    setBusy(`st:${r.id}`);
    try { await setQuoteStatus(r.id, s); setRows((all) => (all ?? []).map((x) => (x.id === r.id ? { ...x, status: s } : x))); }
    catch (e) { notify.error((e as Error).message || "Couldn't change the status."); } finally { setBusy(null); }
  }
  async function share(id: string) {
    setBusy(`wa:${id}`);
    try { await whatsAppQuote(id); } catch (e) { notify.error((e as Error).message); } finally { setBusy(null); }
  }

  const inSegment = useMemo(() => (rows ?? []).filter((r) => r.segment === segment), [rows, segment]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return inSegment.filter((r) => (status === "all" || r.status === status)
      && (!s || [r.quote_no, r.customer_name, r.customer_mobile].some((v) => String(v ?? "").toLowerCase().includes(s))));
  }, [inSegment, status, q]);
  const count = (k: QuoteStatus | "all") => inSegment.filter((r) => k === "all" || r.status === k).length;

  // A custom-template quotation's PDF is made again from its saved request.
  async function download(r: QuoteRow) {
    setBusy(r.id);
    try {
      if (r.kind === "standard") await downloadQuotePdf(r.id);
      else {
        const c = customOf((await fetchQuote(r.id)).doc);
        if (!c) throw new Error("This quotation was not found.");
        await downloadQuotation(c.body);
      }
    } catch (e) { notify.error((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <div>
      <CustomTemplateBanner tpl={tpl} />

      {/* Residential / Commercial on the left; search + the new-quotation actions on the right */}
      <ListToolbar left={
        <div className="inline-flex p-1 rounded-xl bg-white border border-line">
          {SEGMENTS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => { setSegment(k); setStatus("all"); window.history.replaceState(null, "", k === "commercial" ? "/dashboard/quotes?seg=commercial" : "/dashboard/quotes"); }}
              className={["px-5 py-2 rounded-lg text-[14px] font-semibold", segment === k ? "text-white" : "text-text-mid hover:text-text"].join(" ")}
              style={segment === k ? { background: NAVY } : undefined}>
              {label} <span className="opacity-70">{(rows ?? []).filter((r) => r.segment === k).length}</span>
            </button>
          ))}
        </div>
      }>
        <SearchBox q={q} onQ={setQ} placeholder="Search number, customer, mobile" />
        {work && v2 && <BillButton label="From bill photo" onClick={() => setFromBill(true)} />}
        {work && (
          <button type="button" onClick={() => setChoose(true)} className={LIST_BTN} style={{ background: NAVY }}>
            + New quotation
          </button>
        )}
      </ListToolbar>

      {choose && <NewQuoteChooser segment={segment} tpl={tpl} onClose={() => setChoose(false)} />}
      {fromBill && <BillToQuote quotes={rows ?? []} tpl={tpl} onClose={() => setFromBill(false)} />}

      {failed ? (
        <p className="text-[13px] text-red-600">Couldn&apos;t load your quotations. Please refresh.</p>
      ) : !rows ? (
        <p className="text-[13px] text-text-muted">Loading…</p>
      ) : (
        <ListCard tabs={<FilterTabs label="Status" active={status} onPick={setStatus}
          tabs={(["all", ...QUOTE_STATUSES] as const).map((k) => ({ key: k, label: k === "all" ? "All" : QUOTE_STATUS_LABEL[k], count: count(k) }))} />}>
          <table className="w-full text-[13.5px] min-w-[860px]">
            <thead className={LIST_THEAD}>
              <tr className={LIST_HEAD_ROW}>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Quotation</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold text-right">Size</th>
                <th className="px-4 py-3 font-semibold text-right">Amount</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">By</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={LIST_ROW}
                  onClick={() => router.push(r.kind === "custom" ? `/dashboard/quotation?id=${r.id}` : `/dashboard/quotes/${r.id}`)}>
                  <td className="px-4 py-3 whitespace-nowrap">{fmtDate(r.quote_date)}</td>
                  <td className="px-4 py-3 font-semibold text-navy whitespace-nowrap">{r.quote_no}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-text">{r.customer_name || "—"}</div>
                    {r.customer_mobile && <div className="text-[12px] text-text-muted">+91 {r.customer_mobile}</div>}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">{r.kw ? `${+Number(r.kw).toFixed(2)} kW` : "—"}</td>
                  <td className="px-4 py-3 text-right font-semibold whitespace-nowrap">{fmtRupees(r.total)}</td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    {work ? (
                      <select value={r.status} onChange={(e) => void changeStatus(r, e.target.value as QuoteStatus)} disabled={busy === `st:${r.id}`} aria-label={`Status of ${r.quote_no}`}
                        className={`px-2.5 py-1 rounded-full text-[12px] font-semibold border-0 outline-none cursor-pointer disabled:opacity-60 ${QUOTE_STATUS_PILL[r.status]}`}>
                        {QUOTE_STATUSES.map((s) => <option key={s} value={s}>{QUOTE_STATUS_LABEL[s]}</option>)}
                      </select>
                    ) : <span className={`px-2.5 py-1 rounded-full text-[12px] font-semibold ${QUOTE_STATUS_PILL[r.status]}`}>{QUOTE_STATUS_LABEL[r.status]}</span>}
                  </td>
                  <td className="px-4 py-3 text-text-mid whitespace-nowrap">{r.created_by?.name || ownerName}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {invoices && r.status === "accepted" && <PaidButton on={invOn} busy={busy === `inv:${r.id}`} label="Invoice" onClick={() => void invoice(r)} className="mr-4" />}
                    {v2 && r.kind === "standard" && <WhatsAppButton on={wa} busy={busy === `wa:${r.id}`} onClick={() => void share(r.id)} className="mr-4" />}
                    <button type="button" onClick={(e) => { e.stopPropagation(); void download(r); }} disabled={busy === r.id}
                      className="text-[13px] font-semibold text-navy hover:underline disabled:opacity-60 whitespace-nowrap">
                      {busy === r.id ? "Preparing…" : "PDF"}
                    </button>
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-[13px] text-text-muted">No quotations.</td></tr>
              )}
            </tbody>
          </table>
        </ListCard>
      )}

      {invoicing && (
        <InvoiceModal projectId={null} quoteId={invoicing.quote.id} kw={invoicing.quote.kw} start={invoicing.start}
          onIssued={(r) => { setInvoicing(null); notify.success(`Invoice ${r.invoice_no} issued.`); }} onClose={() => setInvoicing(null)} />
      )}
    </div>
  );
}
