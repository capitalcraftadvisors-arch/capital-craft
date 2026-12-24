"use client";

// The Partner Portal v2 dashboard — the new portal (portalV2), Site staff never
// (they go straight to their projects). Top to bottom: Add lead / New quotation / EMI
// calculator / Apply for loan + the period; the business summary (5 equal tiles);
// then equal cards, two a row: the sales pipeline, today's follow-ups, customer
// payments due (WhatsApp reminder, paid), insurance due, lead owners (whoever sees
// everyone's work) and the relationship managers. Lists scroll inside their card.
// A card or button shows only with its feature (lib/epc-roles hasModule).
// What needs attention lives in Loan → Document pending (its red count); the cash
// vs loan split and the loan summary are gone (the user, 11/12/2026).
// One read per period (lib/dashboard-v2 → epc_dashboard, 0130) that the database
// scopes to the signed-in person's role. Every tile and row opens its list.
// Flow v3 (Sustera): the lead funnel adds Follow up; Quotation sent opens Leads and
// Quotation won (in Quotations) ends it; quotations, PCRs and agreements all open Quotations.
// Also home to the portal's dependency-free Donut (the classic home uses it).

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import WhatsAppButton from "@/components/partner/WhatsAppButton";
import { NAVY_ACCENT } from "@/components/partner/PartnerShell";
import { getBusiness, loanAccess, loanLocked, insuranceAccess } from "@/lib/auth";
import { showLoanReview } from "@/components/partner/PlanLock";
import { canWork, hasModule, seesAll } from "@/lib/epc-roles";
import { fetchSubscription, hasFeature } from "@/lib/subscription";
import { remindPayment } from "@/lib/project-payments";
import { notify } from "@/lib/notify";
import { fmtDate, localIsoDate } from "@/lib/dates";
import { fmtRupees, inrPlain, rupeesShort } from "@/lib/money";
import { LEAD_STATUS_LABEL, leadStatusLabel } from "@/lib/leads";
import { fetchDashboard, DASH_PERIODS, type Dashboard, type DashPeriod, type InsuranceDueRow, type PaymentDueRow } from "@/lib/dashboard-v2";

/** The Loans section filters a dashboard row opens. */
export type LoanFilter = "all" | "under_review" | "updated" | "approved" | "rejected" | "tranche_pending";
export type Rm = { name: string; phone: string };

const PERIOD_KEY = () => `cc_dash_period:${getBusiness()?.id ?? ""}`;
function savedPeriod(): DashPeriod {
  try {
    const v = localStorage.getItem(PERIOD_KEY()) as DashPeriod | null;
    return v && DASH_PERIODS.some((p) => p.key === v) ? v : "month";
  } catch { return "month"; }
}

const kwText = (kw: number) => `${inrPlain(Number(kw) || 0)} kW`;
const daysText = (d: number) => {
  const n = Math.abs(d);
  return d < 0 ? `expired ${n} ${n === 1 ? "day" : "days"} ago` : `${n} ${n === 1 ? "day" : "days"} left`;
};

