"use client";

// Business Insights — the Partner Portal's analytics pages (Ultra plan): Lead
// conversion, Quotation, Project and Financing insights, and Business Reports
// (Excel downloads). Every page reads the same epc_insights figures (lib/insights,
// one small read per period, kept in the tab); Reports downloads the rows on click.

import { useEffect, useState, type ReactNode } from "react";
import { fetchInsights, insightsPeriod, monthLabel, pct, setInsightsPeriod, type Insights, type InsightsPeriod } from "@/lib/insights";
import { LEAD_STATUSES, LEAD_STATUS_LABEL, LEAD_SOURCE_LABEL, type LeadSource } from "@/lib/leads";
import { QUOTE_STATUSES, QUOTE_STATUS_LABEL } from "@/lib/quotes";
import { PROJECT_STAGES, STAGE_LABEL, PAYMENT_MODES, PAYMENT_LABEL } from "@/lib/projects";
import { OUTCOME_LABEL } from "@/lib/loan-status";
import { DEFAULT_LOAN_LENDERS, lenderLabelIn } from "@/lib/loan-lenders";
import { inrPlain, rupeesShort } from "@/lib/money";
import { authHeaders } from "@/lib/auth";
import { saveDownload } from "@/lib/storage";
import { notify } from "@/lib/notify";
import { ListTitle, ListToolbar } from "@/components/partner/ListKit";
import {
  KpiRow, KpiTile, MonthBars, ONE, Panel, PeriodPicker, RankBars, SegmentBar, SLOT, KPI_ICON, rupeeTick, type Part,
} from "./InsightsKit";

export type InsightsView = "lead_insights" | "quote_insights" | "project_insights" | "finance_insights" | "reports";
export const INSIGHT_VIEWS: InsightsView[] = ["lead_insights", "quote_insights", "project_insights", "finance_insights", "reports"];
const TITLE: Record<InsightsView, string> = {
  lead_insights: "Lead conversion", quote_insights: "Quotation insights", project_insights: "Project insights",
  finance_insights: "Financing analytics", reports: "Business reports",
};
const NEUTRAL = "#c5cfd9"; // what's left (outstanding) — not a series

const n = (v: number) => inrPlain(v);
const kw = (v: number) => `${inrPlain(Math.round(v * 100) / 100)} kW`;

