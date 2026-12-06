"use client";

// EPC View · approving an EPC (Review by CC) asks which service it takes — Loan,
// Insurance, or both — so its Partner Portal opens the right things from day one
// (the user, 06/12/2026). The current pick is pre-selected.

import { useId, useState } from "react";
import Modal from "@/components/ui/Modal";
import { SERVICE_LABEL } from "./format";

const OPTIONS = Object.entries(SERVICE_LABEL) as [string, string][];

export default function ServiceModal({ current, onClose, onPick }: {
  current: string | null;
  onClose: () => void;
  onPick: (service: string) => void;
}) {
  const titleId = useId();
  const [pick, setPick] = useState<string | null>(current && SERVICE_LABEL[current] ? current : null);
  return (
    <Modal onClose={onClose} className="w-full max-w-md bg-white rounded-[12px] shadow-lg p-5" aria-labelledby={titleId}>
      <div className="flex items-start justify-between gap-2 mb-3">
        <h3 id={titleId} className="text-[17px] font-bold text-cc-ink">Which service does this EPC take?</h3>
        <button type="button" onClick={onClose} aria-label="Close" className="text-[18px] text-text-muted hover:text-text leading-none p-1">✕</button>
      </div>
      <div role="radiogroup" aria-labelledby={titleId} className="grid gap-2">
        {OPTIONS.map(([key, label]) => {
          const on = pick === key;
          return (
            <button key={key} type="button" role="radio" aria-checked={on} onClick={() => setPick(key)}
              className={["flex items-center gap-3 rounded-[10px] border px-4 py-3 text-left text-[14px] font-semibold transition-colors",
                on ? "border-cc-green bg-cc-wash text-cc-ink" : "border-line text-text-mid hover:bg-bg-soft"].join(" ")}>
              <span aria-hidden className={["w-4 h-4 rounded-full border-2 grid place-items-center shrink-0", on ? "border-cc-green" : "border-line"].join(" ")}>
                {on && <span className="w-2 h-2 rounded-full bg-cc-green" />}
              </span>
              {label}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="px-4 py-2 rounded-[8px] border border-line text-[13px] text-text-mid hover:bg-bg-soft">Cancel</button>
        <button type="button" disabled={!pick} onClick={() => pick && onPick(pick)}
          className="px-4 py-2 rounded-[8px] bg-cc-green text-white text-[13px] font-semibold hover:bg-cc-green-hover disabled:opacity-50">
          Approve
        </button>
      </div>
    </Modal>
  );
}
