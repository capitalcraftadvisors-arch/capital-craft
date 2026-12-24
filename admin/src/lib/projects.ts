// An EPC's projects (epc_projects, 0128) — Partner Portal v2. A project is a
// confirmed job: customer, size, cost, payment mode, the stage it is at and its
// site photos. RLS scopes the reads (Sales: the ones they made; Site staff: the
// ones given to them). The list is one narrow read (no history / photos) kept for
// a few minutes in the tab and dropped on every change.
//
// Flow v3 (Sustera, 0164): a project comes from a customer's 3 documents
// (customer_quotation_id), walks STAGES_V3 one stage at a time, and leaves a stage
// only with its uploads (stillNeeded — the database checks the same).
// Flow v3's notes (0169): every note is kept (notes_log, read with the stage moves); a new one is written as note_add.

import { supabase } from "./supabase";
import { authHeaders, getBusiness } from "./auth";
import { getCached, invalidate, setCached, updateCached } from "./list-cache";
import type { LeadRow } from "./leads";
import type { NoteEntry } from "./notes-log";
import { dashboardChanged } from "./dashboard-v2";
import { seesAll } from "./epc-roles";
import type { PhotoKind } from "./project-docs";

export type ProjectStage = "quote_won" | "site_survey" | "loan_in_process" | "design" | "material_dispatched"
  | "installation_done" | "net_metering_applied" | "commissioned" | "closed";
/** Every other EPC's stages, in order (0128). */
export const PROJECT_STAGES: ProjectStage[] = ["quote_won", "site_survey", "loan_in_process", "material_dispatched",
  "installation_done", "net_metering_applied", "commissioned", "closed"];
/** Flow v3's stages, in order: no loan stage, no jumping (0164). */
export const STAGES_V3: ProjectStage[] = ["site_survey", "quote_won", "design", "material_dispatched",
  "installation_done", "net_metering_applied", "commissioned"];
export const STAGE_LABEL: Record<ProjectStage, string> = {
  quote_won: "Quote won", site_survey: "Site survey", loan_in_process: "Loan in process", design: "Design", material_dispatched: "Material dispatched",
  installation_done: "Installation done", net_metering_applied: "Net metering applied", commissioned: "Commissioned", closed: "Closed",
};
// Flow v3's own wording, where it differs.
const STAGE_LABEL_V3: Partial<Record<ProjectStage, string>> = {
  material_dispatched: "Material dispatch", installation_done: "Installation", net_metering_applied: "Net metering",
};
export const stageLabel = (s: ProjectStage, v3: boolean) => (v3 && STAGE_LABEL_V3[s]) || STAGE_LABEL[s] || s;
export type PaymentMode = "cash" | "loan" | "part_loan";
export const PAYMENT_MODES: PaymentMode[] = ["part_loan", "loan", "cash"];
export const PAYMENT_LABEL: Record<PaymentMode, string> = { part_loan: "Loan + cash", loan: "Full loan", cash: "Full cash" };
/** Live = the EPC is still working on it; Completed = commissioned or closed (the
 *  user, 13/12/2026: two tabs on Projects). */
export type ProjectPhase = "live" | "completed";
export const phaseOf = (s: ProjectStage): ProjectPhase => (s === "commissioned" || s === "closed" ? "completed" : "live");
/** What a project is called on screen: the customer's name, else their mobile or K No. (all optional, 18/12/2026). */
export const projectName = (p: { customer_name: string | null; mobile?: string | null; k_number?: string | null }) =>
  p.customer_name || (p.mobile ? `+91 ${p.mobile}` : p.k_number ? `K No. ${p.k_number}` : "Project");
/** Installation done and every stage after it need this many site photos (not flow v3). */
export const PHOTOS_NEEDED = 2;

/** The stages a project goes through — the loan stage only for loan / part loan. */
export const stagesFor = (mode: PaymentMode) => PROJECT_STAGES.filter((s) => s !== "loan_in_process" || mode !== "cash");
/** A company's ladder: flow v3's fixed one, else by payment mode. */
export const stagesOf = (v3: boolean, mode: PaymentMode) => (v3 ? STAGES_V3 : stagesFor(mode));
export const needsPhotos = (s: ProjectStage) => PROJECT_STAGES.indexOf(s) >= PROJECT_STAGES.indexOf("installation_done");
/** A project invoice: flow v3 at any stage, else from Installation done (epc_invoices_issue, 0164). */
export const canInvoiceAt = (s: ProjectStage, v3: boolean) =>
  v3 || PROJECT_STAGES.indexOf(s) >= PROJECT_STAGES.indexOf("installation_done");
