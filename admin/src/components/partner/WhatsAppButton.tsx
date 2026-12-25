"use client";

// The partner portal's one-tap WhatsApp button (Partner Portal v2). A paid
// feature: without the subscription (lib/subscription) it stays visible with a
// lock and says whom to contact; on the plan the lock opens the pop-up that does.

import { getBusiness } from "@/lib/auth";
import { lockedMsg, planOn } from "@/lib/subscription";
import { showPlanLock } from "@/components/partner/PlanLock";

export default function WhatsAppButton({ on, busy, onClick, label = "WhatsApp", className = "", boxed = false }: {
  on: boolean; busy?: boolean; onClick: () => void; label?: string; className?: string;
  boxed?: boolean; // a button of the record window footer (components/partner/RecordWindow), not a link
}) {
  const plan = !on && planOn(getBusiness());
  const look = boxed
    ? ["h-11 px-4 rounded-btn border text-[14.5px]", on ? "border-whatsapp/40 bg-white text-whatsapp hover:bg-whatsapp/5" : "border-line bg-white text-text-muted cursor-not-allowed"]
    : ["text-[13px]", on ? "text-whatsapp hover:underline" : "text-text-muted cursor-not-allowed"];
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); if (on) onClick(); else if (plan) showPlanLock("WhatsApp"); }}
      disabled={busy || (!on && !plan)} aria-disabled={plan || undefined}
      title={on ? undefined : lockedMsg()}
      className={["inline-flex items-center gap-1.5 font-semibold whitespace-nowrap", ...look, "disabled:opacity-60", className].join(" ")}>
      {on
        ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21l1.7-5A8.5 8.5 0 1 1 8 19.3z" /></svg>
        : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>}
      {busy ? "Preparing…" : label}
    </button>
  );
}
