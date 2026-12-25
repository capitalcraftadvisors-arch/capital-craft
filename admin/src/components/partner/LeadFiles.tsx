"use client";

// A lead's three files (lib/lead-docs, 0171): the electricity bill, the meter photo and the
// geo-tagged rooftop photo, one slot each. On a saved lead a picked file is uploaded at once
// (in place of the one it had) and opens in a new tab; on a new lead it waits in `pending`
// until the lead is saved (the lead editor uploads it then). A delete asks first.

import { useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { LEAD_DOCS, openLeadDoc, removeLeadDoc, uploadLeadDoc, type LeadDoc, type LeadDocCategory } from "@/lib/lead-docs";

export type PendingLeadFiles = Partial<Record<LeadDocCategory, File>>;

export default function LeadFiles({ leadId, files, onFiles, pending, onPending, readOnly, onError }: {
  leadId: string | null;                                   // null: a new lead (the files wait in pending)
  files: LeadDoc[] | null;                                 // the saved lead's (null = loading)
  onFiles: (change: (all: LeadDoc[]) => LeadDoc[]) => void;
  pending: PendingLeadFiles; onPending: (p: PendingLeadFiles) => void;
  readOnly: boolean;
  onError: (msg: string | null) => void;
}) {
  const [busy, setBusy] = useState<LeadDocCategory | null>(null);

  async function pick(cat: LeadDocCategory, label: string, file: File) {
    onError(null);
    if (!leadId) { onPending({ ...pending, [cat]: file }); return; }
    setBusy(cat);
    try {
      const doc = await uploadLeadDoc(leadId, cat, file);
      onFiles((all) => [...all.filter((x) => x.category !== cat), doc]);
      notify.success(`${label} saved`);
    } catch (e) { onError((e as Error).message); } finally { setBusy(null); }
  }

  async function remove(cat: LeadDocCategory, label: string, doc: LeadDoc | undefined) {
    onError(null);
    if (!doc) { const rest = { ...pending }; delete rest[cat]; onPending(rest); return; }
    if (!(await askConfirm(`Delete the ${label.toLowerCase()}? This can't be undone.`, { danger: true }))) return;
    setBusy(cat);
    try { await removeLeadDoc(doc.id); onFiles((all) => all.filter((x) => x.id !== doc.id)); notify.success(`${label} deleted`); }
    catch (e) { onError((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <div className="flex flex-col gap-2.5">
      {LEAD_DOCS.map(({ key, label, accept }) => {
        const doc = files?.find((x) => x.category === key);
        const waiting = pending[key];
        const name = doc ? doc.file_name || label : waiting?.name;
        const working = busy === key;
        return (
          <div key={key} className="flex items-center gap-3 min-h-[58px] rounded-xl border border-line bg-white px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-text">{label}</div>
              {doc ? (
                <button type="button" onClick={() => void openLeadDoc(doc.id)}
                  className="block max-w-full truncate text-left text-[13.5px] text-navy hover:underline">{name}</button>
              ) : name ? <div className="truncate text-[13.5px] text-text-mid">{name}</div> : null}
            </div>
            {!readOnly && (
              <>
                <label className={`shrink-0 text-[14px] font-semibold ${working || files === null ? "text-text-muted" : "text-navy cursor-pointer hover:underline"}`}>
                  {working ? "Saving…" : name ? "Change" : "Upload"}
                  <input type="file" accept={accept} className="sr-only" disabled={working || files === null}
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(key, label, f); }} />
                </label>
                {name && (
                  <button type="button" onClick={() => void remove(key, label, doc)} disabled={working} aria-label={`Remove ${label}`}
                    className="shrink-0 w-8 h-8 grid place-items-center rounded-lg text-[19px] leading-none text-text-muted hover:text-red-600 hover:bg-red-50 disabled:opacity-60">×</button>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
