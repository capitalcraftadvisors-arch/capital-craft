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
  return n === Infinity ? "Unlimited Team Members" : n === 1 ? "1 User" : `Up to ${n} Users`;
};
/** A feature line; `f` = the plan feature (the first plan with it comes from lib/subscription), none = every plan. */
type Row = { label: string; f?: PlanFeature; soon?: boolean };
const ROWS: Row[] = [
  { label: "Business Profile & Dashboard" },
  { label: "Lead Management" },
  { label: "Quotation Builder" },
  { label: "Project Management" },
  { label: "Solar EMI Calculator" },
  { label: "Loan & Insurance Services" },
  { label: "Custom Quotation Templates", f: "custom_template" },
  { label: "Invoice Management", f: "invoices" },
  { label: "WhatsApp Integration", f: "whatsapp" },
  { label: "Generate Quotations from Electricity Bills", f: "bill_photo" },
  { label: "Connected Business Workflow", f: "flow" },
  { label: "Business Analytics & Reports", f: "insights" },
  { label: "Priority Partner Support", f: "support" },
];
const rowPlan = (r: Row): PlanKey => (r.f ? planFor(r.f) : "pro");
// The EPC's own plan is the navy card (lifted); Ultra wears the "Most popular" badge.
const POPULAR: PlanKey = "ultra";

const ICON: Record<PlanKey, ReactNode> = {
  pro: <path d="M12 3.5l1.9 5 5 1.9-5 1.9-1.9 5-1.9-5-5-1.9 5-1.9z" />,
  max: <path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z" />,
  ultra: <path d="M3.5 8.5 8 12l4-6.5 4 6.5 4.5-3.5-1.8 10H5.3z" />,
};
// Each plan's icon tile — on the white card, and on the navy one (the EPC's own plan).
const TILE: Record<PlanKey, [light: string, dark: string]> = {
  pro: ["bg-navy-tint text-navy", "bg-white/15 text-white ring-1 ring-white/20"],
  max: ["bg-gradient-to-br from-navy to-navy-ink text-white shadow-sm", "bg-white/15 text-white ring-1 ring-white/20"],
  ultra: ["bg-gold-50 text-amber-600 ring-1 ring-gold/40", "bg-gold/15 text-gold ring-1 ring-gold/40"],
};
// The strip along the top of a white card (Ultra keeps its gold one on navy too).
const STRIP: Record<PlanKey, string> = {
  pro: "from-navy/40 to-navy/10",
  max: "from-navy via-navy/70 to-navy",
  ultra: "from-gold via-amber-400 to-gold",
};

