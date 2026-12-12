"use client";

// A follow-up date: the date box (from tomorrow) + Tomorrow / 3 days / 1 week.
// Shared by EPC Calls' Follow up pop-up and CC Robo's "Asked to call back".

import DateField from "@/components/ui/DateField";
import { addDays } from "@/lib/dates";

const QUICK = [["Tomorrow", 1], ["3 days", 3], ["1 week", 7]] as const;

export default function FollowUpDate({ value, onChange, todayStr, disabled }: {
  value: string; onChange: (v: string) => void; todayStr: string; disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <DateField value={value} onChange={onChange} min={addDays(todayStr, 1)} disabled={disabled} ariaLabel="Follow-up date"
        className="border border-line rounded-lg px-3 py-2 text-[13px] outline-none focus:border-teal-700" />
      {QUICK.map(([l, n]) => (
        <button key={l} type="button" onClick={() => onChange(addDays(todayStr, n))} disabled={disabled}
          className="px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border border-line text-text-mid hover:bg-bg-tint">{l}</button>
      ))}
    </div>
  );
}
