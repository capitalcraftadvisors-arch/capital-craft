"use client";

// Partner dashboard · My Account → Subscription & Billing of the plan's grouped
// sidebar: the one package EPCs see for now — Ultra, free. No reads beyond the
// EPC's own plan request. (Help & Support is HelpSupport.tsx.)

import { useState } from "react";
import type { Business } from "@/lib/auth";
import { ANNUAL_PRICE, PLAN_NAME, PLAN_PRICE, PLAN_USERS, planOf, planOn, type PlanKey } from "@/lib/subscription";
import { fmtDate } from "@/lib/dates";
import { inrPlain } from "@/lib/money";
import { showPlanUpgrade, usePlanRequest } from "@/components/partner/PlanLock";

// ── Subscription & Billing ────────────────────────────────────────────────────
// One package (the user, 09/12/2026): Ultra, the whole portal. Two ways to pay
// (17/12/2026): ₹2,499 a month billed monthly, or ₹1,999 a month billed annually.
// The EPC's plan still comes from epc_subscriptions.plan (0150): one not on Ultra
// sees Upgrade (or Requested once asked) in place of Current plan. A "30-day free
// trial" badge on the plan (the user, 18/12/2026).
type Billing = "monthly" | "annual";
const PLAN: PlanKey = "ultra";
const users = PLAN_USERS[PLAN];
const FEATURES = [
  users === Infinity ? "Unlimited Team Members" : users === 1 ? "1 User" : `Up to ${users} Users`,
  "Business Profile & Dashboard",
  "Lead Management",
  "Quotation Builder",
  "Project Management",
  "Solar EMI Calculator",
  "Loan & Insurance Services",
  "Custom Quotation Templates",
  "Invoice Management",
  "WhatsApp Integration",
  "Generate Quotations from Electricity Bills",
  "Connected Business Workflow",
  "Business Analytics",
  "Priority Partner Support",
];

const Tick = () => (
  <svg aria-hidden width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
const Clock = () => (
  <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);

/**
 * The package, full width on navy with Ultra's gold: name, the price for the
 * billing picked above it and the EPC's state on the left; every feature, ticked, on the right.
 */
export function PlanSection({ me }: { me: Business | null }) {
  const current = planOf(me) === PLAN;
  const req = usePlanRequest(planOn(me) && !current); // Ultra asked for (0151)
  const asked = !current && req?.plan === PLAN;
  const [billing, setBilling] = useState<Billing>("monthly");
  const annual = billing === "annual";
  const price = annual ? ANNUAL_PRICE : PLAN_PRICE[PLAN];
  const saving = (PLAN_PRICE[PLAN] - ANNUAL_PRICE) * 12;
  const slot = "w-full h-12 inline-flex items-center justify-center gap-2 rounded-xl text-[14.5px] font-semibold";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-[17px] font-bold text-cc-ink">Plan</h2>
        <div role="radiogroup" aria-label="Billing" className="inline-flex items-center gap-1 rounded-full border border-line bg-white p-1 shadow-sm">
          {(["monthly", "annual"] as const).map((b) => {
            const on = billing === b;
            return (
              <button key={b} type="button" role="radio" aria-checked={on} onClick={() => setBilling(b)}
                className={`h-9 px-4 rounded-full text-[13.5px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy ${on ? "bg-navy text-white shadow-sm" : "text-navy-ink hover:bg-navy-soft"}`}>
                {b === "monthly" ? "Monthly" : <>Annually <span className={on ? "text-gold" : "text-cc-green"}>Save ₹{inrPlain(saving)}</span></>}
              </button>
            );
          })}
        </div>
      </div>
      <section aria-labelledby="plan-name" aria-current={current ? "true" : undefined}
        className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy to-navy-ink text-white ring-1 ring-gold/50 shadow-[0_24px_50px_-16px_rgba(20,35,92,0.6)] lg:grid lg:grid-cols-[minmax(300px,380px)_1fr]">
        {/* Soft light in the corners + Ultra's gold strip. */}
        <span aria-hidden className="pointer-events-none absolute -top-28 -right-24 w-96 h-96 rounded-full bg-white/10 blur-3xl" />
        <span aria-hidden className="pointer-events-none absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-navy/60 blur-3xl" />
        <span aria-hidden className="absolute inset-x-8 top-0 h-[3px] rounded-b-full bg-gradient-to-r from-gold via-amber-400 to-gold" />

        <div className="relative flex flex-col p-7 xl:p-9 border-b lg:border-b-0 lg:border-r border-white/15">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="w-11 h-11 rounded-2xl grid place-items-center shrink-0 bg-gold/15 text-gold ring-1 ring-gold/40">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"><path d="M3.5 8.5 8 12l4-6.5 4 6.5 4.5-3.5-1.8 10H5.3z" /></svg>
            </span>
            <h3 id="plan-name" className="font-display text-[21px] font-bold tracking-tight">{PLAN_NAME[PLAN]}</h3>
            <span className="ml-auto rounded-full bg-gold/15 px-3 py-1 text-[12.5px] font-semibold text-gold ring-1 ring-gold/40 whitespace-nowrap">30-day free trial</span>
          </div>

          <div className="mt-7">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[52px] font-bold leading-none tracking-tight">
                <span className="align-top text-[24px] font-semibold mr-0.5">₹</span>{inrPlain(price)}
              </span>
              <span className="text-[15px] text-white/70">/ month</span>
            </div>
            <p className="mt-3 text-[13.5px] text-white/60">{annual ? "Billed annually" : "Billed monthly"}</p>
          </div>

          <div className="mt-8 lg:mt-auto lg:pt-10">
            {current ? (
              <span className={`${slot} bg-white/10 ring-1 ring-white/25 backdrop-blur-sm`}>
                <span className="w-5 h-5 rounded-full grid place-items-center bg-gradient-to-br from-emerald-400 to-cc-green"><Tick /></span>
                Current plan
              </span>
            ) : asked ? (
              <button type="button" onClick={() => showPlanUpgrade(PLAN)} title={`${PLAN_NAME[PLAN]} requested · ${fmtDate(req!.created_at)}`}
                className={`${slot} transition-colors duration-150 bg-white/10 ring-1 ring-white/25 hover:bg-white/15`}>
                <Clock />Requested
              </button>
            ) : (
              <button type="button" onClick={() => showPlanUpgrade(PLAN)}
                className={`${slot} bg-gradient-to-r from-gold to-amber-400 text-navy-ink shadow-sm transition-[box-shadow,filter] duration-150 hover:brightness-105 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-navy-ink`}>
                Upgrade to {PLAN_NAME[PLAN]}
              </button>
            )}
          </div>
        </div>

        <ul className="relative grid sm:grid-cols-2 content-center gap-x-10 gap-y-4 p-7 xl:p-9">
          {FEATURES.map((label) => (
            <li key={label} className="flex items-start gap-2.5 text-[14.5px] leading-snug text-white/90">
              <span className="mt-px w-5 h-5 shrink-0 rounded-full grid place-items-center bg-gradient-to-br from-emerald-400 to-cc-green text-white shadow-[0_2px_6px_-1px_rgba(23,138,92,0.45)] ring-2 ring-white/15"><Tick /></span>
              {label}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