// ── Pieces ────────────────────────────────────────────────────────────────────
const Svg = ({ children, size = 18, w = 1.9 }: { children: ReactNode; size?: number; w?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const I = {
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  rupee: <path d="M7 5h10M7 9h10M14 19 7.5 13H10a4 4 0 0 0 0-8" />,
  check: <><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="m8 12 3 3 5-6" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  down: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v9M8 12.5l4 4 4-4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  funnel: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
  phone: <path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />,
  wallet: <><rect x="3" y="6" width="18" height="14" rx="2.5" /><path d="M3 10h18M16 15h2" /></>,
  shield: <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" /></>,
  headset: <><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="14" width="4" height="6" rx="1.5" /><rect x="17" y="14" width="4" height="6" rx="1.5" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
};

/** An icon on a navy chip (tile + card headings). */
const Well = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <span aria-hidden className={`grid place-items-center shrink-0 bg-navy-tint text-navy ${className}`}>{children}</span>
);
/** A round avatar with a name's first letters. */
const initials = (name: string) => (
  <span aria-hidden className="w-9 h-9 rounded-full grid place-items-center shrink-0 bg-navy-tint text-navy text-[12.5px] font-bold">
    {name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "•"}
  </span>
);
/** A list row inside a card. */
const ROW = "flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-left cursor-pointer transition-colors hover:bg-navy-mist focus-visible:outline-none focus-visible:border-navy";
const Empty = ({ text }: { text: string }) => (
  <div className="h-full grid place-items-center text-[13.5px] text-text-muted">{text}</div>
);
/** A count beside a card's title. */
const Count = ({ n }: { n: number }) => (
  <span className="min-w-[24px] h-6 px-2 rounded-full bg-navy-tint text-[12px] font-bold text-navy grid place-items-center tabular-nums">{n}</span>
);

/** Every dashboard card: the same size; its body scrolls. */
function Card({ title, icon, count, onTitle, id, children }: {
  title: string; icon: ReactNode; count?: number; onTitle?: () => void; id?: string; children: ReactNode;
}) {
  const head = (
    <>
      <Well className="w-10 h-10 rounded-xl"><Svg>{icon}</Svg></Well>
      <span className="font-display text-[16px] font-bold text-navy-ink">{title}</span>
      {count != null && count > 0 && <Count n={count} />}
    </>
  );
  return (
    <section id={id} className="flex flex-col h-[420px] min-w-0 rounded-2xl bg-white border border-line p-5 sm:p-6 scroll-mt-4">
      <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
        {onTitle ? (
          <button type="button" onClick={onTitle} className="group flex items-center gap-3 min-w-0 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy">
            {head}
            <span className="text-text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-navy"><Svg size={16} w={2.2}>{I.arrow}</Svg></span>
          </button>
        ) : <div className="flex items-center gap-3 min-w-0">{head}</div>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto -mx-1.5 px-1.5 [scrollbar-width:thin]">{children}</div>
    </section>
  );
}

const BTN = "inline-flex items-center gap-2 h-11 px-5 rounded-xl text-[13.5px] font-semibold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2";
const BTN_SOFT = `${BTN} bg-white border border-navy text-navy hover:bg-navy/[0.06]`;

export default function DashboardV2({ rms, flowV3: v3 = false, onQuotation, onLoans, onInsurance, onRenew, renewing, onEmi }: {
  rms: Rm[];
  flowV3?: boolean;                      // flow v3 (lib/quotation-template isFlowV3): Sustera's funnel + its Quotations card
  onQuotation: () => void;               // "New quotation" — the company's quotation builder
  onLoans: (f: LoanFilter) => void;      // the Loans section, filtered
  onInsurance: (due: boolean) => void;   // the Insurance section (due = Due for renewal)
  onRenew: () => void; renewing: boolean; // a new insurance application
  onEmi?: () => void;                    // the plan: the EMI calculator lives on the dashboard
}) {
  const router = useRouter();
  const go = (href: string) => router.push(href);
  const me = getBusiness();
  const work = canWork(me), all = seesAll(me);
  const leads = hasModule(me, "leads"), projects = hasModule(me, "projects");
  const seeLoans = loanAccess(me) && hasModule(me, "loans");
  const lockedLoans = loanLocked(me) && hasModule(me, "loans");
  const seeIns = insuranceAccess(me) && hasModule(me, "insurance");
  const quotes = hasModule(me, "quotes");
  const toQuotes = () => go("/dashboard/quotes");

  const [period, setPeriod] = useState<DashPeriod>(savedPeriod);
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true); setFailed(false);
    fetchDashboard(period)
      .then((d) => { if (live) setData(d); }, () => { if (live) setFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [period]);
  function pick(p: DashPeriod) {
    setPeriod(p);
    try { localStorage.setItem(PERIOD_KEY(), p); } catch { /* best effort */ }
  }

  // WhatsApp (paid) — read only when there is a payment to remind about.
  const [wa, setWa] = useState(false);
  const hasDue = !!data?.payments_due.length;
  useEffect(() => { if (hasDue && work && projects) fetchSubscription().then((s) => setWa(hasFeature(s, "whatsapp")), () => {}); }, [hasDue, work, projects]);
  const [reminding, setReminding] = useState<string | null>(null);
  async function remind(p: PaymentDueRow) {
    setReminding(p.id);
    try { await remindPayment({ customer: p.customer, mobile: p.mobile, balance: p.balance }); }
    catch (e) { notify.error((e as Error).message || "Couldn't send the reminder."); }
    finally { setReminding(null); }
  }
  const toPayments = () => {
    const el = document.getElementById("cc-payments-due");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); else go("/dashboard/projects");
  };

  const today = localIsoDate(new Date());
  const d = data;
  const dash = (v: string) => (d ? v : "…");
  const waiting = !d ? <Empty text={failed ? "—" : "Loading…"} /> : null;

  const tiles: { label: string; value: string; icon: ReactNode; tone: string; onClick: () => void }[] = [
    { label: "Total project value", value: dash(rupeesShort(d?.summary.project_value ?? 0)), icon: I.rupee, tone: "text-navy-ink", onClick: () => go("/dashboard/projects") },
    { label: "Projects confirmed", value: dash(String(d?.summary.projects ?? 0)), icon: I.check, tone: "text-navy-ink", onClick: () => go("/dashboard/projects") },
    { label: "Capacity", value: dash(kwText(d?.summary.kw ?? 0)), icon: I.sun, tone: "text-navy-ink", onClick: () => go("/dashboard/projects") },
    { label: "Amount received", value: dash(rupeesShort(d?.summary.received ?? 0)), icon: I.down, tone: "text-cc-green", onClick: () => go("/dashboard/projects") },
    { label: "Amount pending", value: dash(rupeesShort(d?.summary.pending ?? 0)), icon: I.clock, tone: "text-warn-ink", onClick: toPayments },
  ];

  const p = d?.pipeline;
  const funnel: { rows: { label: string; n: number; amount?: number; open: () => void }[]; color: string }[] = [
    ...(leads ? [{ color: NAVY_ACCENT, rows: [
      { label: "Leads", n: p?.leads ?? 0, open: () => go("/dashboard/leads") },
      { label: LEAD_STATUS_LABEL.contacted, n: p?.contacted ?? 0, open: () => go("/dashboard/leads?f=contacted") },
      // Flow v3: a Quotation sent lead stays in Leads; a Quotation won one moves to Quotations.
      ...(v3 ? [
        { label: LEAD_STATUS_LABEL.follow_up, n: p?.follow_up ?? 0, open: () => go("/dashboard/leads?f=follow_up") },
        { label: LEAD_STATUS_LABEL.quoted, n: p?.quoted ?? 0, open: () => go("/dashboard/leads?f=quoted") },
        { label: leadStatusLabel("won", true), n: p?.won ?? 0, open: toQuotes },
      ] : [
        { label: LEAD_STATUS_LABEL.quoted, n: p?.quoted ?? 0, open: () => go("/dashboard/leads?f=quoted") },
        { label: LEAD_STATUS_LABEL.won, n: p?.won ?? 0, open: () => go("/dashboard/leads?f=won") },
      ]),
    ] }] : []),
    ...(seeLoans ? [{ color: "#178a5c", rows: [
      { label: "Loans filed", n: p?.loans_filed ?? 0, open: () => onLoans("all") },
      { label: "Approved", n: p?.approved ?? 0, open: () => onLoans("approved") },
      { label: "1st tranche", n: p?.first_tranche ?? 0, open: () => onLoans("approved") },
      { label: "2nd tranche pending", n: p?.second_pending ?? 0, open: () => onLoans("tranche_pending") },
    ] }] : []),
    // Its quotations, PCRs and agreements are all in Quotations (19/12/2026).
    ...(v3 && quotes ? [{ color: "#0e7490", rows: [
      { label: "Customer quotations", n: d?.customer_apps?.quotations ?? 0, amount: d?.customer_apps?.quotations_value ?? 0, open: toQuotes },
      { label: "PCRs", n: d?.customer_apps?.pcr ?? 0, amount: d?.customer_apps?.pcr_value ?? 0, open: toQuotes },
      { label: "Agreements", n: d?.customer_apps?.agreements ?? 0, amount: d?.customer_apps?.agreements_value ?? 0, open: toQuotes },
    ] }] : []),
  ];

  return (
    <div className="flex flex-col gap-8">
      {/* Start something (left) + the period (right) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          {work && leads && (
            <button type="button" onClick={() => go("/dashboard/leads?new=1")}
              className={`${BTN} text-white shadow-sm hover:brightness-110`} style={{ background: NAVY_ACCENT }}>
              <Svg size={16} w={2.4}>{I.plus}</Svg>
              Add lead
            </button>
          )}
          {work && quotes && <button type="button" onClick={onQuotation} className={BTN_SOFT}>New quotation</button>}
          {onEmi && <button type="button" onClick={onEmi} className={BTN_SOFT}>EMI calculator</button>}
          {work && (seeLoans || lockedLoans) && (
            <button type="button" onClick={() => (lockedLoans ? showLoanReview() : go("/dashboard/apply/chat"))} className={BTN_SOFT}>
              Apply for loan
            </button>
          )}
        </div>
        <div className="relative shrink-0">
          <select value={period} onChange={(e) => pick(e.target.value as DashPeriod)} aria-label="Period"
            className="appearance-none h-11 rounded-xl bg-white border border-line pl-4 pr-10 text-[13.5px] font-semibold text-navy-ink cursor-pointer hover:border-navy focus:outline-none focus:border-navy">
            {DASH_PERIODS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
          <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-navy"><Svg size={15} w={2.2}>{I.chevron}</Svg></span>
        </div>
      </div>

      {failed && <p role="alert" className="text-[13px] text-red-600">Couldn&apos;t load your dashboard. Please refresh.</p>}

      <div className={["flex flex-col gap-8 transition-opacity", loading && d ? "opacity-60" : ""].join(" ")}>
        {/* Business summary — five equal tiles (the projects' figures) */}
        {projects && <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-5">
          {tiles.map((t) => (
            <button key={t.label} type="button" onClick={t.onClick}
              className="flex flex-col justify-between h-[132px] rounded-2xl bg-white border border-line p-5 text-left transition-all duration-150 hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy">
              <span className="flex items-center gap-2.5">
                <Well className="w-9 h-9 rounded-xl"><Svg size={17}>{t.icon}</Svg></Well>
                <span className="text-[12.5px] font-medium text-text-mid leading-tight">{t.label}</span>
              </span>
              <span className={`font-display text-[26px] font-bold tabular-nums truncate ${t.tone}`}>{t.value}</span>
            </button>
          ))}
        </div>}

        {/* Equal cards, two a row */}
        <div className="grid gap-8 lg:grid-cols-2">
          {funnel.length > 0 && <Card title="Sales pipeline" icon={I.funnel}>
            <div className="flex flex-col gap-4">
              {funnel.map((g, gi) => {
                const max = Math.max(1, ...g.rows.map((r) => r.n));
                const money = g.rows.some((r) => r.amount != null); // a row with ₹ needs a wider figure column
                return (
                  <div key={gi} className={gi > 0 ? "pt-4 border-t border-line" : ""}>
                    {g.rows.map((r) => (
                      <button key={r.label} type="button" onClick={r.open}
                        className={["w-full grid items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-navy-mist focus-visible:outline-none focus-visible:bg-navy-mist",
                          money ? "grid-cols-[minmax(0,140px)_1fr_124px]" : "grid-cols-[minmax(0,140px)_1fr_48px]"].join(" ")}>
                        <span className="text-[13.5px] text-text-mid truncate">{r.label}</span>
                        <span className="h-3 rounded-full bg-grey-chip overflow-hidden">
                          <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${r.n ? Math.max(4, (r.n / max) * 100) : 0}%`, background: g.color }} />
                        </span>
                        <span className="text-[14.5px] font-bold text-navy-ink tabular-nums text-right whitespace-nowrap">
                          {r.amount != null && <span className="text-[12px] font-medium text-text-muted mr-2">{dash(rupeesShort(r.amount))}</span>}
                          {dash(String(r.n))}
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          </Card>}

          {leads && <Card title="Today's follow-ups" icon={I.phone} count={d?.followups_today.length} onTitle={() => go("/dashboard/leads?f=due")}>
            {waiting ?? (d!.followups_today.length === 0 ? <Empty text="No follow-ups due." /> : (
              <ul className="flex flex-col gap-1.5">
                {d!.followups_today.map((f) => (
                  <li key={f.id} role="button" tabIndex={0} onClick={() => go("/dashboard/leads?f=due")}
                    onKeyDown={(e) => { if (e.key === "Enter") go("/dashboard/leads?f=due"); }} className={ROW}>
                    {initials(f.name)}
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-semibold text-navy-ink truncate">{f.name}</span>
                      <span className="block text-[12px] text-text-muted truncate">
                        {[f.mobile ? `+91 ${f.mobile}` : null, all ? f.owner : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className={`shrink-0 px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap ${f.follow_up_at < today ? "text-red-600" : "text-amber-700"}`}>
                      {fmtDate(f.follow_up_at)}
                    </span>
                  </li>
                ))}
              </ul>
            ))}
          </Card>}

          {projects && <Card title="Customer payments due" icon={I.wallet} id="cc-payments-due" count={d?.payments_due.length}>
            {waiting ?? (d!.payments_due.length === 0 ? <Empty text="No payments due." /> : (
              <ul className="flex flex-col gap-1.5">
                {d!.payments_due.map((r) => (
                  <li key={r.id} role="button" tabIndex={0} onClick={() => go(`/dashboard/projects?open=${r.id}`)}
                    onKeyDown={(e) => { if (e.key === "Enter") go(`/dashboard/projects?open=${r.id}`); }} className={ROW}>
                    {initials(r.customer ?? "")}
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-semibold text-navy-ink truncate">{r.customer || (r.mobile ? `+91 ${r.mobile}` : "—")}</span>
                      <span className="block text-[12px] text-text-muted truncate">
                        {r.mobile ? `+91 ${r.mobile} · ` : ""}
                        <span className={r.due_on && r.due_on < today ? "text-red-600 font-semibold" : ""}>Due {fmtDate(r.due_on)}</span>
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[14px] font-bold text-navy-ink tabular-nums whitespace-nowrap">{fmtRupees(r.balance)}</span>
                      <span className="block text-[11.5px] text-text-muted tabular-nums whitespace-nowrap">
                        <span className="text-cc-green">{fmtRupees(r.received)}</span> of {fmtRupees(r.cost)}
                      </span>
                    </span>
                    {work && r.mobile && (
                      <WhatsAppButton on={wa} busy={reminding === r.id} onClick={() => void remind(r)} label="Remind" className="shrink-0" />
                    )}
                  </li>
                ))}
              </ul>
            ))}
          </Card>}

          {seeIns && (
            <Card title="Insurance due" icon={I.shield} count={d?.insurance_due.length} onTitle={() => onInsurance(true)}>
              {waiting ?? (d!.insurance_due.length === 0 ? <Empty text="No policies due." /> : (
                <ul className="flex flex-col gap-1.5">
                  {d!.insurance_due.map((r: InsuranceDueRow) => (
                    <li key={r.id} role="button" tabIndex={0} onClick={() => go(`/dashboard/insurance/${r.id}/step-1`)}
                      onKeyDown={(e) => { if (e.key === "Enter") go(`/dashboard/insurance/${r.id}/step-1`); }} className={ROW}>
                      {initials(r.name)}
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-semibold text-navy-ink truncate">{r.name}</span>
                        <span className={`block text-[12px] font-medium ${r.days_left < 0 ? "text-red-600" : "text-warn-ink"}`}>
                          {fmtDate(r.policy_to_date)} · {daysText(r.days_left)}
                        </span>
                      </span>
                      {work && (
                        <button type="button" disabled={renewing} onClick={(e) => { e.stopPropagation(); onRenew(); }}
                          className="shrink-0 h-8 px-3.5 rounded-lg border border-navy text-navy text-[12px] font-semibold hover:bg-navy/[0.06] disabled:opacity-60">
                          {renewing ? "Starting…" : "Renew"}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ))}
            </Card>
          )}

          {all && leads && !!d?.lead_owners.length && (
            <Card title="Lead owners" icon={I.users}>
              <table className="w-full text-[13.5px]">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-left text-[12px] text-text-muted border-b border-line">
                    <th className="px-3 py-2 font-medium">Owner</th>
                    <th className="px-3 py-2 font-medium text-right">Leads</th>
                    {!v3 && <th className="px-3 py-2 font-medium text-right">Won</th>}
                    <th className="px-3 py-2 font-medium text-right">Follow-ups due</th>
                  </tr>
                </thead>
                <tbody>
                  {d.lead_owners.map((o) => (
                    <tr key={o.member_id ?? "company"} onClick={() => go(`/dashboard/leads?owner=${o.member_id ?? "company"}`)}
                      className="border-b border-line last:border-0 cursor-pointer hover:bg-bg-soft">
                      <td className="px-3 py-2.5 font-semibold text-navy-ink">{o.name}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{o.leads}</td>
                      {!v3 && <td className="px-3 py-2.5 text-right tabular-nums text-cc-green font-semibold">{o.won}</td>}
                      <td className={`px-3 py-2.5 text-right tabular-nums ${o.due > 0 ? "text-red-600 font-semibold" : "text-text-mid"}`}>{o.due}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <Card title="Your relationship managers" icon={I.headset}>
            <ul className="flex flex-col gap-1.5">
              {rms.map((rm) => (
                <li key={rm.phone}>
                  <a href={`tel:+${rm.phone}`} className={ROW}>
                    <span aria-hidden className="w-10 h-10 rounded-full grid place-items-center shrink-0 text-white font-bold text-[14px]" style={{ background: NAVY_ACCENT }}>{rm.name.slice(0, 1)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-navy-ink truncate">{rm.name}</span>
                      <span className="block text-[12px] text-text-muted">+{rm.phone.slice(0, 2)} {rm.phone.slice(2, 7)} {rm.phone.slice(7)}</span>
                    </span>
                    <span className="w-9 h-9 rounded-full grid place-items-center shrink-0 bg-navy-tint text-navy"><Svg size={16}>{I.phone}</Svg></span>
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

// Premium dependency-free donut: separated rounded segments, hover to focus a
// slice (others dim + the centre swaps to that slice's count/label).
export function Donut({ segments, size = 176, stroke = 22, unit = "Files" }: {
  segments: { label: string; value: number; color: string }[]; size?: number; stroke?: number; unit?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = (size - stroke) / 2;
  const C = 2 * Math.PI * r;
  const nonZero = segments.filter((s) => s.value > 0).length;
  const gap = nonZero > 1 ? stroke + 6 : 0; // clean separation that survives round caps
  let acc = 0;
  const centre = hover != null && segments[hover] ? { big: String(segments[hover].value), small: segments[hover].label } : { big: String(total), small: unit };
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef1f0" strokeWidth={stroke} />
          {total > 0 && segments.map((s, i) => {
            if (s.value <= 0) return null;
            const frac = s.value / total;
            const len = Math.max(0.01, frac * C - gap);
            const el = (
              <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color}
                strokeWidth={hover === i ? stroke + 4 : stroke} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} strokeLinecap="round"
                style={{ transition: "stroke-width .15s ease, opacity .15s ease", opacity: hover == null || hover === i ? 1 : 0.35, cursor: "pointer" }}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
            );
            acc += frac * C;
            return el;
          })}
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <div className="text-[28px] font-bold text-cc-ink leading-none tabular-nums">{centre.big}</div>
        <div className="text-[11px] text-text-muted mt-1 max-w-[90px] text-center truncate">{centre.small}</div>
      </div>
    </div>
  );
}