/** Whole days since the project reached its stage. */
export const daysInStage = (stageAt: string) => Math.max(0, Math.floor((Date.now() - new Date(stageAt).getTime()) / 86_400_000));

/** What leaving a flow-v3 stage still needs, in words ([] = ready to move on) — the 0164 rules,
 *  checked on what the project window already holds (its photos and documents). */
export function stillNeeded(stage: ProjectStage, have: { photos: PhotoKind[]; docs: string[]; designUrl: string }): string[] {
  const photo = (k: PhotoKind, words: string) => (have.photos.includes(k) ? [] : [words]);
  const doc = (category: string, words: string) => (have.docs.includes(category) ? [] : [words]);
  switch (stage) {
    case "site_survey": return photo("site", "a site photo");
    case "design": return [...doc("design", "the design PDF"), ...(have.designUrl.trim() ? [] : ["the design link"])];
    case "installation_done": return [...photo("inverter", "the inverter photo"), ...photo("panel", "the panel photo")];
    case "net_metering_applied": return [...doc("commissioning", "the commissioning document"), ...photo("meter", "the meter photo")];
    default: return [];
  }
}

export type ProjectRow = {
  id: string; lead_id: string | null; application_id: string | null; insurance_application_id: string | null;
  customer_quotation_id: string | null; // flow v3: the customer's quotation it was made from (0164)
  customer_name: string | null; mobile: string | null; k_number: string | null; discom: string | null; city: string | null; kw: number | null;
  payment_mode: PaymentMode; stage: ProjectStage; stage_at: string; notes: string | null; design_url: string | null;
  site_member_id: string | null; site: { name: string } | null; created_at: string;
  // The money (epc_project_finance, 0128) — null for Site staff, who never read it.
  project_cost: number | null; payment_due_on: string | null;
  notes_log?: NoteEntry[] | null; // 0169: only on a write that added a note (the window reads it with the stage moves)
};
export type ProjectInput = Pick<ProjectRow, "customer_name" | "mobile" | "k_number" | "discom" | "city" | "kw" | "project_cost" | "payment_mode" | "site_member_id">
  & Partial<Pick<ProjectRow, "notes" | "design_url" | "customer_quotation_id">> & { payment_due_on?: string | null; note_add?: string };
export type StageMove = { stage: ProjectStage; at: string; by: string | null };
export type Photo = { path: string; at: string; url: string; kind?: PhotoKind | null };

const COLS = "id, lead_id, application_id, insurance_application_id, customer_quotation_id, customer_name, mobile, k_number, discom, city, kw, payment_mode, stage, stage_at, notes, design_url, site_member_id, created_at, " +
  "site:epc_members!epc_projects_site_member_id_fkey(name), finance:epc_project_finance(project_cost, payment_due_on)";
const listKey = () => `projects.${getBusiness()?.id ?? ""}.${getBusiness()?.member?.id ?? ""}`;
const LIST_TTL = 5 * 60_000;
type Finance = { project_cost: number | null; payment_due_on: string | null };
type Raw = Omit<ProjectRow, "site" | "project_cost" | "payment_due_on"> & {
  site: { name: string } | { name: string }[] | null; finance: Finance | Finance[] | null;
};
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);
const row = ({ finance, site, ...r }: Raw): ProjectRow => {
  const f = one(finance);
  return { ...r, site: one(site), project_cost: f?.project_cost ?? null, payment_due_on: f?.payment_due_on ?? null };
};
/** Drop the cached list and the dashboard's figures (a project or its money changed). */
export const projectsChanged = () => { invalidate(listKey()); dashboardChanged(); };