export default function InsightsSection({ view }: { view: InsightsView }) {
  const [period, setPeriod] = useState<InsightsPeriod>(insightsPeriod);
  const [data, setData] = useState<Insights | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setBusy(true); setError(null);
    fetchInsights(period).then(
      (d) => { if (live) { setData(d); setBusy(false); } },
      (e: Error) => { if (live) { setError(e.message); setBusy(false); } },
    );
    return () => { live = false; };
  }, [period]);
  const pick = (p: InsightsPeriod) => { setInsightsPeriod(p); setPeriod(p); };

  return (
    <div>
      <ListToolbar left={<ListTitle>{TITLE[view]}</ListTitle>}>
        <PeriodPicker value={period} onChange={pick} busy={busy} />
      </ListToolbar>
      {error && !data && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">{error}</p>}
      {!data && !error && <Skeleton />}
      {data && (
        <div className={["flex flex-col gap-4 transition-opacity duration-200", busy ? "opacity-60" : ""].join(" ")} aria-busy={busy || undefined}>
          {view === "lead_insights" && <Leads d={data} />}
          {view === "quote_insights" && <Quotes d={data} />}
          {view === "project_insights" && <Projects d={data} />}
          {view === "finance_insights" && <Finance d={data} />}
          {view === "reports" && <Reports d={data} period={period} />}
        </div>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[108px] rounded-2xl bg-white border border-line animate-pulse" />)}</div>
      <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((i) => <div key={i} className="h-[300px] rounded-2xl bg-white border border-line animate-pulse" />)}</div>
    </div>
  );
}

const Grid = ({ children }: { children: ReactNode }) => <div className="grid gap-4 lg:grid-cols-2">{children}</div>;
const months = <T extends { m: string }>(rows: T[], today: string) => rows.map((r) => ({ ...r, label: monthLabel(r.m, today) }));

// ── Lead conversion ───────────────────────────────────────────────────────────
function Leads({ d }: { d: Insights }) {
  const l = d.leads;
  const open = l.status.new + l.status.contacted + l.status.quoted;
  const statusColor: Record<string, string> = { won: SLOT[5], lost: NEUTRAL };
  const keyed = (rows: { key: string | null; total: number; won: number }[], name: (k: string | null) => string) =>
    rows.map((r) => ({ label: name(r.key), value: r.total, figure: n(r.total), note: `${pct(r.won, r.total) ?? "0%"} won` }));
  return (
    <>
      <KpiRow>
        <KpiTile icon="people" label="Leads" value={n(l.total)} sub={`${n(open)} open`} />
        <KpiTile icon="trophy" label="Conversion" value={pct(l.status.won, l.total) ?? "—"} sub={`${n(l.status.won)} won · ${rupeesShort(l.won_value)}`} />
        <KpiTile icon="rupee" label="Open pipeline" value={rupeesShort(l.pipeline_value)} sub={`${n(open)} leads`} />
        <KpiTile icon="bell" label="Follow-ups due" value={n(l.followups_due)} warn={l.followups_due > 0} />
      </KpiRow>
      <Grid>
        <Panel title="Lead pipeline">
          <RankBars rows={LEAD_STATUSES.map((s) => ({
            label: LEAD_STATUS_LABEL[s], value: l.status[s], figure: n(l.status[s]), note: pct(l.status[s], l.total) ?? undefined, color: statusColor[s],
          }))} />
        </Panel>
        <Panel title="Leads by month">
          <MonthBars data={months(l.monthly, d.today)} fmt={n}
            series={[{ key: "total", label: "Leads", color: SLOT[0] }, { key: "won", label: "Won", color: SLOT[1] }]} />
        </Panel>
        <Panel title="By source">
          <RankBars rows={keyed(l.by_source, (k) => (k && k in LEAD_SOURCE_LABEL ? LEAD_SOURCE_LABEL[k as LeadSource] : "Not set"))} />
        </Panel>
        <Panel title="By team member">
          <RankBars rows={keyed(l.by_owner, (k) => k ?? "Not assigned")} />
        </Panel>
        <Panel title="Top cities" className="lg:col-span-2">
          <RankBars rows={keyed(l.by_city, (k) => k ?? "—")} />
        </Panel>
      </Grid>
    </>
  );
}

// ── Quotation insights ────────────────────────────────────────────────────────
function Quotes({ d }: { d: Insights }) {
  const q = d.quotes;
  const decided = q.status.sent + q.status.accepted + q.status.declined;
  const bands: [keyof typeof q.by_size, string][] = [
    ["upto3", "Up to 3 kW"], ["to5", "3 – 5 kW"], ["to10", "5 – 10 kW"], ["to50", "10 – 50 kW"], ["above50", "Above 50 kW"],
  ];
  return (
    <>
      <KpiRow>
        <KpiTile icon="file" label="Quotations" value={n(q.total)} sub={kw(q.kw)} />
        <KpiTile icon="rupee" label="Quoted value" value={rupeesShort(q.value)} sub={q.total ? `${rupeesShort(q.value / q.total)} average` : undefined} />
        <KpiTile icon="check" label="Approved value" value={rupeesShort(q.accepted_value)} sub={`${n(q.status.accepted)} approved · ${kw(q.accepted_kw)}`} />
        <KpiTile icon="trophy" label="Approval rate" value={pct(q.status.accepted, decided) ?? "—"} sub={`of ${n(decided)} sent`} />
      </KpiRow>
      <Grid>
        <Panel title="Quotation value by month" className="lg:col-span-2">
          <MonthBars data={months(q.monthly, d.today)} fmt={(v) => `₹${inrPlain(v)}`} axisFmt={rupeeTick}
            series={[{ key: "value", label: "Quoted", color: SLOT[0] }, { key: "accepted", label: QUOTE_STATUS_LABEL.accepted, color: SLOT[1] }]} />
        </Panel>
        <Panel title="Status">
          <SegmentBar parts={QUOTE_STATUSES.map((s, i): Part => ({ label: QUOTE_STATUS_LABEL[s], value: q.status[s], color: SLOT[i], figure: n(q.status[s]) }))} />
        </Panel>
        <Panel title="Residential and commercial">
          <RankBars rows={q.by_segment.map((s) => ({
            label: s.key === "commercial" ? "Commercial" : "Residential", value: s.value, figure: rupeesShort(s.value),
            note: `${n(s.total)} · ${kw(s.kw)}`,
          }))} />
        </Panel>
        <Panel title="System size" className="lg:col-span-2">
          <RankBars rows={bands.map(([k, label]) => ({ label, value: q.by_size[k], figure: n(q.by_size[k]), note: pct(q.by_size[k], q.total) ?? undefined }))} />
        </Panel>
      </Grid>
    </>
  );
}

// ── Project insights ──────────────────────────────────────────────────────────
function Projects({ d }: { d: Insights }) {
  const p = d.projects, inv = d.invoices;
  const done = (p.stages.commissioned ?? 0) + (p.stages.closed ?? 0);
  const fromCustomers = p.by_source.customer ?? 0, fromLenders = p.by_source.lender ?? 0;
  return (
    <>
      <KpiRow>
        <KpiTile icon="sun" label="Projects" value={n(p.total)} sub={kw(p.kw)} />
        <KpiTile icon="check" label="Commissioned" value={n(done)} sub={pct(done, p.total) ? `${pct(done, p.total)} of projects` : undefined} />
        <KpiTile icon="wallet" label="Received" value={rupeesShort(p.received)} sub={`of ${rupeesShort(p.value)}`} />
        <KpiTile icon="clock" label="Outstanding" value={rupeesShort(p.outstanding)} warn={p.overdue_n > 0}
          sub={p.overdue_n > 0 ? `${n(p.overdue_n)} overdue · ${rupeesShort(p.overdue_amount)}` : undefined} />
      </KpiRow>
      <Grid>
        <Panel title="Projects by stage">
          <RankBars rows={PROJECT_STAGES.map((s) => ({ label: STAGE_LABEL[s], value: p.stages[s] ?? 0, figure: n(p.stages[s] ?? 0) }))} />
        </Panel>
        <Panel title="Payments received by month">
          <MonthBars data={months(p.monthly, d.today)} fmt={(v) => `₹${inrPlain(v)}`} axisFmt={rupeeTick}
            series={[{ key: "received", label: "Received", color: ONE }]} />
        </Panel>
        <Panel title="Collection">
          <SegmentBar parts={[
            { label: "From customers", value: fromCustomers, color: SLOT[0], figure: rupeesShort(fromCustomers) },
            { label: "From lenders", value: fromLenders, color: SLOT[1], figure: rupeesShort(fromLenders) },
            { label: "Outstanding", value: p.outstanding, color: NEUTRAL, figure: rupeesShort(p.outstanding) },
          ]} />
        </Panel>
        <Panel title="Payment mode">
          <SegmentBar parts={PAYMENT_MODES.map((m, i): Part => ({ label: PAYMENT_LABEL[m], value: p.modes[m] ?? 0, color: SLOT[i], figure: n(p.modes[m] ?? 0) }))} />
        </Panel>
        <Panel title="Invoiced by month" sub={`${n(inv.total)} invoices · ${rupeesShort(inv.value)} · GST ${rupeesShort(inv.gst)}`} className="lg:col-span-2">
          <MonthBars data={months(inv.monthly, d.today)} fmt={(v) => `₹${inrPlain(v)}`} axisFmt={rupeeTick}
            series={[{ key: "value", label: "Invoiced", color: ONE }]} />
        </Panel>
      </Grid>
    </>
  );
}

// ── Financing analytics ───────────────────────────────────────────────────────
function Finance({ d }: { d: Insights }) {
  const a = d.loans;
  const decided = a.approved + a.rejected;
  return (
    <>
      <KpiRow>
        <KpiTile icon="file" label="Applications" value={n(a.total)} sub={a.drafts ? `${n(a.drafts)} drafts` : undefined} />
        <KpiTile icon="check" label="Approval rate" value={pct(a.approved, decided) ?? "—"}
          sub={`${n(a.approved)} approved${a.tat_days != null ? ` · ${a.tat_days} days avg.` : ""}`} />
        <KpiTile icon="bank" label="Sanctioned" value={rupeesShort(a.sanctioned)} />
        <KpiTile icon="wallet" label="Disbursed" value={rupeesShort(a.disbursed)} sub={a.disbursed_n ? `${n(a.disbursed_n)} loans` : undefined} />
      </KpiRow>
      <Grid>
        <Panel title="Applications by month">
          <MonthBars data={months(a.monthly, d.today)} fmt={n}
            series={[{ key: "total", label: "Applied", color: SLOT[0] }, { key: "approved", label: "Approved", color: SLOT[1] }]} />
        </Panel>
        <Panel title="Status">
          <SegmentBar parts={[
            { label: OUTCOME_LABEL.review, value: a.review, color: SLOT[0], figure: n(a.review) },
            { label: OUTCOME_LABEL.approved, value: a.approved, color: SLOT[1], figure: n(a.approved) },
            { label: OUTCOME_LABEL.rejected, value: a.rejected, color: SLOT[2], figure: n(a.rejected) },
          ]} />
        </Panel>
        <Panel title="Loan amounts">
          <RankBars rows={[
            { label: "Project cost", value: a.project_cost, figure: rupeesShort(a.project_cost) },
            { label: "Applied", value: a.applied, figure: rupeesShort(a.applied) },
            { label: "Sanctioned", value: a.sanctioned, figure: rupeesShort(a.sanctioned) },
            { label: "Disbursed", value: a.disbursed, figure: rupeesShort(a.disbursed) },
          ]} />
        </Panel>
        <Panel title="By lender">
          <RankBars rows={a.by_lender.map((r) => ({
            label: lenderLabelIn(DEFAULT_LOAN_LENDERS, r.key), value: r.sanctioned || r.total,
            figure: r.sanctioned ? rupeesShort(r.sanctioned) : `${n(r.total)} approved`, note: r.sanctioned ? `${n(r.total)} loans` : undefined,
          }))} />
        </Panel>
      </Grid>
    </>
  );
}

// ── Business reports (Excel) ──────────────────────────────────────────────────
type ReportKey = "leads" | "quotes" | "invoices" | "projects" | "loans";
function Reports({ d, period }: { d: Insights; period: InsightsPeriod }) {
  const [busy, setBusy] = useState<ReportKey | null>(null);
  const list: { key: ReportKey; title: string; count: string; icon: keyof typeof KPI_ICON }[] = [
    { key: "leads", title: "Leads", count: `${n(d.leads.total)} leads`, icon: "people" },
    { key: "quotes", title: "Quotations", count: `${n(d.quotes.total)} quotations`, icon: "file" },
    { key: "invoices", title: "Invoices", count: `${n(d.invoices.total)} invoices`, icon: "rupee" },
    { key: "projects", title: "Projects and payments", count: `${n(d.projects.total)} projects`, icon: "sun" },
    { key: "loans", title: "Loan applications", count: `${n(d.loans.total)} applications`, icon: "bank" },
  ];
  async function download(k: ReportKey) {
    setBusy(k);
    try {
      const res = await fetch(`/api/epc/reports?type=${k}&months=${period ?? "all"}`, { headers: authHeaders() });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      await saveDownload(res, `${k}.xlsx`);
    } catch (e) {
      notify.error("Couldn't download the report: " + (e as Error).message);
    } finally { setBusy(null); }
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {list.map((r) => (
        <section key={r.key} className="bg-white rounded-2xl border border-line p-5 shadow-sm flex flex-col">
          <div className="flex items-center gap-3">
            <span aria-hidden className="w-10 h-10 rounded-xl bg-navy-tint text-navy grid place-items-center shrink-0">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{KPI_ICON[r.icon]}</svg>
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-navy-ink">{r.title}</h3>
              <p className="text-[12.5px] text-text-muted">{r.count}</p>
            </div>
          </div>
          <button type="button" onClick={() => void download(r.key)} disabled={busy !== null}
            className="mt-5 h-10 w-full inline-flex items-center justify-center gap-2 rounded-xl border border-line text-[13.5px] font-semibold text-navy hover:bg-navy-soft disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy">
            <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
            {busy === r.key ? "Preparing…" : "Download Excel"}
          </button>
        </section>
      ))}
    </div>
  );
}
