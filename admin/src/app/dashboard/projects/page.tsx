"use client";

// Projects — the company's confirmed jobs and the stage each is at (epc_projects,
// 0128): Live / Completed tabs (13/12/2026), filter by stage, search, add / open one.
// A project opens full window: its stages, days in the current stage, site photos,
// money, documents, invoices, details and every stage move. Site staff see only
// the projects given to them and change only the stage, photos and notes.
//   Every other EPC: the stages by payment mode (the loan stage only for loan /
//   part-loan jobs); Installation done needs 2 site photos.
//   Flow v3 (Sustera, 0164): one fixed ladder walked one stage at a time, each left
//   only with its uploads (StageFlow); the details it came with (from the
//   customer's quotation) show as a summary with "Edit".
//   Its notes (0169): Enter saves a note at once; every note is kept under the box (NotesBox), read with the stage moves.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NAVY, SectionGate } from "@/components/partner/PartnerShell";
import ProjectMoney from "@/components/partner/ProjectMoney";
import ProjectDocuments from "@/components/partner/ProjectDocuments";
import ProjectInvoices from "@/components/partner/ProjectInvoices";
import NotesBox from "@/components/partner/NotesBox";
import { FilterTabs, ListCard, ListToolbar, SearchBox, LIST_BTN, LIST_HEAD_ROW, LIST_ROW, LIST_THEAD } from "@/components/partner/ListKit";
import Modal, { FULL_PANEL, OVERLAY } from "@/components/ui/Modal";
import { input, decimal, digits, downloadQuotation, Field } from "@/components/quotation/form-kit";
import SearchableSelect from "@/components/quotation/SearchableSelect";
import { DISCOMS } from "@/lib/quotation-brands";
import { fetchQuoteTemplate, isFlowV3 } from "@/lib/quotation-template";
import { customerDocBody, fetchCustomerRecord, type CustomerDoc } from "@/lib/customer-quotes";
import { downloadQuotePdf } from "@/lib/quotes";
import { getBusiness } from "@/lib/auth";
import { canManageOrg, canRemoveAny, canWork, hasModule, isSiteStaff, portalV2, seesAll } from "@/lib/epc-roles";
import { fetchMembers, type MemberRow } from "@/lib/members";
import { fmtDate } from "@/lib/dates";
import { noteLines, type NoteEntry } from "@/lib/notes-log";
import { fmtRupees } from "@/lib/money";
import { MOBILE_RE } from "@/lib/validators";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import {
  addVaultDoc, fetchVault, keepVault, removeVaultDoc, withPhotos, type PhotoKind, type ProjectDocCategory, type VaultFile,
} from "@/lib/project-docs";
import {
  fetchProjects, fetchHistory, saveProject, saveSiteFields, addProjectNote, MoneyNotSaved, setStage, deleteProject, fetchPhotos, addPhoto, removePhoto,
  stagesOf, needsPhotos, daysInStage, phaseOf, projectName, stageLabel, PROJECT_STAGES, STAGES_V3, STAGE_LABEL, PAYMENT_MODES, PAYMENT_LABEL, PHOTOS_NEEDED,
  type ProjectRow, type ProjectStage, type ProjectPhase, type PaymentMode, type Photo, type StageMove,
} from "@/lib/projects";
import StageFlow from "./_parts/StageFlow";

type Filter = "all" | ProjectStage;
const PHASES: [ProjectPhase, string][] = [["live", "Live"], ["completed", "Completed"]];
const STAGE_PILL = (s: ProjectStage, v3: boolean) =>
  s === "closed" ? "bg-grey-chip text-[#475569]" : s === "commissioned" ? "bg-cc-tint text-cc-green"
  : !v3 && needsPhotos(s) ? "bg-[#efedff] text-[#5b3fc4]" : "bg-navy-tint text-navy";
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export default function ProjectsPage() {
  return <SectionGate section="projects"><Projects /></SectionGate>;
}

