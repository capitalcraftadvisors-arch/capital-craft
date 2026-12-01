"use client";

import { ReactNode } from "react";
import { usePathname } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import ImpersonationBanner from "@/components/ImpersonationBanner";
import WizardProgress, { stepOfPath } from "@/components/WizardProgress";
import { getBusiness } from "@/lib/auth";

// Allow:
//   draft       — initial onboarding (status='draft').
//   self_edit   — EPC's one-time post-submit edit pass: epc_self_edited=false
//                 (status can be under_review / on_hold / approved / rejected;
//                 the pass is available to any submitted EPC who hasn't used
//                 it. The DB trigger from 0010 locks further writes after use).
// When admin is impersonating (Add New EPC flow), getBusiness() returns the
// impersonated EPC's context — which is status='draft' — so AuthGuard admits
// them through the "draft" clause naturally. ImpersonationBanner renders a
// visible marker so the admin always knows whose account they're editing.
//
// The whole window is used: a navy panel with the logo and the steps on the
// left (a computer), the form filling the rest; on a phone the logo and the
// steps sit on top.
export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGuard allow={["draft", "self_edit"]}>
      <Frame>{children}</Frame>
    </AuthGuard>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const current = stepOfPath(usePathname());
  // Read on every render (each step saves it before moving on).
  const reached = getBusiness()?.current_step || 1;
  return (
    <div className="min-h-screen bg-bg-soft lg:flex">
      <aside className="hidden lg:flex flex-col w-[256px] shrink-0 sticky top-0 h-screen bg-navy-ink text-white px-5 py-7">
        <a href="/" aria-label="Capital Craft" className="self-start inline-flex items-center bg-white rounded-xl px-3 h-11 shadow-sm">
          <img src="/brand/capital-craft.png" alt="Capital Craft" className="h-7 w-auto object-contain" />
        </a>
        <p className="mt-9 mb-3 px-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">EPC Onboarding</p>
        <WizardProgress variant="rail" current={current} reached={reached} />
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <ImpersonationBanner />
        <header className="lg:hidden bg-navy-ink text-white px-4 h-14 flex items-center justify-between gap-3">
          <a href="/" aria-label="Capital Craft" className="inline-flex items-center bg-white rounded-lg px-2 h-9">
            <img src="/brand/capital-craft.png" alt="Capital Craft" className="h-5 w-auto object-contain" />
          </a>
          <span className="text-[12px] text-white/70">EPC Onboarding</span>
        </header>
        <div className="lg:hidden px-4 pt-4">
          <WizardProgress current={current} reached={reached} />
        </div>
        <main className="flex-1 flex flex-col w-full px-4 sm:px-6 lg:px-10 pt-5 lg:pt-8">{children}</main>
      </div>
    </div>
  );
}
