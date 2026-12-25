"use client";

// A project's document vault inside the project editor (Partner Portal v2,
// lib/project-docs): its site photos, its documents and — not for Site staff —
// its loan's documents, grouped; each opens in a new tab. Whoever may work on the
// project (canUpload — Site staff too) adds a document and sends the customer a
// Hindi photo update on WhatsApp (paid); the Owner / Admin or whoever added a
// document may delete it. "Download all" saves one ZIP. The project window holds
// the list (read once, when it opens; its stage slots file documents too) — this
// updates it in place after an upload or a delete. It is one card of the project
// window (components/partner/RecordWindow): the list scrolls inside the card, the
// upload row stays under it.

import { useEffect, useRef, useState } from "react";
import WhatsAppButton from "@/components/partner/WhatsAppButton";
import { RecordCard, RECORD_PRIMARY } from "@/components/partner/RecordWindow";
import { input } from "@/components/quotation/form-kit";
import { saveUrl } from "@/lib/storage";
import { getBusiness } from "@/lib/auth";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { isSiteStaff } from "@/lib/epc-roles";
import { fetchEpcName } from "@/lib/epc-name";
import { fetchWhatsAppOn } from "@/lib/subscription";
import {
  addVaultDoc, fetchVaultZip, removeVaultDoc, whatsAppPhotoUpdate,
  DOC_ACCEPT, MONEY_DOC_CATEGORIES, PROJECT_DOC_CATEGORIES, VAULT_GROUPS, type ProjectDocCategory, type VaultFile,
} from "@/lib/project-docs";
import type { ProjectRow } from "@/lib/projects";

export default function ProjectDocuments({ project, canUpload, files, failed, onFiles, className = "" }: {
  project: ProjectRow; canUpload: boolean;
  className?: string;                                                 // the card's place in the window
  files: VaultFile[] | null; failed: boolean;                         // the window's list (null = loading)
  onFiles: (change: (files: VaultFile[]) => VaultFile[]) => void;    // a document added or deleted
}) {
  const site = isSiteStaff(getBusiness());
  const [category, setCategory] = useState<ProjectDocCategory>("agreement");
  const [busy, setBusy] = useState(""); // "upload" | "zip" | "wa" | "del:<id>"
  const [error, setError] = useState<string | null>(null);
  const [wa, setWa] = useState(false);
  const [org, setOrg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const categories = PROJECT_DOC_CATEGORIES.filter((c) => !site || !MONEY_DOC_CATEGORIES.has(c.key));

  // WhatsApp (paid) + the company's name for the message — both cached reads.
  useEffect(() => {
    if (canUpload) { fetchWhatsAppOn().then(setWa, () => {}); void fetchEpcName().then(setOrg); }
  }, [canUpload]);

  async function run(kind: string, fn: () => Promise<void>) {
    setBusy(kind); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message || "Something went wrong."); } finally { setBusy(""); }
  }
  const upload = (f: File) => run("upload", async () => {
    const added = await addVaultDoc(project.id, category, f);
    onFiles((all) => [...all, added]);
    notify.success(`${f.name} saved`);
  });
  const remove = async (f: VaultFile) => {
    if (!f.id || !(await askConfirm(`Delete ${f.name}? This can't be undone.`, { danger: true }))) return;
    const id = f.id;
    void run(`del:${id}`, async () => { await removeVaultDoc(id); onFiles((all) => all.filter((x) => x.id !== id)); });
  };
  const zip = () => run("zip", async () => {
    const { blob, name } = await fetchVaultZip(project.id);
    const url = URL.createObjectURL(blob);
    saveUrl(url, name);
    URL.revokeObjectURL(url);
  });
  const share = () => run("wa", () => whatsAppPhotoUpdate(project, org));

  return (
    <RecordCard title="Documents" className={className} flush bodyClassName="flex flex-col"
      right={(
        <>
          {canUpload && <WhatsAppButton on={wa} busy={busy === "wa"} onClick={() => void share()} label="Photo update" className="text-[14px]" />}
          <button type="button" onClick={() => void zip()} disabled={!files?.length || !!busy}
            className="font-semibold text-navy hover:underline disabled:opacity-50 disabled:no-underline">
            {busy === "zip" ? "Preparing…" : "Download all"}
          </button>
        </>
      )}>
      {failed ? (
        <p className="p-4 text-[14px] text-red-600">Couldn&apos;t load the documents.</p>
      ) : !files ? (
        <p className="p-4 text-[14px] text-text-muted">Loading…</p>
      ) : (
        <>
        <div className="flex-1 min-h-[96px] overflow-y-auto divide-y divide-line">
          {VAULT_GROUPS.map((g) => {
            const list = files.filter((f) => f.group === g);
            if (!list.length) return null;
            return (
              <div key={g} className="px-4 py-3">
                <div className="text-[12.5px] uppercase tracking-wide font-semibold text-text-muted mb-2">{g}</div>
                <div className="flex flex-col gap-1.5">
                  {list.map((f, i) => (
                    <div key={f.id ?? `${g}.${i}`} className="flex items-center gap-3 text-[14.5px] min-w-0">
                      {f.url
                        ? <a href={f.url} target="_blank" rel="noreferrer" className="text-text hover:text-navy hover:underline truncate">{f.name}</a>
                        : <span className="text-text-muted truncate">{f.name}</span>}
                      {f.deletable && f.id && (
                        <button type="button" onClick={() => void remove(f)} disabled={!!busy}
                          className="ml-auto shrink-0 text-[13.5px] font-semibold text-red-600 hover:underline disabled:opacity-60">
                          {busy === `del:${f.id}` ? "Deleting…" : "Delete"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {files.length === 0 && <div className="px-4 py-3 text-[14px] text-text-muted">No documents.</div>}
        </div>
        {canUpload && (
          <div className="shrink-0 px-4 py-3 flex items-center gap-2 flex-wrap border-t border-line bg-navy-soft/50">
            <select className={input + " flex-1 min-w-[160px] max-w-[260px] bg-white"} value={category} disabled={!!busy}
              onChange={(e) => setCategory(e.target.value as ProjectDocCategory)}>
              {categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy} className={RECORD_PRIMARY}>
              {busy === "upload" ? "Uploading…" : "+ Add document"}
            </button>
            <input ref={fileRef} type="file" accept={DOC_ACCEPT} className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
          </div>
        )}
        </>
      )}
      {error && <p className="shrink-0 px-4 py-3 border-t border-line text-[14px] text-red-600">{error}</p>}
    </RecordCard>
  );
}