function Projects() {
  const router = useRouter();
  const me = getBusiness();
  const v2 = portalV2(me), site = isSiteStaff(me);
  const work = canWork(me), assign = canManageOrg(me);
  const [rows, setRows] = useState<ProjectRow[] | null>(null);
  const [v3, setV3] = useState(false); // flow v3 (Sustera) — from the quotation template (a cached read)
  const [failed, setFailed] = useState(false);
  const [phase, setPhase] = useState<ProjectPhase>("live");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [discom, setDiscom] = useState(""); // "" = every DISCOM
  const [open, setOpen] = useState<ProjectRow | "new" | null>(null);
  const [crew, setCrew] = useState<MemberRow[]>([]); // Site staff to give a project to

  useEffect(() => { if (!v2) router.replace("/dashboard"); }, [v2, router]);
  useEffect(() => {
    Promise.all([fetchProjects(), fetchQuoteTemplate().catch(() => null)]).then(([r, tpl]) => {
      const flow = isFlowV3(tpl);
      setV3(flow);
      setRows(r);
      // ?open=<id> — a project just made from a lead (or a dashboard row); ?stage=<stage> — a dashboard tile.
      const u = new URLSearchParams(window.location.search);
      const id = u.get("open"), stage = u.get("stage") as ProjectStage | null;
      const hit = id && r.find((p) => p.id === id);
      if (hit) { setOpen(hit); setPhase(phaseOf(hit.stage)); }
      if (stage && (flow ? STAGES_V3 : PROJECT_STAGES).includes(stage)) { setPhase(phaseOf(stage)); setFilter(stage); }
    }, () => setFailed(true));
  }, []);
  useEffect(() => {
    if (open && assign && !crew.length) fetchMembers().then((m) => setCrew(m.filter((x) => x.active && x.member_role === "SITE")), () => {});
  }, [open, assign, crew.length]);

  // The DISCOMs on this EPC's projects, for the filter; the filter narrows the tabs' counts too.
  const discoms = useMemo(() => Array.from(new Set((rows ?? []).map((r) => r.discom).filter((d): d is string => !!d))).sort(), [rows]);
  const dis = discom && discoms.includes(discom) ? discom : ""; // its last project changed or deleted → all
  const pool = useMemo(() => (rows ?? []).filter((r) => !dis || r.discom === dis), [rows, dis]);
  const inPhase = useMemo(() => pool.filter((r) => phaseOf(r.stage) === phase), [pool, phase]);
  const count = (f: Filter) => inPhase.filter((r) => f === "all" || r.stage === f).length;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return inPhase.filter((r) => (filter === "all" || r.stage === filter)
      && (!s || [r.customer_name, r.mobile, r.k_number, r.discom, r.city].some((v) => String(v ?? "").toLowerCase().includes(s))));
  }, [inPhase, filter, q]);
  const seeCrew = seesAll(me) && !site;
  const ladder = v3 ? STAGES_V3 : PROJECT_STAGES;

  const replace = (r: ProjectRow) => setRows((all) => (all ?? []).map((x) => (x.id === r.id ? r : x)));
  // The project opened from ?open=<id> is closed → out of the address, so Back doesn't reopen it.
  const dropOpen = () => {
    const u = new URLSearchParams(window.location.search);
    if (!u.has("open")) return;
    u.delete("open");
    const s = u.toString();
    window.history.replaceState(null, "", `/dashboard/projects${s ? `?${s}` : ""}`);
  };

  return (
    <div>
      <ListToolbar left={<>
        <div className="inline-flex p-1 rounded-xl bg-white border border-line">
          {PHASES.map(([k, label]) => (
            <button key={k} type="button" onClick={() => { setPhase(k); setFilter("all"); }} aria-pressed={phase === k}
              className={["px-5 py-2 rounded-lg text-[14px] font-semibold", phase === k ? "text-white" : "text-text-mid hover:text-text"].join(" ")}
              style={phase === k ? { background: NAVY } : undefined}>
              {label} <span className="opacity-70">{pool.filter((r) => phaseOf(r.stage) === k).length}</span>
            </button>
          ))}
        </div>
        <select value={dis} onChange={(e) => setDiscom(e.target.value)} aria-label="DISCOM"
          className="h-11 max-w-[200px] px-3.5 rounded-xl bg-white border border-line text-[14px] text-text outline-none focus:border-navy focus:ring-2 focus:ring-navy/15">
          <option value="">All DISCOMs</option>
          {discoms.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </>}>
        <SearchBox q={q} onQ={setQ} placeholder="Search name, mobile, K No., city" />
        {work && (
          <button type="button" onClick={() => setOpen("new")} className={LIST_BTN} style={{ background: NAVY }}>
            + New project
          </button>
        )}
      </ListToolbar>

      {failed ? (
        <p className="text-[13px] text-red-600">Couldn&apos;t load your projects. Please refresh.</p>
      ) : !rows ? (
        <p className="text-[13px] text-text-muted">Loading…</p>
      ) : (
        <ListCard tabs={<FilterTabs label="Stage" active={filter} onPick={setFilter}
          tabs={(["all", ...ladder.filter((s) => phaseOf(s) === phase)] as Filter[]).map((k) => ({ key: k, label: k === "all" ? "All" : stageLabel(k, v3), count: count(k) }))} />}>
            <table className="w-full text-[13.5px] min-w-[1060px]">
              <thead className={LIST_THEAD}>
                <tr className={LIST_HEAD_ROW}>
                  <th className="pl-5 pr-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold">K No.</th>
                  <th className="px-4 py-3 font-semibold">DISCOM</th>
                  <th className="px-4 py-3 font-semibold">City</th>
                  <th className="px-4 py-3 font-semibold text-right">Size</th>
                  {!site && <th className="px-4 py-3 font-semibold text-right">Project cost</th>}
                  <th className="px-4 py-3 font-semibold">Payment</th>
                  <th className="px-4 py-3 font-semibold">Stage</th>
                  <th className="px-4 py-3 font-semibold">In stage</th>
                  {seeCrew && <th className="pl-4 pr-5 py-3 font-semibold">Site staff</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} onClick={() => setOpen(r)} className={LIST_ROW}>
                    <td className="pl-5 pr-4 py-3.5">
                      <div className="font-semibold text-text">{r.customer_name || "—"}</div>
                      {r.mobile && <div className="text-[12px] text-text-muted mt-0.5">+91 {r.mobile}</div>}
                    </td>
                    <td className="px-4 py-3.5 text-text-mid whitespace-nowrap tabular-nums">{r.k_number || "—"}</td>
                    <td className="px-4 py-3.5 text-text-mid whitespace-nowrap">{r.discom || "—"}</td>
                    <td className="px-4 py-3.5 text-text-mid">{r.city || "—"}</td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">{r.kw ? `${+Number(r.kw).toFixed(2)} kW` : "—"}</td>
                    {!site && <td className="px-4 py-3.5 text-right whitespace-nowrap font-semibold text-cc-ink">{r.project_cost ? fmtRupees(r.project_cost) : "—"}</td>}
                    <td className="px-4 py-3.5 text-text-mid whitespace-nowrap">{PAYMENT_LABEL[r.payment_mode]}</td>
                    <td className="px-4 py-3.5"><span className={`px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap ${STAGE_PILL(r.stage, v3)}`}>{stageLabel(r.stage, v3)}</span></td>
                    <td className="px-4 py-3.5 text-text-mid whitespace-nowrap">{r.stage === "closed" ? "—" : days(daysInStage(r.stage_at))}</td>
                    {seeCrew && <td className="pl-4 pr-5 py-3.5 text-text-mid whitespace-nowrap">{r.site?.name || "—"}</td>}
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr><td colSpan={10} className="px-5 py-14 text-center text-[13px] text-text-muted">No projects.</td></tr>
                )}
              </tbody>
            </table>
        </ListCard>
      )}

      {open && rows && (
        <ProjectEditor project={open === "new" ? null : open} v3={v3} discoms={discoms} crew={crew} assign={assign} site={site}
          canEdit={work} canDelete={canRemoveAny(me)} loans={hasModule(me, "loans")} quotes={hasModule(me, "quotes")} onGo={(href) => router.push(href)}
          onSaved={(r, isNew) => { if (isNew) setRows([r, ...rows]); else replace(r); setOpen(r); }}
          // Flow v3: a note saved with Enter (0169): only its latest note changes (a stage move may land first).
          onNoted={(id, notes) => {
            setRows((all) => (all ? all.map((x) => (x.id === id ? { ...x, notes } : x)) : all));
            setOpen((o) => (o && o !== "new" && o.id === id ? { ...o, notes } : o));
          }}
          onDeleted={(id) => { setRows(rows.filter((x) => x.id !== id)); setOpen(null); dropOpen(); }}
          onClose={() => { setOpen(null); dropOpen(); }} />
      )}
    </div>
  );
}