// The database's refusals (0128, 0164) in plain words.
function friendly(e: { message?: string } | null): Error {
  const m = e?.message || "";
  if (/two_photos_needed/.test(m)) return new Error(`Add ${PHOTOS_NEEDED} site photos first.`);
  if (/loan_stage_cash/.test(m)) return new Error("A cash project has no loan stage.");
  if (/stage_order/.test(m)) return new Error("Move one stage at a time.");
  if (/needs_site_photo/.test(m)) return new Error("Add a site photo to move on.");
  if (/needs_design/.test(m)) return new Error("Upload the design PDF and add the design link to move on.");
  if (/needs_install_photos/.test(m)) return new Error("Add the inverter and panel photos to move on.");
  if (/needs_commissioning/.test(m)) return new Error("Upload the commissioning document and the meter photo to finish.");
  if (/site_staff_limit|row-level|42501/.test(m)) return new Error("You don't have access to change this project.");
  return new Error(m || "Something went wrong.");
}

const PAGE = 1000;

/** The company's projects, newest first (read in pages of 1,000, the most one read returns). */
export async function fetchProjects(): Promise<ProjectRow[]> {
  const hit = getCached<ProjectRow[]>(listKey(), LIST_TTL);
  if (hit) return hit;
  const all: Raw[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase().from("epc_projects").select(COLS)
      .order("created_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
    if (error) throw friendly(error);
    all.push(...((data ?? []) as unknown as Raw[]));
    if ((data ?? []).length < PAGE) break;
  }
  const rows = all.map(row);
  setCached(listKey(), rows);
  return rows;
}

/** One project's stage moves (oldest first) and its notes (0169), read when it is opened.
 *  notes: undefined when the read failed (the window then lists none, never the latest note alone). */
export async function fetchHistory(id: string): Promise<{ moves: StageMove[]; notes: NoteEntry[] | null | undefined }> {
  const { data, error } = await supabase().from("epc_projects").select("history, notes_log").eq("id", id).maybeSingle();
  const d = data as { history?: StageMove[]; notes_log?: NoteEntry[] | null } | null;
  return { moves: d?.history ?? [], notes: error ? undefined : d?.notes_log ?? null };
}

const text = (v: string | null | undefined) => v?.trim() || null;

/** saveProject wrote the project (and its note, 0169) but not its money: `saved` is the project as
 *  saved, so the window holds it and a retry updates it (never a second project or the same note twice). */
export class MoneyNotSaved extends Error {
  saved: ProjectRow;
  constructor(message: string, saved: ProjectRow) { super(message); this.saved = saved; }
}

/** Saves the project, then its money (a second write, only when it changed; MoneyNotSaved when only that failed).
 *  `created_by_member`: whose project a new one is (a new one only; the database keeps it for whoever sees everyone's work, 0162). */
export async function saveProject(id: string | null,
  v: ProjectInput & { lead_id?: string | null; application_id?: string | null; created_by_member?: string | null },
  before?: ProjectRow | null): Promise<ProjectRow> {
  const { project_cost, payment_due_on, created_by_member, note_add, ...rest } = v;
  const cols = {
    ...rest, customer_name: text(v.customer_name), mobile: v.mobile || null, k_number: text(v.k_number), discom: text(v.discom), city: text(v.city),
    ...(v.notes !== undefined ? { notes: text(v.notes) } : {}),
    ...(note_add?.trim() ? { note_add: note_add.trim() } : {}),
    ...(v.design_url !== undefined ? { design_url: text(v.design_url) } : {}),
  };
  const sel = note_add?.trim() ? `${COLS}, notes_log` : COLS; // a note added: its history comes back too (0169)
  const q = id
    ? supabase().from("epc_projects").update(cols).eq("id", id).select(sel).single()
    : supabase().from("epc_projects").insert({ ...cols, business_id: getBusiness()?.id, ...(created_by_member !== undefined ? { created_by_member } : {}) })
      .select(sel).single();
  const { data, error } = await q;
  if (error) throw friendly(error);
  let saved = row(data as unknown as Raw);
  const due = payment_due_on === undefined ? before?.payment_due_on ?? null : payment_due_on;
  if (project_cost !== (before?.project_cost ?? null) || due !== (before?.payment_due_on ?? null)) {
    const { error: e } = await supabase().from("epc_project_finance")
      .upsert({ project_id: saved.id, business_id: getBusiness()?.id, project_cost, payment_due_on: due, updated_at: new Date().toISOString() }, { onConflict: "project_id" });
    if (e) { projectsChanged(); throw new MoneyNotSaved(friendly(e).message, saved); }
    saved = { ...saved, project_cost, payment_due_on: due };
  }
  projectsChanged();
  return saved;
}

/** One update of the project, read back as the list shows it (with its notes when it adds one, 0169). */
async function update(id: string, cols: Record<string, unknown>): Promise<ProjectRow> {
  const { data, error } = await supabase().from("epc_projects").update(cols).eq("id", id).select(cols.note_add ? `${COLS}, notes_log` : COLS).single();
  if (error) throw friendly(error);
  projectsChanged();
  return row(data as unknown as Raw);
}

/** Moves the project to `stage` — with the design link in the same write when it is leaving Design (flow v3). */
export const setStage = (id: string, stage: ProjectStage, also: { design_url?: string | null } = {}) =>
  update(id, { ...(also.design_url !== undefined ? { design_url: text(also.design_url) } : {}), stage });

/** Notes and the design link — what Site staff may change besides the stage and photos (flow v3
 *  adds a note, note_add, instead of writing notes over, 0169). */
export const saveSiteFields = (id: string, v: { notes?: string; note_add?: string; design_url?: string | null }) =>
  update(id, {
    ...(v.notes !== undefined ? { notes: text(v.notes) } : {}),
    ...(v.note_add?.trim() ? { note_add: v.note_add.trim() } : {}),
    ...(v.design_url !== undefined ? { design_url: text(v.design_url) } : {}),
  });

/** Flow v3: adds a note to a project (Enter in its Notes, 0169): dated and named by the database,
 *  every earlier one kept. The latest note and the history come back in the same request; the
 *  tab's copy of the list follows, with no read. */
export async function addProjectNote(id: string, note: string): Promise<{ notes: string | null; notes_log: NoteEntry[] | null }> {
  const { data, error } = await supabase().from("epc_projects").update({ note_add: note.trim() }).eq("id", id).select("notes, notes_log").single();
  if (error) throw friendly(error);
  const r = data as { notes: string | null; notes_log: NoteEntry[] | null };
  updateCached<ProjectRow[]>(listKey(), (rows) => rows.map((x) => (x.id === id ? { ...x, notes: r.notes } : x)));
  return r;
}

export async function deleteProject(id: string) {
  const { data, error } = await supabase().from("epc_projects").delete().eq("id", id).select("id");
  if (error) throw friendly(error);
  if (!data?.length) throw new Error("You can't delete this project.");
  projectsChanged();
}

/** A new project from a won lead (its loan, if one was applied for). Made by someone who sees
 *  everyone's work, it is the lead owner's project, so the lead's owner sees it too. */
export const projectFromLead = (l: LeadRow) => saveProject(null, {
  customer_name: l.name, mobile: l.mobile, k_number: null, discom: null, city: l.city, kw: l.kw, project_cost: l.project_cost,
  payment_mode: l.application_id ? "loan" : "cash", site_member_id: null, notes: null,
  lead_id: l.id, application_id: l.application_id,
  ...(seesAll(getBusiness()) ? { created_by_member: l.owner_member_id } : {}),
});

// ── Site photos (/api/epc/project-photo) ───────────────────────────────────────
async function photoCall(res: Promise<Response>): Promise<Photo[]> {
  const r = await res;
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.ok) throw new Error(j?.error || "Couldn't load the photos.");
  return j.photos as Photo[];
}
export const fetchPhotos = (id: string) => photoCall(fetch(`/api/epc/project-photo?project=${id}`, { headers: authHeaders() }));
/** Adds a photo; `kind` = what it shows (flow v3's stage photos), none = a site photo. */
export function addPhoto(id: string, file: File, kind?: PhotoKind) {
  const fd = new FormData();
  fd.append("project", id);
  fd.append("file", file);
  if (kind) fd.append("kind", kind);
  return photoCall(fetch("/api/epc/project-photo", { method: "POST", headers: authHeaders(), body: fd }));
}
export const removePhoto = (id: string, path: string) =>
  photoCall(fetch(`/api/epc/project-photo?project=${id}&path=${encodeURIComponent(path)}`, { method: "DELETE", headers: authHeaders() }));
