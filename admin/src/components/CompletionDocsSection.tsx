"use client";

// The completion documents collected AFTER the first disbursement, to unlock
// the second:
//   1. Invoice / tax invoice                 — image or PDF
//   2. Customer with panel     (geo-tagged)  — GeoOfficeUpload, upload-only
//   3. Customer with inverter  (geo-tagged)  — GeoOfficeUpload, upload-only
//   4. Customer with meter     (geo-tagged)  — GeoOfficeUpload, upload-only
//   5. Work Completion Report / Commission Report — image or PDF
//
// SHARED SLOTS: the admin (on behalf of the customer) and the EPC upload into
// the SAME categories on the SAME application, so whoever gets there first
// fills the slot and the other side sees it.
//
// The three geo photos reuse GeoOfficeUpload, so they inherit the full-buffer
// EXIF read (GPS extracted BEFORE the server compresses and strips it) and the
// Vision OCR fallback for burned-in GPS stamps. They're upload-only (no live
// camera) — the site photos are taken beforehand.
//
// LEGACY: a single 'completion_plant_photo' from the earlier build is shown
// read-only if present, so nothing already uploaded is orphaned.
//
// LOCK (0138): once the EPC sends its 2nd-tranche documents, its slots are
// view-only — except the ones the team reopened with Message to EPC. The
// Capital Craft team is never locked (the DB enforces the same rule).
//
// ADDITIONAL DOCUMENTS (the user, 12/12/2026; 0156): loan agreement, VKYC and
// e-NACH / p-NACH, once kept under "Other documents" — own slots under the 1st
// Tranche Docs, optional: never counted, never a gate.

import { useEffect, useState } from "react";
import FileUpload, { UPLOAD_BOX_COMPACT } from "@/components/FileUpload";
import GeoOfficeUpload from "@/components/GeoOfficeUpload";
import { supabase } from "@/lib/supabase";
import { getDocumentUrl, deleteDocument, downloadDocument } from "@/lib/storage";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import { I } from "@/components/view/ViewKit";
import { COMPLETION_CATEGORIES, COMPLETION_OTHER, type CompletionCategory } from "@/lib/disbursement";
import { EXTRA_TRANCHE1_DOCS } from "@/lib/stage-docs";

// Tranche-1 admin documents — uploaded here alongside the completion set but
// NOT part of the 2nd-tranche review gate (they belong to the 1st tranche).
export const TRANCHE1_DOCS: { category: "feasibility_report" | "mmr_advance_receipt"; title: string }[] = [
  { category: "feasibility_report",  title: "Feasibility Approval Report" },
  { category: "mmr_advance_receipt", title: "MMR / Advance Receipt" },
];

// The three geo photos, in order.
const GEO_PHOTOS: { category: CompletionCategory; title: string }[] = [
  { category: "completion_panel_photo",    title: "Customer with panel" },
  { category: "completion_inverter_photo", title: "Customer with inverter" },
  { category: "completion_meter_photo",    title: "Customer with meter" },
];

type DocRow = { id: string; category: string; file_name: string | null; mime_type: string | null };

type Props = {
  applicationId: string;
  uploadedBy: "epc" | "admin";
  /** Bump to force a re-read after an upload elsewhere. */
  refreshKey?: number;
  /** Fired when the uploaded-count changes, so parents can gate the review. */
  onCountChange?: (uploaded: number, total: number) => void;
  /** Which slots to render. "tranche1" = Feasibility + MMR (+ the optional
   *  additional documents; shown before the 1st disbursement, to satisfy the
   *  RFD gate); "tranche2" = the
   *  completion set only; "all" (default) = both. */
  mode?: "all" | "tranche1" | "tranche2";
  /** The approving lender is Solfin: no MMR / Advance Receipt — no upload slot
   *  and not counted (one uploaded earlier still shows, to view or remove). */
  noAdvanceReceipt?: boolean;
  /** The EPC sent its 2nd-tranche documents (0138): view-only, except `reopened`. */
  locked?: boolean;
  /** 2nd-tranche categories the team reopened with Message to EPC. */
  reopened?: string[];
};

