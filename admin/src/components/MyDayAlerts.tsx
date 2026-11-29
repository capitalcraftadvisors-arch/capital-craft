"use client";

// My Day's lists of what EPCs did on their portal, built from the cases My Day
// already loaded (no extra request); new since the bell was last read = green dot
// (lib/notif-seen). Read is per person (lib/epc-alerts); the header: Mark all read.
//   Submitted by EPC     — files the EPC submitted or re-submitted after changes
//                          (lib/epc-filed), 14 days → the file.
//   2nd tranche received — loans whose EPC uploaded 2nd-tranche documents, 2nd
//                          disbursement not entered (lib/tranche2) → its 2nd tab;
//                          Email (to the lender who approved the loan).

import { useEffect, useState, type ReactNode } from "react";
import EmailComposerModal from "@/components/EmailComposerModal";
import { I } from "@/components/view/ViewKit";
import { fmtDate } from "@/lib/dates";
import { notify } from "@/lib/notify";
import { notifSeen, onNotifSeen } from "@/lib/notif-seen";
import { TRANCHE2_TOTAL, markTranche2Read, tranche2Href, useUnreadTranche2, type Tranche2 } from "@/lib/tranche2";
import { markEpcFiledRead, useUnreadEpcFiled, type EpcFiled } from "@/lib/epc-filed";

const ICON_BTN = "shrink-0 grid place-items-center w-8 h-8 rounded-[8px] border border-cc-line bg-white text-cc-green hover:bg-cc-wash hover:border-cc-green transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white disabled:hover:border-cc-line";
const CHIP = "ml-auto shrink-0 text-[11.5px] font-semibold px-2 py-0.5 rounded-[8px] border whitespace-nowrap";
const CHIP_DONE = "border-cc-line bg-cc-wash text-cc-green";
const CHIP_PENDING = "border-amber-200 bg-amber-50 text-amber-700";

function useSeen() {
  const [seen, setSeen] = useState(notifSeen);
  useEffect(() => onNotifSeen(setSeen), []);
  return seen;
}

// The titled box: its count and Mark all read.
function AlertSection({ title, count, onMarkAll, children }: { title: string; count: number; onMarkAll: () => void; children: ReactNode }) {
  return (
    <section className="mb-4 rounded-xl border bg-white overflow-hidden cc-table-card">
      <div className="px-4 py-2.5 flex items-center gap-2 border-b border-line">
        <h2 className="text-[14px] font-bold text-text">{title}</h2>
        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold leading-5 text-center">{count}</span>
        <button type="button" onClick={onMarkAll} className="ml-auto text-[12px] font-semibold text-cc-green hover:underline">
          Mark all read
        </button>
      </div>
      <ul className="divide-y divide-line">{children}</ul>
    </section>
  );
}

// One case: opens it; its chip and date; extra actions (children), then Mark read.
function AlertRow({ name, epc, chip, at, isNew, onOpen, onRead, children }: {
  name: string; epc: string | null; chip: ReactNode; at: string; isNew: boolean;
  onOpen: () => void; onRead: () => void; children?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-2 pr-3 hover:bg-bg-tint">
      <button type="button" onClick={onOpen} className="flex-1 min-w-0 text-left pl-4 py-2 flex items-center gap-3">
        <span className={["w-2 h-2 rounded-full shrink-0", isNew ? "bg-cc-green" : "bg-transparent"].join(" ")} />
        <span className="text-[13px] font-semibold text-text truncate">{name}</span>
        {epc && <span className="text-[12px] text-text-muted truncate">{epc}</span>}
        {chip}
        <span className="shrink-0 text-[11px] text-text-muted whitespace-nowrap">{fmtDate(at)}</span>
      </button>
      {children}
      <button type="button" onClick={onRead} title="Mark read" aria-label="Mark read" className={ICON_BTN}>
        {I.check}
      </button>
    </li>
  );
}

export function EpcFiledList({ items, onOpen }: { items: EpcFiled[]; onOpen: (href: string) => void }) {
  const seen = useSeen();
  const unread = useUnreadEpcFiled(items);
  if (!unread.length) return null;
  const list = [...unread].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <AlertSection title="Submitted by EPC" count={list.length} onMarkAll={() => markEpcFiledRead(list.map((f) => f.id))}>
      {list.map((f) => (
        <AlertRow key={f.id} name={f.name} epc={f.epc} at={f.at} isNew={new Date(f.at).getTime() > seen}
          chip={<span className={`${CHIP} ${f.updated ? CHIP_PENDING : CHIP_DONE}`}>{f.source === "insurance" ? "Insurance" : f.updated ? "Updated" : "New loan"}</span>}
          onOpen={() => onOpen(f.href)} onRead={() => markEpcFiledRead([f.id])} />
      ))}
    </AlertSection>
  );
}

export function Tranche2List({ items, onOpen }: { items: Tranche2[]; onOpen: (href: string) => void }) {
  const seen = useSeen();
  const [emailFor, setEmailFor] = useState<Tranche2 | null>(null);
  const unread = useUnreadTranche2(items);
  if (!unread.length && !emailFor) return null;
  const list = [...unread].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      {list.length > 0 && (
        <AlertSection title="2nd tranche received" count={list.length} onMarkAll={() => markTranche2Read(list.map((t) => t.id))}>
          {list.map((t) => {
            const full = t.docs >= TRANCHE2_TOTAL;
            return (
              <AlertRow key={t.id} name={t.name} epc={t.epc} at={t.at} isNew={new Date(t.at).getTime() > seen}
                chip={<span className={`${CHIP} ${full ? CHIP_DONE : CHIP_PENDING}`}>{t.docs}/{TRANCHE2_TOTAL}</span>}
                onOpen={() => onOpen(tranche2Href(t.id))} onRead={() => markTranche2Read([t.id])}>
                <button type="button" onClick={() => setEmailFor(t)} disabled={!full}
                  title={full ? "Email to lender" : "Upload all completion documents first"} aria-label="Email to lender" className={ICON_BTN}>
                  {I.mail}
                </button>
              </AlertRow>
            );
          })}
        </AlertSection>
      )}

      {emailFor && (
        <EmailComposerModal
          open
          onClose={() => setEmailFor(null)}
          endpoint={`/api/admin/loan-app/${emailFor.id}/send-to-lender`}
          extraParams={{ scope: "completion" }}
          defaultLender={emailFor.lender}
          title="Email completion documents"
          onSent={() => { setEmailFor(null); notify.success("Completion documents emailed to the lender."); }}
        />
      )}
    </>
  );
}
