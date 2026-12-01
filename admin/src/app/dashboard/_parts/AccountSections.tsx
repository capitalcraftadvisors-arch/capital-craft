"use client";

// Partner dashboard · My Account tabs of the plan's grouped sidebar: Financial
// Eligibility Status (from the business row every page already has), Subscription
// & Billing (the plan + the cached subscription read) and Help & Support (the
// relationship managers). No new reads.

import { useEffect, useState, type ReactNode } from "react";
import { getBusiness, insuranceAccess, loanAccess, loanLocked, LOAN_LOCKED_MSG } from "@/lib/auth";
import { fetchSubscription, hasFeature, type Subscription } from "@/lib/subscription";
import { customState } from "@/lib/custom-template";
import type { QuoteTemplate } from "@/lib/quotation-template";
import { waTel, waUrl } from "@/lib/wa-link";
import { showPlanLock } from "@/components/partner/PlanLock";
import { I } from "@/components/view/ViewKit";
import { RMS } from "./rows";

const CARD = "bg-white rounded-2xl border border-line p-5";
const PILL = "inline-block px-2.5 py-1 rounded-[6px] text-[11.5px] font-semibold whitespace-nowrap";
const PILL_ON = `${PILL} bg-cc-tint text-cc-green`, PILL_OFF = `${PILL} bg-warn-tint text-warn-ink`, PILL_NO = `${PILL} bg-bg-soft text-text-muted`;

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="font-display text-[17px] font-bold text-cc-ink mb-3">{children}</h2>;
}

// ── Financial Eligibility Status ──────────────────────────────────────────────
// Only what the EPC may see: its profile is in, and whether loans / insurance are
// open — never the team's internal review status.
export function EligibilitySection() {
  const me = getBusiness();
  const rows: { title: string; pill: string; cls: string; note?: string }[] = [
    { title: "Business profile", pill: "Submitted", cls: PILL_ON },
    loanAccess(me) ? { title: "Loans", pill: "Open", cls: PILL_ON }
      : loanLocked(me) ? { title: "Loans", pill: "Locked", cls: PILL_OFF, note: LOAN_LOCKED_MSG }
      : { title: "Loans", pill: "Not in your service", cls: PILL_NO },
    insuranceAccess(me) ? { title: "Insurance", pill: "Open", cls: PILL_ON } : { title: "Insurance", pill: "Not in your service", cls: PILL_NO },
  ];
  return (
    <div className="max-w-3xl">
      <Heading>Financial eligibility</Heading>
      <ul className="grid gap-3 sm:grid-cols-3">
        {rows.map((r) => (
          <li key={r.title} className={CARD}>
            <div className="text-[13px] text-text-muted">{r.title}</div>
            <div className="mt-2"><span className={r.cls}>{r.pill}</span></div>
            {r.note && <p className="mt-2 text-[12.5px] text-text-mid">{r.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Subscription & Billing ────────────────────────────────────────────────────
// The plan (the user, 02/12/2026): what is included, what is locked. WhatsApp,
// Invoices and the custom template follow CC's switches for this EPC.
export function PlanSection({ tpl }: { tpl: QuoteTemplate | null }) {
  const [sub, setSub] = useState<Subscription | null>(null);
  useEffect(() => { fetchSubscription().then(setSub, () => setSub(null)); }, []);
  const invoices = hasFeature(sub, "invoices");
  const included: { label: string; on: boolean }[] = [
    { label: "Business profile", on: true },
    { label: "Basic dashboard", on: true },
    { label: "Quotation Builder", on: true },
    { label: "EMI Calculator", on: true },
    { label: "Basic lead management", on: true },
    { label: "Invoice generation", on: invoices },
    { label: "Basic project tracking", on: true },
    { label: "Access to financial services application", on: true },
  ];
  const more: { label: string; on: boolean }[] = [
    { label: "WhatsApp", on: hasFeature(sub, "whatsapp") },
    { label: "Custom quotation template", on: !!tpl && customState(tpl) === "ready" },
    { label: "Quotation from bill photo", on: false },
    { label: "Customer Database", on: false },
    { label: "Business Insights", on: false },
    { label: "Business Reports", on: false },
    { label: "Team Members", on: false },
  ];
  return (
    <div className="max-w-4xl">
      <div className="flex items-center gap-3 mb-3">
        <h2 className="font-display text-[17px] font-bold text-cc-ink">Your plan</h2>
        <span className={PILL_ON}>Free</span>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={CARD}>
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-text-muted mb-1">Included</h3>
          <ul className="divide-y divide-line">{included.map((x) => <PlanItem key={x.label} {...x} />)}</ul>
        </section>
        <section className={CARD}>
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-text-muted mb-1">More features</h3>
          <ul className="divide-y divide-line">{more.map((x) => <PlanItem key={x.label} {...x} />)}</ul>
        </section>
      </div>
    </div>
  );
}

/** A plan line: a tick, or a lock that opens the "contact the Capital Craft team" pop-up. */
function PlanItem({ label, on }: { label: string; on: boolean }) {
  return (
    <li>
      {on ? (
        <span className="flex items-center gap-2.5 py-2 text-[14px] text-text">
          <span aria-hidden className="w-5 h-5 rounded-full bg-cc-green text-white grid place-items-center text-[11px] font-bold">✓</span>{label}
        </span>
      ) : (
        <button type="button" onClick={() => showPlanLock(label)} className="w-full flex items-center gap-2.5 py-2 text-[14px] text-text-mid hover:text-navy text-left">
          <span aria-hidden className="w-5 h-5 rounded-full bg-bg-soft text-text-muted grid place-items-center">{I.lock}</span>{label}
        </button>
      )}
    </li>
  );
}

// ── Help & Support ────────────────────────────────────────────────────────────
export function SupportSection() {
  return (
    <div className="max-w-3xl">
      <Heading>Your relationship managers</Heading>
      <ul className="grid gap-3 sm:grid-cols-2">
        {RMS.map((r) => (
          <li key={r.phone} className={`${CARD} flex items-center justify-between gap-3`}>
            <span className="min-w-0">
              <span className="block font-display font-semibold text-[16px] text-cc-ink truncate">{r.name}</span>
              <span className="block text-[13px] text-text-muted">+{r.phone.slice(0, 2)} {r.phone.slice(2, 7)} {r.phone.slice(7)}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <a href={`tel:+${r.phone}`} className="inline-flex items-center h-9 px-3.5 rounded-lg border border-line text-[13px] font-semibold text-navy hover:bg-navy-soft">Call</a>
              <a href={waUrl(waTel(r.phone), "")} target="_blank" rel="noopener noreferrer" className="inline-flex items-center h-9 px-3.5 rounded-lg bg-whatsapp text-white text-[13px] font-semibold hover:brightness-110">WhatsApp</a>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
