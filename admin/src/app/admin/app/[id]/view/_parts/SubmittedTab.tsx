"use client";

// Loan View · the Submitted stage: the application's detail cards (the 7 sections
// of components/view/loan-profile, then checks and the Credit Fair details) on the
// left, every document on the right.

import type { LoanCheck } from "@/lib/loan-verification";
import {
  I, ChecksPanel, DocGrid, FieldCol, FillCount, fillOf, Section, StepBlock,
  type ViewDocSlot,
} from "@/components/view/ViewKit";
import { loanProfileCards } from "@/components/view/loan-profile";
import { LOAN_STATUS_LABEL } from "./labels";
import type { Loan, LoanDocGroup } from "./loan-docs";
import CreditFairCheck from "./CreditFairCheck";

// Another application with the same mobile / PAN / K number (Checks → Duplicate).
export type DupRow = {
  id: string; loan_display_id: string | null; aadhaar_name: string | null; borrower_name: string | null;
  status: string | null; aborted_at: string | null; created_at: string | null;
  borrower_mobile: string | null; borrower_pan: string | null; ca_number: string | null;
};

export default function SubmittedTab({
  loan, hasCoapp, kw, stacked, checks, dups, docGroups, toViewSlots, docsHave, docsTotal, trancheBusy, downloadTranche, canEdit, onLoanPatch,
}: {
  loan: Loan; hasCoapp: boolean; kw: string | null; stacked: boolean;
  checks: LoanCheck[]; dups: DupRow[] | null;
  docGroups: LoanDocGroup[]; toViewSlots: (g: LoanDocGroup) => ViewDocSlot[];
  docsHave: number; docsTotal: number; trancheBusy: null | "1" | "2"; downloadTranche: (t: "1" | "2") => Promise<void>;
  // The Credit Fair card fills details in place: allowed, and how the loan takes a save.
  canEdit: boolean; onLoanPatch: (patch: Record<string, unknown>) => void;
}) {
  // Checks → Duplicate: the other applications with the same mobile / PAN / K number.
  const dupList = dups && dups.length > 0 ? (
    <ul className="space-y-1">
      {dups.map((d) => {
        const why = [
          d.borrower_mobile && d.borrower_mobile === loan.borrower_mobile ? "Mobile" : null,
          d.borrower_pan && d.borrower_pan === loan.borrower_pan ? "PAN" : null,
          d.ca_number && d.ca_number === loan.ca_number ? "K No." : null,
        ].filter(Boolean).join(" · ");
        return (
          <li key={d.id} className="text-[12px]">
            <a href={`/admin/app/${d.id}/view`} target="_blank" rel="noopener" className="font-semibold text-cc-blue hover:underline">
              {d.loan_display_id ?? "—"}
            </a>
            <span className="text-cc-faint"> · {d.aadhaar_name || d.borrower_name || "—"} · {why} · {d.aborted_at ? "Aborted" : (LOAN_STATUS_LABEL[d.status ?? ""] ?? d.status)}</span>
          </li>
        );
      })}
    </ul>
  ) : null;

  // ── Submitted — the 7 detail sections (optional rows don't count) ──
  const cards = loanProfileCards(loan, { hasCoapp, kw });
  const checksCounted = checks.filter((c) => c.status !== "na");
  const checksOk = checksCounted.filter((c) => c.status === "pass").length;

  return (
    <div className="grid gap-x-6 gap-y-4 pt-6 xl:grid-cols-2 items-start">
      <div className="flex flex-col gap-4 min-w-0">
        {/* One card per section. The co-applicant's two columns sit side by
            side where the card is wide (below xl), one under the other in the
            narrow xl column. */}
        {cards.map((c) => (
          <Section key={c.key} card dropdown inline={stacked} icon={c.icon} title={c.title} summary={fillOf(...c.cols.map((col) => col.rows))}>
            <div className={c.cols.length > 1 ? "grid gap-x-12 gap-y-6 md:grid-cols-2 xl:grid-cols-1" : undefined}>
              {c.cols.map((col) => <FieldCol key={col.title} title={col.title} rows={col.rows} />)}
            </div>
          </Section>
        ))}

        <Section card dropdown inline={stacked} icon={I.circleCheck} title="Checks" summary={<FillCount have={checksOk} total={checksCounted.length} />}>
          <ChecksPanel items={checks} extra={dupList ? { dup: dupList } : undefined} />
        </Section>

        <CreditFairCheck loan={loan} canEdit={canEdit} onPatched={onLoanPatch} />
      </div>

      <div className="flex flex-col gap-4 min-w-0">
        <Section card white icon={I.files} title="Documents" summary={<FillCount have={docsHave} total={docsTotal} />}>
          <div className="space-y-3">
            {docGroups.map((g) => {
              // A tranche's Download button sits at the bottom of ITS group
              // and shows only once every slot in that tranche is uploaded.
              const complete = g.slots.length > 0 && g.slots.every((s) => !!s.docId || !!s.path);
              const tranche: "1" | "2" | null =
                g.title === "1st Tranche Docs" ? "1" : g.title === "2nd Tranche Docs" ? "2" : null;
              return (
                <StepBlock key={g.title} title={g.title}>
                  <DocGrid slots={toViewSlots(g)} eyeIcon={I.eye} />
                  {tranche && complete && (
                    <button
                      type="button"
                      disabled={trancheBusy !== null}
                      onClick={() => void downloadTranche(tranche)}
                      className="mt-3 text-[12px] font-semibold px-2.5 py-1.5 rounded-input inline-flex items-center gap-1.5 border border-cc-green/30 bg-white text-cc-green hover:bg-cc-wash disabled:opacity-50"
                    >
                      {I.download} {trancheBusy === tranche ? "Preparing…" : `Download Tranche ${tranche}`}
                    </button>
                  )}
                </StepBlock>
              );
            })}
          </div>
        </Section>
      </div>
    </div>
  );
}
