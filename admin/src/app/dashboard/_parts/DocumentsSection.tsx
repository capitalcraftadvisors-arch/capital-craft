"use client";

// Partner dashboard · Document pending (the profiles Capital Craft flagged, loan / insurance tabs).

import { useState } from "react";
import { FilterTabs, ListCard, ListTitle, ListToolbar } from "@/components/partner/ListKit";
import { borrower, type AppRow, type InsRow } from "./rows";

// ── Documents (first pass) ──────────────────────────────────────────────────────
// Document pending — the profiles Capital Craft has flagged (attention open) so
// the EPC can read the message, update the required documents/details and
// re-submit. Two tabs: Loan / Insurance, each with its own count.
export default function DocumentsSection({ loans, insRows, onOpenMessage }: {
  loans: AppRow[]; insRows: InsRow[];
  onOpenMessage: (kind: "loan" | "insurance", id: string) => void;
}) {
  const unseen = (r: { msg_epc_seen_at: string | null; attention_raised_at: string | null }) =>
    !r.msg_epc_seen_at || (!!r.attention_raised_at && r.msg_epc_seen_at < r.attention_raised_at);
  const loanPending = loans.filter((r) => r.attention_status === "open");
  const insPending = insRows.filter((r) => r.attention_status === "open");
  const [tab, setTab] = useState<"loan" | "insurance">(loanPending.length === 0 && insPending.length > 0 ? "insurance" : "loan");

  const items = tab === "loan"
    ? loanPending.map((r) => ({ id: r.id, kind: "loan" as const, name: borrower(r), ref: r.loan_display_id, isNew: unseen(r) }))
    : insPending.map((r) => ({ id: r.id, kind: "insurance" as const, name: r.aadhaar_name || "—", ref: r.insurance_display_id, isNew: unseen(r) }));

  return (
    <div>
      <ListToolbar left={<ListTitle>Document pending</ListTitle>} />
      <ListCard tabs={
        <FilterTabs label="Type" active={tab} onPick={setTab} tabs={[
          { key: "loan", label: "Loan", count: loanPending.length, alert: true },
          { key: "insurance", label: "Insurance", count: insPending.length, alert: true },
        ]} />
      }>
        {items.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="w-12 h-12 rounded-full bg-cc-tint grid place-items-center mx-auto mb-3">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#178a5c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
            </div>
            <div className="text-[14px] font-semibold text-cc-ink">You&apos;re all caught up</div>
            <div className="text-[12.5px] text-text-muted mt-1">No {tab === "loan" ? "loan" : "insurance"} profiles need your attention right now.</div>
          </div>
        ) : (
          <ul>
            {items.map((it) => (
              <li key={it.id} className="border-t border-line first:border-t-0">
                <button type="button" onClick={() => onOpenMessage(it.kind, it.id)}
                  className="group w-full text-left px-5 py-4 flex items-center gap-4 hover:bg-cc-wash transition-colors">
                  <span className="relative w-11 h-11 rounded-xl grid place-items-center shrink-0 bg-navy-wash text-navy">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                    {it.isNew && <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-600 border-2 border-white" aria-label="New" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold text-text truncate">{it.name}</div>
                    <div className="text-[12px] text-text-muted mt-0.5">
                      {it.ref && <span className="font-mono text-cc-blue">{it.ref}</span>}{it.ref ? " · " : ""}
                      Capital Craft sent a message{it.isNew ? <span className="text-red-600 font-semibold"> · New</span> : ""}
                    </div>
                  </div>
                  <span className="shrink-0 flex items-center gap-1 text-[12.5px] font-semibold text-navy group-hover:gap-2 transition-all">
                    Open <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </ListCard>
    </div>
  );
}