export function PlanSection({ me }: { me: Business | null }) {
  const cur = planOf(me);
  const req = usePlanRequest(planOn(me) && cur !== "ultra"); // a plan the EPC has asked for (0151)
  return (
    <div>
      <Heading>Plans</Heading>
      <div className="grid gap-6 xl:gap-8 lg:grid-cols-3 items-stretch pt-6 pb-3">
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

/**
 * A plan: icon + name, price (the old one struck), its state — Current plan /
 * Upgrade / Requested once asked for / Included (a plan below the EPC's) — then
 * every feature ticked or crossed. The EPC's own plan is the navy card.
 */
function PlanCard({ plan, current, upgrade, req }: { plan: PlanKey; current: boolean; upgrade: boolean; req: PlanRequest | null | undefined }) {
  const asked = upgrade && req?.plan === plan;
  const dark = current;
  const popular = plan === POPULAR;
  const { now, was } = PLAN_PRICE[plan];
  const off = now ? Math.round((1 - now / was) * 100) : 0;
  const id = `plan-${plan}`;
  const strip = !dark || plan === "ultra" ? STRIP[plan] : null;
  const slot = "w-full h-12 inline-flex items-center justify-center gap-2 rounded-xl text-[14.5px] font-semibold";
  return (
    <section aria-labelledby={id} aria-current={current ? "true" : undefined} className={[
      "relative flex flex-col rounded-3xl p-7 xl:p-8 transition-[transform,box-shadow] duration-200 ease-out",
      dark
        ? `bg-gradient-to-b from-navy to-navy-ink text-white shadow-[0_24px_50px_-16px_rgba(20,35,92,0.6)] lg:-my-4 lg:py-10 xl:py-11 ${plan === "ultra" ? "ring-1 ring-gold/50" : ""}`
        : `bg-white text-text border ${popular ? "border-gold/50" : "border-line"} shadow-[0_1px_2px_rgba(10,31,46,0.04),0_8px_24px_-12px_rgba(10,31,46,0.10)] hover:shadow-[0_18px_40px_-16px_rgba(10,31,46,0.22)] motion-safe:hover:-translate-y-1`,
    ].join(" ")}>
      {/* A soft light in the navy card's corner. */}
      {dark && (
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-3xl overflow-hidden">
          <span className="absolute -top-24 -right-20 w-72 h-72 rounded-full bg-white/10 blur-3xl" />
          <span className="absolute -bottom-28 -left-16 w-64 h-64 rounded-full bg-navy/60 blur-3xl" />
        </span>
      )}
      {strip && <span aria-hidden className={`absolute inset-x-6 top-0 h-[3px] rounded-b-full bg-gradient-to-r ${strip}`} />}
      {popular && (
        <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-gold to-amber-400 text-navy-ink text-[11.5px] font-bold shadow-[0_6px_16px_-6px_rgba(245,184,0,0.7)] ring-2 ring-bg-soft whitespace-nowrap">
          <svg aria-hidden width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
          Most popular
        </span>
      )}

      <div className="relative flex items-center gap-3.5">
        <span aria-hidden className={`w-11 h-11 rounded-2xl grid place-items-center shrink-0 ${TILE[plan][dark ? 1 : 0]}`}>
          <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">{ICON[plan]}</svg>
        </span>
        <h3 id={id} className={["font-display text-[21px] font-bold tracking-tight", dark ? "text-white" : "text-navy-ink"].join(" ")}>{PLAN_NAME[plan]}</h3>
      </div>

      <div className="relative mt-6 flex items-baseline gap-1.5">
        <span className={["font-display text-[46px] font-bold leading-none tracking-tight", dark ? "text-white" : "text-navy-ink"].join(" ")}>
          {now ? `₹${inrPlain(now)}` : "Free"}
        </span>
        {now > 0 && <span className={["text-[14.5px]", dark ? "text-white/70" : "text-text-muted"].join(" ")}>/ month</span>}
      </div>
      <div className="relative mt-2.5 h-6 flex items-center gap-2 text-[13px]">
        <s className={dark ? "text-white/55" : "text-text-muted"}>₹{inrPlain(was)}</s>
        {off > 0 && (
          <span className={["px-2 py-0.5 rounded-full text-[11.5px] font-bold", dark ? "bg-gold text-navy-ink" : "bg-cc-tint text-cc-green"].join(" ")}>Save {off}%</span>
        )}
      </div>

      <div className="relative mt-6 h-12">
        {current ? (
          <span className={`${slot} bg-white/10 text-white ring-1 ring-white/25 backdrop-blur-sm`}>
            <span className="w-5 h-5 rounded-full grid place-items-center bg-gradient-to-br from-emerald-400 to-cc-green text-white"><Tick /></span>
            Current plan
          </span>
        ) : asked ? (
          <button type="button" onClick={() => showPlanUpgrade(plan)} title={`${PLAN_NAME[plan]} requested · ${fmtDate(req!.created_at)}`}
            className={`${slot} transition-colors duration-150 bg-cc-wash text-cc-green ring-1 ring-cc-line hover:bg-cc-tint`}>
            <Clock />Requested
          </button>
        ) : upgrade ? (
          <button type="button" onClick={() => showPlanUpgrade(plan)}
            className={[slot, "shadow-sm transition-[background-color,box-shadow,filter] duration-150 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
              popular
                ? "bg-gradient-to-r from-gold to-amber-400 text-navy-ink hover:brightness-105 focus-visible:ring-gold"
                : "bg-navy text-white hover:bg-navy-hover focus-visible:ring-navy"].join(" ")}>
            Upgrade to {PLAN_NAME[plan]}
          </button>
        ) : (
          <span className={`${slot} bg-bg-soft text-text-muted ring-1 ring-line`}>
            <Tick />Included
          </span>
        )}
      </div>

      <ul className={["relative mt-7 pt-6 border-t flex flex-col gap-3.5", dark ? "border-white/15" : "border-line"].join(" ")}>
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