export default function CompletionDocsSection({ applicationId, uploadedBy, refreshKey, onCountChange, mode = "all", noAdvanceReceipt, locked = false, reopened = [] }: Props) {
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase()
        .from("user_application_docs")
        .select("id, category, file_name, mime_type")
        .eq("application_id", applicationId)
        // Also pull the legacy plant photo (read-only) + the Tranche-1 docs.
        .in("category", [
          ...COMPLETION_CATEGORIES, COMPLETION_OTHER.category, "completion_plant_photo",
          ...TRANCHE1_DOCS.map((d) => d.category), ...EXTRA_TRANCHE1_DOCS.map((d) => d.category),
        ]);
      if (cancelled) return;
      const rows = (data ?? []) as DocRow[];
      setDocs(rows);
      // The gate counts only the current set (not the legacy photo). In
      // tranche-1 mode report the Tranche-1 docs; otherwise the completion set.
      const have = new Set(rows.map((r) => r.category));
      if (mode === "tranche1") {
        // Solfin: no MMR / Advance Receipt, so it isn't counted.
        const required = TRANCHE1_DOCS.filter((d) => !(noAdvanceReceipt && d.category === "mmr_advance_receipt"));
        onCountChange?.(required.filter((d) => have.has(d.category)).length, required.length);
      } else {
        onCountChange?.(COMPLETION_CATEGORIES.filter((c) => have.has(c)).length, COMPLETION_CATEGORIES.length);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId, refreshKey, tick, noAdvanceReceipt]);

  const byCat = (c: string) => docs.find((d) => d.category === c) ?? null;
  const legacyPlant = byCat("completion_plant_photo");
  const canEdit = (c: string) => !locked || reopened.includes(c);
  const refresh = () => setTick((n) => n + 1);

  // Remove a tranche/completion doc immediately (row + GCS object), then
  // refresh so the slot falls back to its uploader. The docsUploaded/docsTotal
  // gate recomputes from the new set, so a removed required doc re-blocks review.
  async function removeDoc(id: string) {
    if (!(await askConfirm("Delete this document? This can't be undone.", { danger: true }))) return;
    const ok = await deleteDocument(id);
    if (!ok) { notify.error("Couldn't remove the document."); return; }
    setTick((n) => n + 1);
  }

  async function open(id: string) {
    const u = await getDocumentUrl(id);
    if (u) window.open(u, "_blank", "noopener");
  }

  // Every slot is a one-line title over the same small box, in one grid —
  // side by side for the admin; the EPC page keeps them stacked.
  const grid = uploadedBy === "admin" ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3" : "space-y-4";

  return (
    <div className="space-y-5">
      {/* 1st Tranche Docs — admin-only (feasibility report, MMR/receipt, then the
          optional additional documents). Kept out of the EPC mirror so EPC-facing
          flows are unchanged. */}
      {mode !== "tranche2" && uploadedBy === "admin" && (
        <>
          <p className="text-[12px] font-bold uppercase tracking-wide text-cc-muted">1st Tranche Docs</p>
          <div className={grid}>
            {TRANCHE1_DOCS.filter((d) => !(noAdvanceReceipt && d.category === "mmr_advance_receipt" && !byCat(d.category))).map((d) => (
              <DocSlot key={d.category} title={d.title} doc={byCat(d.category)} onOpen={open} onRemove={removeDoc}>
                <FileUpload
                  applicationId={applicationId}
                  table="user_application_docs"
                  category={d.category}
                  uploadedBy={uploadedBy}
                  maxFiles={1}
                  label=""
                  compact
                  onUploaded={() => setTick((n) => n + 1)}
                />
              </DocSlot>
            ))}
          </div>
          <p className="text-[12px] font-semibold text-cc-muted">Additional documents</p>
          <div className={grid}>
            {EXTRA_TRANCHE1_DOCS.map((d) => (
              <DocSlot key={d.category} title={d.label} doc={byCat(d.category)} onOpen={open} onRemove={removeDoc}>
                <FileUpload
                  applicationId={applicationId}
                  table="user_application_docs"
                  category={d.category}
                  uploadedBy={uploadedBy}
                  maxFiles={1}
                  label=""
                  compact
                  onUploaded={refresh}
                />
              </DocSlot>
            ))}
          </div>
        </>
      )}
      {mode === "tranche1" ? null : (
      <>
      {uploadedBy === "admin" && (
        <p className="text-[12px] font-bold uppercase tracking-wide text-cc-muted pt-2 border-t border-cc-row-line">2nd Tranche Docs</p>
      )}
      <div className={grid}>
      {/* 1 — Invoice / tax invoice */}
      <DocSlot title="Invoice / tax invoice" doc={byCat("completion_invoice")} onOpen={open} onRemove={canEdit("completion_invoice") ? removeDoc : undefined}>
        {canEdit("completion_invoice") ? (
          <FileUpload
            applicationId={applicationId}
            table="user_application_docs"
            category="completion_invoice"
            uploadedBy={uploadedBy}
            maxFiles={1}
            label=""
            compact
            onUploaded={refresh}
          />
        ) : <LockedBox />}
      </DocSlot>

      {/* 2-4 — Three geo-tagged site photos (upload only). */}
      {GEO_PHOTOS.map((p) => canEdit(p.category) ? (
        <div key={p.category}>
          <SlotTitle title={`${p.title} (geo-tagged)`} />
          <GeoOfficeUpload
            applicationId={applicationId}
            uploadedBy={uploadedBy}
            category={p.category}
            label=""
            uploadOnly
            compact
            onUploaded={refresh}
            onRemoved={refresh}
          />
        </div>
      ) : (
        <DocSlot key={p.category} title={`${p.title} (geo-tagged)`} doc={byCat(p.category)} onOpen={open}>
          <LockedBox />
        </DocSlot>
      ))}

      {/* 5 — Work completion / commission report */}
      <DocSlot title="Work Completion Report / Commission Report" doc={byCat("completion_report")} onOpen={open} onRemove={canEdit("completion_report") ? removeDoc : undefined}>
        {canEdit("completion_report") ? (
          <FileUpload
            applicationId={applicationId}
            table="user_application_docs"
            category="completion_report"
            uploadedBy={uploadedBy}
            maxFiles={1}
            label=""
            compact
            onUploaded={refresh}
          />
        ) : <LockedBox />}
      </DocSlot>

      {/* Optional extra / supporting documents (completion_other, 0137 — before
          that they were saved as the application's "other"). NEVER part of the
          required set, so they can't affect the n/5 count. Locked and empty → hidden. */}
      {(canEdit(COMPLETION_OTHER.category) || byCat(COMPLETION_OTHER.category)) && (
        <div>
          <SlotTitle title={`${COMPLETION_OTHER.label} (optional)`} />
          <FileUpload
            applicationId={applicationId}
            table="user_application_docs"
            category={COMPLETION_OTHER.category}
            uploadedBy={uploadedBy}
            maxFiles={10}
            label=""
            compact
            slot
            readOnly={!canEdit(COMPLETION_OTHER.category)}
            onUploaded={refresh}
          />
        </div>
      )}

      {/* Legacy single plant photo from the earlier build — read-only. */}
      {legacyPlant && (
        <DocSlot title="Plant photo (legacy)" doc={legacyPlant} onOpen={open}>
          <span />
        </DocSlot>
      )}
      </div>
      </>
      )}
    </div>
  );
}

