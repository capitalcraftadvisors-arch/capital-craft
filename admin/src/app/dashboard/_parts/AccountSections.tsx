"use client";

// Partner dashboard · My Account tabs of the plan's grouped sidebar: Subscription
// & Billing (the three plans, the EPC's own marked) and Help & Support (the
// Capital Craft admin). No reads.

import type { ReactNode } from "react";
import type { Business } from "@/lib/auth";
import { PLAN_KEYS, PLAN_NAME, PLAN_PRICE, PLAN_USERS, planFor, planOf, planOn, planRank as rank, type PlanFeature, type PlanKey } from "@/lib/subscription";
import { fmtDate } from "@/lib/dates";
import type { PlanRequest } from "@/lib/plan-requests";
import { inrPlain } from "@/lib/money";
import { waTel, waUrl } from "@/lib/wa-link";
import { showPlanUpgrade, usePlanRequest } from "@/components/partner/PlanLock";
import { CC_ADMIN } from "./rows";

const CARD = "bg-white rounded-2xl border border-line p-5";

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="font-display text-[17px] font-bold text-cc-ink mb-3">{children}</h2>;
}

// ── Subscription & Billing ────────────────────────────────────────────────────
// The plans (lib/subscription). Every card lists every feature in the same order —
// a tick where the plan has it, a cross where it doesn't — so the rows line up
// across the cards; a thin divider marks where Max's and Ultra's features start.
const usersLine = (p: PlanKey) => {
  const n = PLAN_USERS[p];
  return n === Infinity ? "Unlimited users" : `${n} user${n === 1 ? "" : "s"}`;
};
/** A feature line; `f` = the plan feature (the first plan with it comes from lib/subscription), none = every plan. */
type Row = { label: string; f?: PlanFeature; soon?: boolean };
const ROWS: Row[] = [
  { label: "Business profile and dashboard" },
  { label: "Leads" },
  { label: "Quotation" },
  { label: "Project tracking" },
  { label: "EMI calculator" },
  { label: "Loan and insurance applications" },
  { label: "Your own quotation template", f: "custom_template" },
  { label: "Invoices", f: "invoices" },
  { label: "WhatsApp", f: "whatsapp" },
  { label: "Quotation from a bill photo", f: "bill_photo" },
  { label: "Connected flow: lead → quotation → invoice → project", f: "flow" },
  { label: "Business Insights and Reports", f: "insights" },
  { label: "Dedicated support", f: "support" },
];
const rowPlan = (r: Row): PlanKey => (r.f ? planFor(r.f) : "pro");
const FEATURED: PlanKey = "max";

const ICON: Record<PlanKey, ReactNode> = {
  pro: <path d="M12 3.5l1.9 5 5 1.9-5 1.9-1.9 5-1.9-5-5-1.9 5-1.9z" />,
  max: <path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z" />,
  ultra: <path d="M3.5 8.5 8 12l4-6.5 4 6.5 4.5-3.5-1.8 10H5.3z" />,
};
// Each plan's look: the icon tile, the top strip (none on the featured card).
const TILE: Record<PlanKey, string> = {
  pro: "bg-navy-tint text-navy",
  max: "bg-white/15 text-white ring-1 ring-white/20",
  ultra: "bg-gold-50 text-amber-600 ring-1 ring-gold/40",
};
const STRIP: Partial<Record<PlanKey, string>> = {
  pro: "from-navy/40 to-navy/10",
  ultra: "from-gold via-amber-400 to-gold",
};

export function PlanSection({ me }: { me: Business | null }) {
  const cur = planOf(me);
  const req = usePlanRequest(planOn(me) && cur !== "ultra"); // a plan the EPC has asked for (0151)
  return (
    <div className="max-w-5xl">
      <Heading>Plans</Heading>
      <div className="grid gap-5 lg:grid-cols-3 items-stretch pt-3">
        {PLAN_KEYS.map((p) => <PlanCard key={p} plan={p} current={p === cur} upgrade={rank(p) > rank(cur)} req={req} />)}
      </div>
    </div>
  );
}

