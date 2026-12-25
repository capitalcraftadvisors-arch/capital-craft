"use client";

// Flow v3's stage work in the project window (Sustera, 0164): the 7 stages as a
// stepper, then what the current stage needs as upload slots, then one "Move to
// <next stage>", ready once the slots are filled (the database checks the same
// rules). It shows what the window already holds (its photos and its document
// list) and hands every action back to it: no read of its own. Net metering shows
// the Commissioned slots, as they are what moving on needs; Commissioned shows
// them done. A project still at Loan in process moves onto the ladder at Quote won.
// It sits in the window's Stages card (components/partner/RecordWindow): the
// stepper on top, this stage under it filling the rest.

import { RECORD_PRIMARY } from "@/components/partner/RecordWindow";
import { input } from "@/components/quotation/form-kit";
import { DOC_ACCEPT, photoKindOf, type PhotoKind, type ProjectDocCategory, type VaultFile } from "@/lib/project-docs";
import { daysInStage, stageLabel, stillNeeded, STAGES_V3, type Photo, type ProjectRow, type ProjectStage } from "@/lib/projects";
import type { CustomerDoc } from "@/lib/customer-quotes";

type Slot =
  | { photo: PhotoKind; label: string; many?: boolean }
  | { doc: ProjectDocCategory; label: string; accept: string }
  | { link: string };
const COMMISSIONING: Slot[] = [
  { doc: "commissioning", label: "Commissioning document", accept: DOC_ACCEPT },
  { photo: "meter", label: "Customer with meter" },
];
/** What each stage asks for (what leaving it needs — lib/projects stillNeeded). */
const SLOTS: Partial<Record<ProjectStage, Slot[]>> = {
  site_survey: [{ photo: "site", label: "Site photos", many: true }],
  design: [{ doc: "design", label: "Design PDF", accept: "application/pdf" }, { link: "Design link" }],
  installation_done: [{ photo: "inverter", label: "Customer with inverter" }, { photo: "panel", label: "Customer with panel" }],
  net_metering_applied: COMMISSIONING,
  commissioned: COMMISSIONING,
};
/** An old stage's way onto the ladder (0164 lets it in): a loan waiting on its lender goes to Quote won, as the data step moves it. */
const LEGACY_NEXT: Partial<Record<ProjectStage, ProjectStage>> = { loan_in_process: "quote_won" };
const CUSTOMER_DOCS: [CustomerDoc, string][] = [["quotation", "Quotation"], ["pcr", "PCR"], ["agreement", "Customer agreement"]];
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const isLink = (v: string | null | undefined) => !!v && /^https?:\/\//i.test(v);

