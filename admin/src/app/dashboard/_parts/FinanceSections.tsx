"use client";

// Partner dashboard · the Finance group's Loan Case Tracking tab (the plan's grouped
// sidebar): every case's progress, from the loans the dashboard already read.

import { useState } from "react";
import { FilterTabs, ListCard, ListTitle, ListToolbar, SearchBox, LIST_HEAD_ROW, LIST_ROW, LIST_THEAD } from "@/components/partner/ListKit";
import { borrower, fmtDateTimeOrBlank, stage4, statusChangedAt, type AppRow } from "./rows";

// ── Loan Case Tracking ────────────────────────────────────────────────────────
const STEPS = ["Submitted", "Under review", "Approved", "1st tranche", "2nd tranche"] as const;

/** Steps done (0–5), or -1 for a rejected case. */
function stepsDone(r: AppRow): number {
  if (r.status === "rejected") return -1;
  if (r.status === "draft") return 0;
  if (r.second_disbursement_amount != null) return 5;
  if (r.first_disbursement_amount != null) return 4;
  if (stage4(r) === "approved") return 3;
  return 1;
}

type TrackFilter = "progress" | "done" | "rejected" | "all";

export function CaseTracking({ loans, loading, onOpenCase }: {
  loans: AppRow[]; loading: boolean; onOpenCase: (r: AppRow) => void;
}) {
  const [f, setF] = useState<TrackFilter>("progress");
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const inFilter = (r: AppRow, k: TrackFilter) => {
    const n = stepsDone(r);
    return k === "all" || (k === "rejected" ? n < 0 : k === "done" ? n === 5 : n >= 0 && n < 5);
  };
  const rows = loans.filter((r) => inFilter(r, f)
    && (!needle || borrower(r).toLowerCase().includes(needle) || (r.loan_display_id || "").toLowerCase().includes(needle)));
  const TABS: { key: TrackFilter; label: string }[] = [
    { key: "progress", label: "In progress" }, { key: "done", label: "Completed" },
    { key: "rejected", label: "Rejected" }, { key: "all", label: "All" },
  ];
  return (
    <div>
      <ListToolbar left={<ListTitle>Loan case tracking</ListTitle>}>
        <SearchBox q={q} onQ={setQ} placeholder="Search by borrower or loan ID…" />
      </ListToolbar>
      <ListCard tabs={<FilterTabs label="Cases" tabs={TABS.map((t) => ({ ...t, count: loans.filter((r) => inFilter(r, t.key)).length }))} active={f} onPick={setF} />}>
        <table className="w-full text-[13.5px] min-w-[760px]">
          <thead className={LIST_THEAD}>
            <tr className={LIST_HEAD_ROW}>
              <th className="px-4 py-3 font-semibold">Borrower</th>
              <th className="px-3 py-3 font-semibold w-[42%]">Progress</th>
              <th className="px-3 py-3 font-semibold">Now</th>
              <th className="px-3 py-3 font-semibold">Last update</th>
            </tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={4} className="px-5 py-8 text-center text-text-muted">Loading…</td></tr>
              : rows.length === 0 ? <tr><td colSpan={4} className="px-5 py-12 text-center text-text-muted">No cases here.</td></tr>
              : rows.map((r) => {
                const n = stepsDone(r);
                return (
                  <tr key={r.id} onClick={() => onOpenCase(r)} className={LIST_ROW}>
                    <td className="px-4 py-3.5 align-middle">
                      <div className="font-semibold text-text">{borrower(r)}</div>
                      <div className="text-[11.5px] text-text-muted">{r.loan_display_id || "—"}</div>
                    </td>
                    <td className="px-3 py-3.5 align-middle">
                      {n < 0 ? <span className="inline-block px-2 py-1 rounded-[6px] text-[11px] font-semibold bg-red-50 text-red-700">Rejected</span> : <Tracker done={n} />}
                    </td>
                    <td className="px-3 py-3.5 align-middle whitespace-nowrap font-semibold text-cc-ink">
                      {n < 0 ? "Rejected" : n === 5 ? "Completed" : n === 0 ? "Draft" : STEPS[n]}
                    </td>
                    <td className="px-3 py-3.5 align-middle whitespace-nowrap text-text-mid">{fmtDateTimeOrBlank(statusChangedAt(r) ?? r.submitted_at) || "—"}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </ListCard>
    </div>
  );
}

/** Five steps on one line: done in green, the current one ringed. */
function Tracker({ done }: { done: number }) {
  return (
    <ol className="flex items-start" aria-label={`${done} of ${STEPS.length} steps done`}>
      {STEPS.map((s, i) => {
        const ok = i < done, now = i === done;
        return (
          <li key={s} className={"flex flex-col items-center min-w-0 " + (i < STEPS.length - 1 ? "flex-1" : "")}>
            <div className="w-full flex items-center">
              <span className={["w-3 h-3 rounded-full shrink-0", ok ? "bg-cc-green" : now ? "bg-white ring-2 ring-navy" : "bg-line"].join(" ")} />
              {i < STEPS.length - 1 && <span className={"h-0.5 flex-1 mx-1 rounded-full " + (i < done - 1 ? "bg-cc-green" : "bg-line")} />}
            </div>
            <span className={["self-start mt-1 text-[10.5px] whitespace-nowrap", ok || now ? "text-text-mid" : "text-text-muted"].join(" ")}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}