// A locked, empty slot (the team removed a sent document): same size, nothing to do.
function LockedBox() {
  return (
    <div className={`${UPLOAD_BOX_COMPACT} grid place-items-center rounded-input border border-dashed border-cc-line text-cc-muted`} aria-label="Locked">
      {I.lock}
    </div>
  );
}

function SlotTitle({ title }: { title: string }) {
  return <p className="text-[13px] font-semibold text-cc-ink mb-1.5 truncate" title={title}>{title}</p>;
}

// Shows the existing upload (View, Download, Remove) when present, otherwise the
// uploader — both in the same compact box height, so the grid stays level.
function DocSlot({
  title, doc, onOpen, onRemove, children,
}: {
  title: string;
  doc: DocRow | null;
  onOpen: (id: string) => void;
  onRemove?: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <SlotTitle title={title} />
      {doc ? (
        <div className={`${UPLOAD_BOX_COMPACT} flex items-center justify-between gap-3 px-3 bg-cc-row-hover border border-cc-line-soft rounded-input`}>
          <span className="text-[13px] text-cc-ink truncate">{doc.file_name || "Uploaded"}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpen(doc.id)}
              title="View document" aria-label="View document"
              className="text-cc-blue hover:text-[#144d84]"
            >
              {I.eye}
            </button>
            <button
              type="button"
              onClick={() => void downloadDocument(doc.id)}
              title="Download" aria-label="Download"
              className="text-cc-blue hover:text-[#144d84]"
            >
              {I.download}
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(doc.id)}
                title="Remove document" aria-label="Remove document"
                className="text-red-600 hover:text-red-700"
              >
                {I.trash}
              </button>
            )}
          </div>
        </div>
      ) : children}
    </div>
  );
}