export default function StageFlow({
  project: p, photos, photosFailed, vault, vaultFailed, designUrl, onDesignUrl, work, quotes, busy,
  onAddPhoto, onRemovePhoto, onAddDoc, onRemoveDoc, onMove, onDownload,
}: {
  project: ProjectRow;
  photos: Photo[] | null; photosFailed: boolean; // what the window read (null = loading, or the read failed)
  vault: VaultFile[] | null; vaultFailed: boolean;
  designUrl: string; onDesignUrl: (v: string) => void;                      // the design link being typed (saved with the move)
  work: boolean;    // moves the stage and adds uploads (Site staff too)
  quotes: boolean;  // reads the customer's quotation (the Quotations feature)
  busy: string | null;
  onAddPhoto: (f: File, kind: PhotoKind) => void; onRemovePhoto: (path: string) => void;
  onAddDoc: (f: File, category: ProjectDocCategory) => void; onRemoveDoc: (f: VaultFile) => void;
  onMove: (next: ProjectStage) => void; onDownload: (doc: CustomerDoc) => void;
}) {
  const at = STAGES_V3.indexOf(p.stage);
  const next = at >= 0 ? STAGES_V3[at + 1] ?? null : LEGACY_NEXT[p.stage] ?? null;
  const edit = work && !!next; // Commissioned (and Closed) only shows its files
  // The move waits only on the reads this stage's slots use (a stage with none never waits).
  const slots = SLOTS[p.stage] ?? [];
  const usesPhotos = slots.some((s) => "photo" in s), usesDocs = slots.some((s) => "doc" in s);
  const failed = (usesPhotos && photosFailed) || (usesDocs && vaultFailed);
  const loaded = (!usesPhotos || !!photos) && (!usesDocs || !!vault);
  const missing = loaded
    ? stillNeeded(p.stage, { photos: (photos ?? []).map(photoKindOf), docs: (vault ?? []).flatMap((f) => (f.category ? [f.category] : [])), designUrl })
    : [];

  return (
    <div className="flex-1 flex flex-col gap-5">
      {/* Stepper */}
      <ol className="shrink-0 grid grid-cols-7" aria-label="Stages">
        {STAGES_V3.map((s, i) => {
          const now = i === at, done = i < at;
          return (
            <li key={s} aria-current={now ? "step" : undefined} className="relative flex flex-col items-center text-center px-0.5">
              {i > 0 && <span aria-hidden className={`absolute top-[17px] right-1/2 w-full h-0.5 ${i <= at ? "bg-cc-green" : "bg-line"}`} />}
              <span className={["relative w-9 h-9 rounded-full grid place-items-center text-[14px] font-bold",
                done ? "bg-cc-green text-white" : now ? "bg-navy-ink text-white ring-4 ring-navy-tint" : "bg-white border-2 border-line text-text-muted"].join(" ")}>
                {done ? "✓" : i + 1}
              </span>
              {/* Phones: the circles only (the panel below names the stage). */}
              <span className={`sr-only sm:not-sr-only sm:mt-2 text-[13px] leading-tight [overflow-wrap:anywhere] ${now ? "font-semibold text-navy-ink" : "text-text-muted"}`}>{stageLabel(s, true)}</span>
            </li>
          );
        })}
      </ol>

      {/* This stage */}
      <section className="flex-1 flex flex-col rounded-card border border-navy-line/70 bg-navy-soft/40 p-4 sm:p-5" aria-label="This stage">
        <div className="flex items-baseline justify-between gap-3 mb-4">
          <h3 className="font-display text-[19px] font-semibold text-navy-ink">{stageLabel(p.stage, true)}</h3>
          <span className="text-[13.5px] text-text-muted whitespace-nowrap">{days(daysInStage(p.stage_at))}</span>
        </div>

        {p.stage === "quote_won" && p.customer_quotation_id && quotes && (
          <div className="grid sm:grid-cols-3 gap-3">
            {CUSTOMER_DOCS.map(([doc, label]) => (
              <button key={doc} type="button" onClick={() => onDownload(doc)} disabled={!!busy}
                className="rounded-xl border border-line bg-white px-4 py-3.5 text-left shadow-sm hover:border-navy disabled:opacity-60">
                <div className="text-[15px] font-semibold text-text">{label}</div>
                <div className="text-[13.5px] font-semibold text-navy mt-1">{busy === `dl:${doc}` ? "Preparing…" : "Download"}</div>
              </button>
            ))}
          </div>
        )}

        {slots.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-3">
            {slots.map((slot) => {
              if ("link" in slot) {
                const saved = p.design_url;
                return (
                  <SlotCard key="link" label={slot.link} done={!!designUrl.trim()}>
                    <input className={input} type="url" inputMode="url" placeholder="https://" value={designUrl} disabled={!edit || !!busy}
                      onChange={(e) => onDesignUrl(e.target.value)} aria-label={slot.link} />
                    {isLink(saved) && (
                      <a href={saved!} target="_blank" rel="noreferrer" className="inline-block mt-2 text-[14px] font-semibold text-navy hover:underline">Open</a>
                    )}
                  </SlotCard>
                );
              }
              if ("photo" in slot) {
                const list = (photos ?? []).filter((ph) => photoKindOf(ph) === slot.photo);
                const key = `photo:${slot.photo}`;
                return (
                  <SlotCard key={key} label={slot.label} done={list.length > 0}>
                    {photosFailed ? <Failed what="photos" /> : !photos ? <Loading /> : (
                      <div className="flex flex-wrap gap-2">
                        {list.map((ph) => (
                          <div key={ph.path} className="relative w-28 h-28 rounded-xl overflow-hidden border border-line bg-bg-soft">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <a href={ph.url} target="_blank" rel="noreferrer"><img src={ph.url} alt={slot.label} className="w-full h-full object-cover" /></a>
                            {edit && (
                              <button type="button" onClick={() => onRemovePhoto(ph.path)} disabled={!!busy} aria-label="Delete photo"
                                className="absolute top-1 right-1 w-7 h-7 rounded-full bg-white/90 text-red-600 text-[15px] font-bold grid place-items-center">×</button>
                            )}
                          </div>
                        ))}
                        {!edit && !list.length && <None />}
                        {edit && (slot.many || !list.length) && (
                          <Pick accept="image/*" camera disabled={!!busy} label={`Add ${slot.label.toLowerCase()}`}
                            className="w-28 h-28 text-[24px]" onFile={(f) => onAddPhoto(f, slot.photo)}>
                            {busy === key ? "…" : "+"}
                          </Pick>
                        )}
                      </div>
                    )}
                  </SlotCard>
                );
              }
              const list = (vault ?? []).filter((f) => f.category === slot.doc);
              const key = `doc:${slot.doc}`;
              return (
                <SlotCard key={key} label={slot.label} done={list.length > 0}>
                  {vaultFailed ? <Failed what="documents" /> : !vault ? <Loading /> : (
                    <div className="flex flex-col gap-1.5">
                      {list.map((f) => (
                        <div key={f.id ?? f.name} className="flex items-center gap-3 text-[14.5px] min-w-0">
                          {f.url
                            ? <a href={f.url} target="_blank" rel="noreferrer" className="text-text hover:text-navy hover:underline truncate">{f.name}</a>
                            : <span className="text-text-muted truncate">{f.name}</span>}
                          {edit && f.deletable && f.id && (
                            <button type="button" onClick={() => onRemoveDoc(f)} disabled={!!busy}
                              className="ml-auto shrink-0 text-[13.5px] font-semibold text-red-600 hover:underline disabled:opacity-60">Delete</button>
                          )}
                        </div>
                      ))}
                      {!edit && !list.length && <None />}
                      {edit && !list.length && (
                        <Pick accept={slot.accept} disabled={!!busy} label={`Upload the ${slot.label.toLowerCase()}`}
                          className="h-14 text-[14.5px]" onFile={(f) => onAddDoc(f, slot.doc)}>
                          {busy === key ? "Uploading…" : "+ Upload"}
                        </Pick>
                      )}
                    </div>
                  )}
                </SlotCard>
              );
            })}
          </div>
        )}

        {work && next && (
          <div className="flex items-center gap-3 flex-wrap mt-auto pt-5">
            <button type="button" onClick={() => onMove(next)} disabled={!loaded || missing.length > 0 || !!busy} className={RECORD_PRIMARY + " disabled:opacity-50"}>
              {busy === "move" ? "Moving…" : `Move to ${stageLabel(next, true)}`}
            </button>
            {failed ? (
              <p className="text-[14px] text-text-mid">Reopen the project to try again.</p>
            ) : missing.length > 0 && (
              <p className="text-[14px] text-text-mid">Add {missing.join(" and ")} to {next === "commissioned" ? "finish" : "move on"}.</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function SlotCard({ label, done, children }: { label: string; done: boolean; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4 min-w-0 shadow-sm">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-[15px] font-semibold text-text">{label}</span>
        {done && <span className="ml-auto w-6 h-6 rounded-full bg-cc-green text-white text-[13px] font-bold grid place-items-center" aria-label="Done">✓</span>}
      </div>
      {children}
    </div>
  );
}

const Loading = () => <p className="text-[14px] text-text-muted">Loading…</p>;
const Failed = ({ what }: { what: string }) => <p className="text-[14px] text-red-600">Couldn&apos;t load the {what}.</p>;
const None = () => <span className="text-[14px] text-text-muted">—</span>;

/** A dashed box that opens the file picker (the input stays reachable by keyboard). */
function Pick({ accept, camera, disabled, label, className, onFile, children }: {
  accept: string; camera?: boolean; disabled: boolean; label: string; className: string; onFile: (f: File) => void; children: React.ReactNode;
}) {
  return (
    <label className={["rounded-xl border-2 border-dashed border-line text-text-muted font-semibold grid place-items-center focus-within:ring-2 focus-within:ring-navy/20",
      disabled ? "opacity-60" : "cursor-pointer hover:border-navy hover:text-navy", className].join(" ")}>
      <input type="file" accept={accept} capture={camera ? "environment" : undefined} disabled={disabled} className="sr-only" aria-label={label}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
      {children}
    </label>
  );
}