const Tick = () => (
  <svg aria-hidden width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
const Clock = () => (
  <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);
const Cross = () => (
  <svg aria-hidden width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
);

/** A plan: icon + name, price (the old one struck), the button (Requested once asked for), then every feature ticked or crossed. */
function PlanCard({ plan, current, upgrade, req }: { plan: PlanKey; current: boolean; upgrade: boolean; req: PlanRequest | null | undefined }) {
  const asked = upgrade && req?.plan === plan;
  const dark = plan === FEATURED;
  const { now, was } = PLAN_PRICE[plan];
  const off = now ? Math.round((1 - now / was) * 100) : 0;
  const id = `plan-${plan}`;
  const strip = STRIP[plan];
  return (
    <section aria-labelledby={id} className={[
      "relative flex flex-col rounded-2xl p-6 transition-[transform,box-shadow] duration-200 ease-out",
      dark
        ? "bg-gradient-to-b from-navy to-navy-ink text-white shadow-[0_18px_40px_-12px_rgba(20,35,92,0.55)] lg:-my-3 lg:py-9"
        : `bg-white text-text border ${plan === "ultra" ? "border-gold/50" : "border-line"} shadow-sm hover:shadow-lg motion-safe:hover:-translate-y-0.5`,
      current && !dark ? "ring-2 ring-navy ring-offset-2 ring-offset-bg-soft" : "",
    ].join(" ")}>
      {strip && <span aria-hidden className={`absolute inset-x-0 top-0 h-1 rounded-t-2xl bg-gradient-to-r ${strip}`} />}
      {dark && (
        <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-gradient-to-r from-gold to-amber-400 text-navy-ink text-[11.5px] font-bold shadow-md whitespace-nowrap">
          <svg aria-hidden width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
          Most popular
        </span>
      )}

      <div className="flex items-center gap-3">
        <span aria-hidden className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${TILE[plan]}`}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">{ICON[plan]}</svg>
        </span>
        <h3 id={id} className={["font-display text-[19px] font-bold", dark ? "text-white" : "text-navy-ink"].join(" ")}>{PLAN_NAME[plan]}</h3>
      </div>

      <div className="mt-5 flex items-baseline gap-1.5">
        <span className={["font-display text-[40px] font-bold leading-none tracking-tight", dark ? "text-white" : "text-navy-ink"].join(" ")}>
          {now ? `₹${inrPlain(now)}` : "Free"}
        </span>
        {now > 0 && <span className={["text-[14px]", dark ? "text-white/70" : "text-text-muted"].join(" ")}>/ month</span>}
      </div>
      <div className="mt-2 h-6 flex items-center gap-2 text-[13px]">
        <s className={dark ? "text-white/55" : "text-text-muted"}>₹{inrPlain(was)}</s>
        {off > 0 && (
          <span className={["px-2 py-0.5 rounded-full text-[11.5px] font-bold", dark ? "bg-gold text-navy-ink" : "bg-cc-tint text-cc-green"].join(" ")}>Save {off}%</span>
        )}
      </div>

      <div className="mt-5 h-11">
        {current ? (
          <span className={["w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl text-[14px] font-semibold",
            dark ? "bg-white/10 text-white ring-1 ring-white/25" : "bg-navy-tint text-navy"].join(" ")}>
            <Tick />Current plan
          </span>
        ) : asked ? (
          <button type="button" onClick={() => showPlanUpgrade(plan)} title={`${PLAN_NAME[plan]} requested · ${fmtDate(req!.created_at)}`}
            className={["w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl text-[14px] font-semibold transition-colors duration-150",
              dark ? "bg-white/10 text-white ring-1 ring-white/25 hover:bg-white/15" : "bg-cc-wash text-cc-green ring-1 ring-cc-line hover:bg-cc-tint"].join(" ")}>
            <Clock />Requested
          </button>
        ) : upgrade && (
          <button type="button" onClick={() => showPlanUpgrade(plan)}
            className={["w-full h-11 rounded-xl text-[14px] font-semibold shadow-sm transition-[background-color,box-shadow] duration-150 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
              dark ? "bg-white text-navy hover:bg-navy-soft focus-visible:ring-white focus-visible:ring-offset-navy" : "bg-navy text-white hover:bg-navy-hover focus-visible:ring-navy"].join(" ")}>
            Upgrade to {PLAN_NAME[plan]}
          </button>
        )}
      </div>

      <ul className={["mt-6 pt-5 border-t flex flex-col gap-3", dark ? "border-white/15" : "border-line"].join(" ")}>
        <Feature dark={dark} on fresh={plan !== "pro"} label={usersLine(plan)} />
        {ROWS.map((r, i) => {
          const from = rowPlan(r);
          const tierStart = from !== "pro" && (i === 0 || rowPlan(ROWS[i - 1]) !== from);
          return (
            <Feature key={r.label} dark={dark} label={r.label} soon={r.soon}
              on={rank(plan) >= rank(from)} fresh={plan !== "pro" && from === plan}
              tier={tierStart ? PLAN_NAME[from] : undefined} />
          );
        })}
      </ul>
    </section>
  );
}

/** A feature line: a green tick (this plan has it) or a grey cross; `fresh` = new in this plan; `tier` = a divider above it naming the plan it starts. */
function Feature({ label, on, fresh, soon, tier, dark }: { label: string; on: boolean; fresh?: boolean; soon?: boolean; tier?: string; dark: boolean }) {
  return (
    <>
      {tier && (
        <li aria-hidden className="flex items-center gap-2 pt-1">
          <span className={["h-px flex-1", dark ? "bg-white/15" : "bg-line"].join(" ")} />
          <span className={["text-[10.5px] font-bold uppercase tracking-[0.12em]", dark ? "text-white/50" : "text-text-muted"].join(" ")}>{tier}</span>
          <span className={["h-px flex-1", dark ? "bg-white/15" : "bg-line"].join(" ")} />
        </li>
      )}
      <li className="flex items-start gap-2.5 text-[14px] leading-snug">
        <span className={["mt-px w-5 h-5 shrink-0 rounded-full grid place-items-center",
          on
            ? `bg-gradient-to-br from-emerald-400 to-cc-green text-white shadow-[0_2px_6px_-1px_rgba(23,138,92,0.45)] ${dark ? "ring-2 ring-white/15" : ""}`
            : dark ? "bg-white/10 text-white/40" : "bg-line-soft text-text-muted/70",
        ].join(" ")}>
          {on ? <Tick /> : <Cross />}
        </span>
        <span className={on
          ? (dark ? (fresh ? "text-white" : "text-white/80") : (fresh ? "text-navy-ink" : "text-text-mid"))
          : (dark ? "text-white/40" : "text-text-muted/70")}>
          {label}
          {soon && (
            <span className={["ml-2 align-middle px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide",
              on ? (dark ? "bg-white/15 text-white" : "bg-warn-tint text-warn-ink") : (dark ? "bg-white/5 text-white/40" : "bg-line-soft text-text-muted/70")].join(" ")}>Soon</span>
          )}
          <span className="sr-only">{on ? ", included" : ", not included"}</span>
        </span>
      </li>
    </>
  );
}

// ── Help & Support ────────────────────────────────────────────────────────────
export function SupportSection() {
  const r = CC_ADMIN;
  return (
    <div className="max-w-xl">
      <Heading>Contact</Heading>
      <div className={`${CARD} flex items-center justify-between gap-3`}>
        <span className="min-w-0">
          <span className="block font-display font-semibold text-[16px] text-cc-ink truncate">{r.name}</span>
          <span className="block text-[13px] text-text-muted">+{r.phone.slice(0, 2)} {r.phone.slice(2, 7)} {r.phone.slice(7)}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <a href={`tel:+${r.phone}`} className="inline-flex items-center h-9 px-3.5 rounded-lg border border-line text-[13px] font-semibold text-navy hover:bg-navy-soft">Call</a>
          <a href={waUrl(waTel(r.phone), "")} target="_blank" rel="noopener noreferrer" className="inline-flex items-center h-9 px-3.5 rounded-lg bg-whatsapp text-white text-[13px] font-semibold hover:brightness-110">WhatsApp</a>
        </span>
      </div>
    </div>
  );
}
