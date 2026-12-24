"use client";

// Flexible lender picker for the loan View page:
//   - Doc Sent  → pick a lender not yet sent docs, or type-to-add a new one.
//   - Approve   → pick which lender approved (from those already sent docs).
//   - Reject    → pick which lender rejected + capture the date + a reason.
// initialKey / initialReason pre-fill it (Credit Fair's rejection, from the loan
// profile's Credit Fair box); the page gives it a new key for each, so it re-mounts.

import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import DateField from "@/components/ui/DateField";
import { addLender } from "@/lib/lenders";
import { localIsoDate } from "@/lib/dates";
import { notify } from "@/lib/notify";

export type PickerLender = { key: string; label: string };
const CUSTOM = "__custom__";

export default function LoanLenderPickerModal({
  open, title, subtitle, options, allowAdd, needReason, needDate, confirmLabel, tone = "blue", onClose, onConfirm,
  initialKey, initialReason,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  options: PickerLender[];
  allowAdd?: boolean;
  needReason?: boolean;
  needDate?: boolean;   // reject flow: capture the date the lender rejected
  confirmLabel?: string;
  tone?: "blue" | "green" | "red";
  onClose: () => void;
  onConfirm: (lender: PickerLender, reason?: string, date?: string) => void | Promise<void>;
  /** The lender picked to begin with (only when it is one of the options). */
  initialKey?: string;
  initialReason?: string;
}) {
  const [sel, setSel] = useState(() => (initialKey && options.some((o) => o.key === initialKey) ? initialKey : ""));
  const [custom, setCustom] = useState("");
  const [reason, setReason] = useState(initialReason ?? "");
  const [date, setDate] = useState<string>(() => localIsoDate(new Date()));
  const [busy, setBusy] = useState(false);
  const uid = useId(); // ids that tie the heading and labels to the pop-up and its fields

  if (!open) return null;

  const isCustom = sel === CUSTOM;
  const selectOptions = [
    ...options.map((o) => ({ value: o.key, label: o.label })),
    ...(allowAdd ? [{ value: CUSTOM, label: "+ Add a lender…" }] : []),
  ];
  const canConfirm =
    (isCustom ? custom.trim().length > 0 : !!sel) &&
    (!needReason || reason.trim().length > 0) &&
    (!needDate || !!date);

  const btnVariant = tone === "green" ? "grad" : tone === "red" ? "danger" : "primary";

  function close() {
    if (busy) return;
    setSel(""); setCustom(""); setReason(""); setDate(localIsoDate(new Date()));
    onClose();
  }

  async function submit() {
    if (!canConfirm) return;
    setBusy(true);
    try {
      // A typed lender joins the registry first, so it's in every list after.
      let lender: PickerLender = options.find((o) => o.key === sel) || { key: sel, label: sel };
      if (isCustom) {
        const r = await addLender(custom);
        if (!r.lender) { notify.error(r.error || "Couldn't add the lender."); return; }
        lender = r.lender;
      }
      await onConfirm(lender, needReason ? reason.trim() : undefined, needDate ? date : undefined);
      setSel(""); setCustom(""); setReason(""); setDate(localIsoDate(new Date()));
      onClose();
    } catch (e) {
      notify.error("Couldn't save: " + (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={close} className="w-full max-w-md bg-white rounded-lg shadow-lg p-6" aria-labelledby={`${uid}-title`}>
      <div className="flex items-start justify-between mb-4">
        <div className="min-w-0">
          <h3 id={`${uid}-title`} className="font-display font-semibold text-[18px] text-text">{title}</h3>
          {subtitle && <p className="text-[12px] text-text-mid mt-0.5">{subtitle}</p>}
        </div>
        <button type="button" onClick={close} disabled={busy} aria-label="Close"
          className="text-[18px] text-text-muted hover:text-text leading-none disabled:opacity-40">×</button>
      </div>

      {selectOptions.length === 0 && !allowAdd ? (
        <p className="text-[13px] text-text-mid">No lenders available.</p>
      ) : (
        <Select
          label="Lender"
          placeholder="Select a lender…"
          options={selectOptions}
          value={sel}
          onChange={(e) => setSel(e.target.value)}
        />
      )}

      {isCustom && (
        <div className="mt-3">
          <label htmlFor={`${uid}-custom`} className="block text-[13px] font-medium text-text mb-1">New lender name</label>
          <input
            id={`${uid}-custom`}
            type="text"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="e.g. HDFC"
            className="w-full rounded-input border border-line bg-white px-3 py-2 text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-cc-blue/30"
          />
        </div>
      )}

      {needDate && (
        <div className="mt-4">
          <label className="block text-[13px] font-medium text-text mb-1">
            Date of rejection <span className="text-red-600">*</span>
          </label>
          <DateField
            value={date}
            max={localIsoDate(new Date())}
            onChange={(iso) => setDate(iso)}
            ariaLabel="Date of rejection"
            className="rounded-input border border-line bg-white px-3 py-2 text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-red-200"
          />
        </div>
      )}

      {needReason && (
        <div className="mt-4">
          <label htmlFor={`${uid}-reason`} className="block text-[13px] font-medium text-text mb-1">
            Reason for rejection <span className="text-red-600">*</span>
          </label>
          <textarea
            id={`${uid}-reason`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Record why this lender rejected the application…"
            className="w-full rounded-input border border-line bg-white px-3 py-2 text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-red-200 resize-y"
          />
        </div>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
        <Button type="button" variant={btnVariant} onClick={submit} disabled={!canConfirm} loading={busy}>
          {confirmLabel || "Confirm"}
        </Button>
      </div>
    </Modal>
  );
}
