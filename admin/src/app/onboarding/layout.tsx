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
// A step-by-step onboarding, not the portal: the navy bar with the logo on top,
// the steps in a line under it, and the form centred below.
export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGuard allow={["draft", "self_edit"]}>
      <Frame>{children}</Frame>
    </AuthGuard>
  );
}

const WIDTH = "max-w-[1100px] mx-auto w-full px-4 sm:px-6";

function Frame({ children }: { children: ReactNode }) {
  const current = stepOfPath(usePathname());
  // Read on every render (each step saves it before moving on). After the
  // profile is submitted the session ends, so the steps hide.
  const me = getBusiness();
  return (
    <div className="min-h-screen bg-bg-soft flex flex-col">
      <ImpersonationBanner />
      <header className="bg-navy-ink text-white">
        <div className={`${WIDTH} h-16 flex items-center justify-between gap-3`}>
          <a href="/" aria-label="Capital Craft" className="inline-flex items-center bg-white rounded-xl px-3 h-10 shadow-sm">
            <img src="/brand/capital-craft.png" alt="Capital Craft" className="h-6 sm:h-7 w-auto object-contain" />
          </a>
          <span className="text-[11.5px] sm:text-[12.5px] font-semibold uppercase tracking-[0.16em] text-white/65">EPC Onboarding</span>
        </div>
      </header>
      {me && current > 0 && (
        <div className="bg-white border-b border-line shadow-sm">
          <div className={`${WIDTH} py-4 sm:py-5`}>
            <WizardProgress current={current} reached={me.current_step || 1} />
          </div>
        </div>
      )}
      <main className={`${WIDTH} flex-1 flex flex-col pt-6 sm:pt-8`}>{children}</main>
    </div>
  );
}
