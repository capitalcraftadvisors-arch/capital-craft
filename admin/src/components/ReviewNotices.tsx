"use client";

// My Day: the admin's approvals and send-backs on the team's loans that aren't
// read yet. Built from the cases My Day already loaded (no extra request); the
// read state is shared with the bell (lib/notif-seen).

import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/dates";
import { REVIEW_LABEL, reviewNotices, type LoanReview } from "@/lib/review";
import { markNotifSeen, notifSeen, onNotifSeen } from "@/lib/notif-seen";
import { AlertSection } from "@/components/MyDayAlerts";

export default function ReviewNotices({ loans, onOpen }: {
  loans: { id: string; name: string; reviews?: LoanReview[] }[];
  onOpen: (href: string) => void;
}) {
  const [seen, setSeen] = useState(notifSeen);
  useEffect(() => onNotifSeen(setSeen), []);

  const list = reviewNotices(loans).filter((n) => new Date(n.at).getTime() > seen);
  if (!list.length) return null;

  return (
    <AlertSection title="Admin decisions" count={list.length} onMarkAll={() => setSeen(markNotifSeen())}>
        {list.map((n) => {
          const ok = n.status === "approved";
          return (
            <li key={n.loanId + n.item}>
              <button type="button" onClick={() => onOpen(n.href)} className="w-full text-left px-4 py-2 flex items-center gap-3 hover:bg-bg-tint">
                <span className={["shrink-0 text-[11.5px] font-semibold px-2 py-0.5 rounded-[8px] border whitespace-nowrap",
                  ok ? "border-cc-line bg-cc-wash text-cc-green" : "border-red-200 bg-red-50 text-red-700"].join(" ")}>
                  {ok ? "✓ Approved" : "↩ Sent back"}
                </span>
                <span className="text-[13px] font-semibold text-text truncate">{n.name}</span>
                <span className="text-[12px] text-text-muted whitespace-nowrap">{REVIEW_LABEL[n.item]}</span>
                {!ok && n.note && <span className="text-[12px] text-red-700 truncate">{n.note}</span>}
                <span className="ml-auto shrink-0 text-[11px] text-text-muted whitespace-nowrap">{fmtDate(n.at)}</span>
              </button>
            </li>
          );
        })}
    </AlertSection>
  );
}