type Draft = {
  customer_name: string; mobile: string; k_number: string; discom: string; city: string; kw: string; project_cost: string;
  payment_mode: PaymentMode; site_member_id: string; notes: string; design_url: string;
};
// The details that come with a project (flow v3: a summary once known), in order; [field label, summary label].
type DetailKey = "customer_name" | "mobile" | "k_number" | "discom" | "city" | "kw" | "project_cost";
const DETAIL: [DetailKey, string, string][] = [
  ["customer_name", "Customer name", "Customer name"], ["mobile", "Mobile", "Mobile"], ["k_number", "K No.", "K No."],
  ["discom", "DISCOM", "DISCOM"], ["city", "City", "City"], ["kw", "System size (kW)", "System size"], ["project_cost", "Project cost ₹", "Project cost"],
];
/** A detail as the summary shows it ("" = not known yet). */
function detailText(p: ProjectRow, k: DetailKey): string {
  if (k === "mobile") return p.mobile ? `+91 ${p.mobile}` : "";
  if (k === "kw") return p.kw ? `${+Number(p.kw).toFixed(2)} kW` : "";
  if (k === "project_cost") return p.project_cost ? fmtRupees(p.project_cost) : "";
  return p[k]?.trim() ?? "";
}

function ProjectEditor({ project, v3, discoms, crew, assign, site, canEdit, canDelete, loans, quotes, onGo, onSaved, onNoted, onDeleted, onClose }: {
  project: ProjectRow | null; v3: boolean; discoms: string[]; crew: MemberRow[]; assign: boolean; site: boolean;
  canEdit: boolean;   // details (Owner / Admin / Sales)
  canDelete: boolean; // Owner / Admin
  loans: boolean;     // "Open loan" (the Loans feature)
  quotes: boolean;    // the customer's quotation documents (the Quotations feature)
  onGo: (href: string) => void;
  onSaved: (r: ProjectRow, isNew: boolean) => void; onDeleted: (id: string) => void; onClose: () => void;
  onNoted: (id: string, notes: string | null) => void; // flow v3: a note saved with Enter (its latest note)
}) {
  const p = project;
  const [d, setD] = useState<Draft>(() => ({
    customer_name: p?.customer_name ?? "", mobile: p?.mobile ?? "", k_number: p?.k_number ?? "", discom: p?.discom ?? "", city: p?.city ?? "",
    kw: p?.kw != null ? String(p.kw) : "", project_cost: p?.project_cost != null ? String(p.project_cost) : "",
    payment_mode: p?.payment_mode ?? "cash", site_member_id: p?.site_member_id ?? "",
    notes: v3 ? "" : p?.notes ?? "", // flow v3: the box for a new note
    design_url: p?.design_url ?? "",
  }));
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [photosFailed, setPhotosFailed] = useState(false);
  const [vault, setVault] = useState<VaultFile[] | null>(null); // the document vault (ProjectDocuments + the stage slots)
  const [vaultFailed, setVaultFailed] = useState(false);
  const [history, setHistory] = useState<StageMove[]>([]);
  const [noteLog, setNoteLog] = useState<NoteEntry[] | null | undefined>(undefined); // flow v3's notes (0169); undefined = not read yet
  const [editing, setEditing] = useState(false); // flow v3: the known details as fields
  const [busy, setBusy] = useState<string | null>(null); // what is saving: "save" | "move" | "photo:<kind>" | "doc:<category>" | "dl:<doc>" | …
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const work = canEdit || site; // may move the stage, add photos and documents, write notes
  const working = busy !== null;
  const id = p?.id;

  // One read each when it opens: photos, documents (the vault), stage moves.
  useEffect(() => {
    if (!id) return;
    fetchPhotos(id).then(setPhotos, () => setPhotosFailed(true));
    fetchVault(id).then(setVault, () => setVaultFailed(true));
    // A note saved before this read answers already brought the newer notes.
    void fetchHistory(id).then((h) => { setHistory(h.moves); setNoteLog((n) => (n === undefined ? h.notes : n)); });
  }, [id]);
  // The tab's copy of the vault follows every change made here.
  useEffect(() => { if (id && vault) keepVault(id, vault); }, [id, vault]);
  const changeVault = (change: (files: VaultFile[]) => VaultFile[]) => setVault((all) => (all ? change(all) : all));

  const stages = stagesOf(v3, p?.payment_mode ?? d.payment_mode);
  const at = p ? stages.indexOf(p.stage) : -1;
  const next = p && at >= 0 && at < stages.length - 1 ? stages[at + 1] : null;
  const label = (s: ProjectStage) => stageLabel(s, v3);

  async function run(key: string, fn: () => Promise<void>): Promise<boolean> {
    setBusy(key); setError(null);
    try { await fn(); return true; } catch (e) { setError((e as Error).message || "Something went wrong."); return false; } finally { setBusy(null); }
  }

  // Flow v3 adds the box's note (`note`, else what is typed) with the save, in the same request (0169).
  // The box keeps anything typed while it saved.
  const tookNote = (r: ProjectRow, sent: string) => {
    if (r.notes_log === undefined) return;
    setNoteLog(r.notes_log);
    setD((x) => (x.notes.trim() === sent ? { ...x, notes: "" } : x));
  };
  // Resolves true once the project and its note are saved (its money may still have failed: the footer says so).
  const save = async (note: string = d.notes): Promise<boolean> => {
    let wrote = false;
    const ok = await run("save", async () => {
      const sent = v3 ? note.trim() : "";
      const add = sent ? { note_add: sent } : {};
      if (site && p) {
        const r = await saveSiteFields(p.id, v3 ? { ...add, design_url: d.design_url } : { notes: d.notes });
        tookNote(r, sent); onSaved(r, false); notify.success(v3 ? "Project saved" : "Notes saved"); return;
      }
      if (d.mobile && !MOBILE_RE.test(d.mobile)) throw new Error("Enter a valid 10-digit mobile.");
      const saved = await saveProject(p?.id ?? null, {
        customer_name: d.customer_name || null, mobile: d.mobile || null, k_number: d.k_number || null, discom: d.discom || null, city: d.city || null,
        kw: d.kw ? Number(d.kw) : null, project_cost: d.project_cost ? Number(d.project_cost) : null,
        payment_mode: d.payment_mode, ...(v3 ? add : { notes: d.notes || null }),
        site_member_id: assign ? d.site_member_id || null : p?.site_member_id ?? null,
        ...(v3 && p ? { design_url: d.design_url } : {}),
      }, p).catch((e: unknown) => {
        // The project and its note are saved, its money isn't: the window holds the project, so a retry updates it.
        if (e instanceof MoneyNotSaved) { wrote = true; tookNote(e.saved, sent); onSaved(e.saved, !p); }
        throw e;
      });
      tookNote(saved, sent);
      onSaved(saved, !p);
      setEditing(false);
      notify.success(p ? "Project saved" : "Project added");
    });
    return ok || wrote;
  };

  // Flow v3: Enter in Notes (0169): the note alone, straight away (a new project: saved with it).
  // Not while the window's Save runs: it is already adding what is in the box.
  const addNote = async (text: string): Promise<boolean> => {
    if (busy === "save") return false;
    if (!p) return save(text);
    const r = await addProjectNote(p.id, text);
    setNoteLog(r.notes_log);
    onNoted(p.id, r.notes);
    return true;
  };

  // A stage move: the history gets it here (no re-read); leaving Design takes the typed link along.
  const move = (s: ProjectStage) => run("move", async () => {
    if (!p) return;
    const link = v3 && p.stage === "design" && d.design_url.trim() !== (p.design_url ?? "") ? { design_url: d.design_url } : {};
    const saved = await setStage(p.id, s, link);
    onSaved(saved, false);
    setHistory((h) => [...h, { stage: saved.stage, at: saved.stage_at, by: getBusiness()?.member?.id ?? null }]);
    notify.success(`Project moved to ${label(s)}`);
  });

  // Photos and documents: the vault's list follows, so Documents shows them straight away.
  const photosChanged = (list: Photo[]) => { setPhotos(list); setPhotosFailed(false); changeVault((all) => withPhotos(all, list)); };
  const upload = (f: File, kind?: PhotoKind) => run(`photo:${kind ?? "site"}`, async () => {
    if (p) { photosChanged(await addPhoto(p.id, f, kind)); notify.success("Photo saved"); }
  });
  const unphoto = async (path: string) => {
    if (!p || !(await askConfirm("Delete this photo? This can't be undone.", { danger: true }))) return;
    void run("photo", async () => photosChanged(await removePhoto(p.id, path)));
  };
  const addDoc = (f: File, category: ProjectDocCategory) => run(`doc:${category}`, async () => {
    if (!p) return;
    const added = await addVaultDoc(p.id, category, f);
    changeVault((all) => [...all, added]);
    notify.success(`${f.name} saved`);
  });
  const removeDoc = async (f: VaultFile) => {
    const docId = f.id;
    if (!docId || !(await askConfirm(`Delete ${f.name}? This can't be undone.`, { danger: true }))) return;
    void run("doc", async () => { await removeVaultDoc(docId); changeVault((all) => all.filter((x) => x.id !== docId)); });
  };
  // The customer's quotation documents, read only when one is downloaded (a Simple quotation: its own PDF).
  const download = (doc: CustomerDoc) => run(`dl:${doc}`, async () => {
    if (!p?.customer_quotation_id) return;
    const record = await fetchCustomerRecord(p.customer_quotation_id);
    if (doc === "quotation" && record.epc_quote_id) await downloadQuotePdf(record.epc_quote_id);
    else await downloadQuotation(customerDocBody(record, doc));
  });
  const remove = async () => {
    if (!p || !(await askConfirm(`Delete the project ${projectName(p)}? This can't be undone.`, { danger: true }))) return;
    void run("delete", async () => { await deleteProject(p.id); onDeleted(p.id); notify.success("Project deleted"); });
  };

  // ── Details ──
  const keys = DETAIL.filter(([k]) => k !== "project_cost" || !site);
  const known = (k: DetailKey) => !!p && detailText(p, k) !== "";
  const control = (k: DetailKey) => {
    switch (k) {
      case "mobile": return <input className={input} inputMode="numeric" value={d.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" />;
      case "k_number": return <input className={input} value={d.k_number} maxLength={30} onChange={(e) => set("k_number", e.target.value)} />;
      case "discom": return (
        <SearchableSelect label="" value={d.discom} onChange={(v) => set("discom", v)} clearable triggerClass={input}
          options={Array.from(new Set([d.discom, ...discoms, ...DISCOMS].filter(Boolean)))} />
      );
      case "kw": return <input className={input} inputMode="decimal" value={d.kw} onChange={(e) => set("kw", decimal(e.target.value))} />;
      case "project_cost": return <input className={input} inputMode="decimal" value={d.project_cost} onChange={(e) => set("project_cost", decimal(e.target.value))} />;
      default: return <input className={input} value={d[k]} onChange={(e) => set(k, e.target.value)} />;
    }
  };
  const paymentSelect = (
    <select className={input} value={d.payment_mode} onChange={(e) => set("payment_mode", e.target.value as PaymentMode)}>
      {PAYMENT_MODES.map((m) => <option key={m} value={m}>{PAYMENT_LABEL[m]}</option>)}
    </select>
  );
  const crewSelect = (
    <select className={input} value={d.site_member_id} onChange={(e) => set("site_member_id", e.target.value)}>
      <option value="">—</option>
      {crew.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      {p?.site_member_id && p.site && !crew.some((m) => m.id === p.site_member_id) && <option value={p.site_member_id}>{p.site.name}</option>}
    </select>
  );
  // Flow v3: what is known shows as a summary (fields again with "Edit"); blank ones are fields for whoever may edit.
  const asField = (k: DetailKey) => canEdit && (editing || !known(k));
  const crewKnown = !!p?.site_member_id && !editing;
  const summary: [string, string][] = !p ? [] : [
    ...keys.filter(([k]) => known(k) && !asField(k)).map(([k, , short]): [string, string] => [short, detailText(p, k)]),
    ...(!canEdit ? [["Mode of payment", PAYMENT_LABEL[p.payment_mode]] as [string, string]] : []),
    ...(assign && crewKnown ? [["Site staff", p.site?.name ?? "—"] as [string, string]] : []),
  ];

  const details = v3 ? (
    <fieldset disabled={working} className="grid sm:grid-cols-2 gap-3">
      {summary.length > 0 && (
        <dl className="sm:col-span-2 rounded-xl border border-line divide-y divide-line">
          {summary.map(([l, v]) => (
            <div key={l} className="flex items-baseline justify-between gap-3 px-3.5 py-2 text-[13px]">
              <dt className="text-text-muted">{l}</dt>
              <dd className="font-medium text-text text-right break-words min-w-0">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {keys.filter(([k]) => asField(k)).map(([k, l]) => <Field key={k} l={l}>{control(k)}</Field>)}
      {canEdit && <Field l="Mode of payment">{paymentSelect}</Field>}
      {assign && !crewKnown && <Field l="Site staff">{crewSelect}</Field>}
    </fieldset>
  ) : (
    <fieldset disabled={working} className="grid sm:grid-cols-2 gap-3">
      <fieldset disabled={!canEdit} className="contents">
        {keys.map(([k, l]) => <Field key={k} l={l}>{control(k)}</Field>)}
        <Field l="Payment">{paymentSelect}</Field>
        {assign && <Field l="Site staff">{crewSelect}</Field>}
      </fieldset>
      <div className="sm:col-span-2">
        <Field l="Notes"><textarea className={input + " min-h-[70px]"} value={d.notes} disabled={!work} onChange={(e) => set("notes", e.target.value)} /></Field>
      </div>
    </fieldset>
  );

  return (
    <Modal onClose={onClose} closeOnBackdrop="mousedown" busy={working} overlayClassName={OVERLAY.full} className={FULL_PANEL + " flex flex-col"} aria-labelledby={titleId}>
      <div className="sticky top-0 z-10 bg-white border-b border-line px-4 sm:px-6 py-3 flex items-center gap-3">
        <div id={titleId} className="text-[17px] font-display font-bold text-cc-ink truncate min-w-0">{p ? projectName(p) : "New project"}</div>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          {p?.application_id && loans && (
            <button type="button" onClick={() => onGo(`/dashboard/${p.application_id}?from=projects`)} className="text-[13px] font-semibold text-navy hover:underline">Open loan</button>
          )}
          <button type="button" onClick={onClose} disabled={working} aria-label="Close"
            className="w-9 h-9 -mr-2 rounded-full grid place-items-center text-[24px] leading-none text-text-mid hover:bg-bg-soft disabled:opacity-60">×</button>
        </div>
      </div>

      <div className={p ? "flex-1 w-full px-4 sm:px-6 py-5 grid gap-x-8 gap-y-2 items-start lg:grid-cols-[minmax(0,1fr)_400px] lg:grid-rows-[auto_1fr]"
        : "flex-1 w-full max-w-[760px] mx-auto px-4 sm:px-6 py-5"}>
        {/* Stages */}
        {p && (
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            {v3 ? (
              <StageFlow project={p} photos={photos} photosFailed={photosFailed} vault={vault} vaultFailed={vaultFailed} designUrl={d.design_url} onDesignUrl={(v) => set("design_url", v)}
                work={work} quotes={quotes} busy={busy} onAddPhoto={(f, kind) => void upload(f, kind)} onRemovePhoto={(path) => void unphoto(path)}
                onAddDoc={(f, c) => void addDoc(f, c)} onRemoveDoc={(f) => void removeDoc(f)} onMove={(s) => void move(s)} onDownload={(doc) => void download(doc)} />
            ) : (
              <>
                <div className="mb-5">
                  <div className="flex flex-wrap gap-1.5">
                    {stages.map((s, i) => (
                      <span key={s} className={["px-2.5 py-1 rounded-full text-[12px] font-semibold border",
                        i < at ? "bg-cc-tint text-cc-green border-transparent" : i === at ? "text-white border-transparent" : "bg-white text-text-muted border-line"].join(" ")}
                        style={i === at ? { background: NAVY } : undefined}>
                        {i < at ? "✓ " : ""}{STAGE_LABEL[s]}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 flex-wrap mt-3 text-[13px]">
                    <span className="text-text-mid">{p.stage === "closed" ? STAGE_LABEL.closed : `${STAGE_LABEL[p.stage]} · ${days(daysInStage(p.stage_at))}`}</span>
                    {work && next && (
                      <button type="button" onClick={() => void move(next)} disabled={working}
                        className="px-3.5 py-1.5 rounded-xl text-white text-[13px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
                        Move to {STAGE_LABEL[next]}
                      </button>
                    )}
                    {work && (
                      <select className={input + " max-w-[220px]"} value={p.stage} disabled={working} onChange={(e) => void move(e.target.value as ProjectStage)}>
                        {stages.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                      </select>
                    )}
                  </div>
                </div>

                {/* Site photos */}
                <div className="mb-5">
                  <div className="text-[12.5px] font-medium text-text-mid mb-2">Site photos {photos ? `${photos.length}/${PHOTOS_NEEDED}` : ""}</div>
                  <div className="flex flex-wrap gap-2">
                    {(photos ?? []).map((ph) => (
                      <div key={ph.path} className="relative w-24 h-24 rounded-xl overflow-hidden border border-line bg-bg-soft">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <a href={ph.url} target="_blank" rel="noreferrer"><img src={ph.url} alt="" className="w-full h-full object-cover" /></a>
                        {work && (
                          <button type="button" onClick={() => void unphoto(ph.path)} disabled={working} aria-label="Delete photo"
                            className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/90 text-red-600 text-[13px] font-bold grid place-items-center">×</button>
                        )}
                      </div>
                    ))}
                    {work && (
                      <button type="button" onClick={() => fileRef.current?.click()} disabled={working} aria-label="Add photo"
                        className="w-24 h-24 rounded-xl border-2 border-dashed border-line text-text-muted text-[22px] grid place-items-center hover:border-navy hover:text-navy disabled:opacity-60">+</button>
                    )}
                    <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Details, then the stage moves */}
        <div className="min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-2 mb-6">
          {p && (
            <div className="flex items-center justify-between gap-3 mb-2">
              <h3 className="text-[12.5px] font-medium text-text-mid">Details</h3>
              {v3 && canEdit && !editing && (keys.some(([k]) => known(k)) || (assign && crewKnown)) && (
                <button type="button" onClick={() => setEditing(true)} className="text-[13px] font-semibold text-navy hover:underline">Edit</button>
              )}
            </div>
          )}
          {details}
          {v3 && (
            <NotesBox className="mt-3" lines={noteLog === undefined ? [] : noteLines(noteLog, p?.notes)} value={d.notes}
              onChange={(v) => set("notes", v)} onSave={addNote} readOnly={!work} />
          )}
          {history.length > 0 && (
            <div className="mt-5">
              <div className="text-[12.5px] font-medium text-text-mid mb-1.5">History</div>
              <div className="flex flex-col gap-1 text-[13px]">
                {[...history].reverse().map((h, i) => (
                  <div key={i} className="flex justify-between gap-3"><span className="text-text">{label(h.stage)}</span><span className="text-text-muted">{fmtDate(h.at)}</span></div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Money, documents, invoices (Site staff: documents only) */}
        {p && (
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            {!site && <ProjectMoney project={p} canEdit={canEdit} onChanged={(r) => onSaved(r, false)} />}
            <ProjectDocuments project={p} canUpload={work} files={vault} failed={vaultFailed} onFiles={changeVault} />
            {!site && <ProjectInvoices project={p} canIssue={canEdit} />}
          </div>
        )}
      </div>

      <div className="sticky bottom-0 z-10 bg-white border-t border-line px-4 sm:px-6 py-3">
        {error && <p className="text-[13px] text-red-600 mb-2">{error}</p>}
        <div className="flex items-center gap-2">
          {canDelete && p && (
            <button type="button" onClick={() => void remove()} disabled={working} className="px-3 py-2 rounded-xl text-[13.5px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60">Delete</button>
          )}
          <button type="button" onClick={onClose} disabled={working} className="ml-auto px-4 py-2.5 rounded-xl text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft disabled:opacity-60">{work ? "Cancel" : "Close"}</button>
          {work && (
            <button type="button" onClick={() => void save()} disabled={working} className="px-5 py-2.5 rounded-xl text-white text-[13.5px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
              {busy === "save" ? "Saving…" : "Save"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
