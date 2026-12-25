"use client";

// Leads — the company's prospects and their follow-ups (epc_leads, 0127): filter
// by follow-up due or status, search, add / edit / delete. A person sees everyone's
// leads or only the ones they own (lib/epc-roles seesAll); the CEO / Managers pick
// each lead's owner.
// Partner Portal v2 (portalV2).
// Flow v3 (Sustera Ventures, lib/quotation-template isFlowV3) has three tabs by
// where a lead came from: Meta (the gozerobils.com enquiries, which the database
// adds as leads, 0164), Cold call and Reference (the lead form asks; a reference
// names whose). Its lead opens full window: Contacted dates the call and needs a
// note, Follow up needs its date, and Quotation sent makes the quotation (the lead stays
// here). Quotation won (0168) moves the lead to Quotations 5 minutes after it takes effect
// (lib/leads inLeads, one local timer, no read); with no quotation yet it makes it first.
// Its projects come from the quotation's documents.
// Its notes (0169): Enter saves a note at once and every note is kept under the box (NotesBox).

import { useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { NAVY, SectionGate } from "@/components/partner/PartnerShell";
import { input, decimal, digits, Field, useBrandOptions } from "@/components/quotation/form-kit";
import SearchableSelect from "@/components/quotation/SearchableSelect";
import LeadFiles, { type PendingLeadFiles } from "@/components/partner/LeadFiles";
import { BRAND_FIELDS, INVERTER_BRANDS, MODULE_BRANDS } from "@/lib/quotation-brands";
import { fetchLeadDocs, uploadLeadDoc, LEAD_DOCS, type LeadDoc, type LeadDocCategory } from "@/lib/lead-docs";
import DateField from "@/components/ui/DateField";
import Modal, { OVERLAY } from "@/components/ui/Modal";
import {
  RECORD_ACTION, RECORD_ACTION_OFF, RECORD_DANGER, RECORD_PRIMARY, RecordBody, RecordCard, RecordChip, RecordFacts, RecordFooter, RecordHeader, RecordWindow,
} from "@/components/partner/RecordWindow";
import WhatsAppButton from "@/components/partner/WhatsAppButton";
import NewQuoteChooser from "@/components/partner/NewQuoteChooser";
import NotesBox from "@/components/partner/NotesBox";
import { FilterTabs, ListCard, ListToolbar, SearchBox, LIST_BTN, LIST_HEAD_ROW, LIST_ROW, LIST_THEAD } from "@/components/partner/ListKit";
import { getBusiness, loanAccess, loanLocked } from "@/lib/auth";
import { showLoanReview, showPlanLock } from "@/components/partner/PlanLock";
import LockedAction from "@/components/partner/LockedAction";
import { canManageOrg, canRemoveAny, canWork, hasModule, portalV2, seesAll } from "@/lib/epc-roles";
import { fetchEpcName } from "@/lib/epc-name";
import { fetchWhatsAppOn, PLAN_LOCKED_MSG, planLocked } from "@/lib/subscription";
import { whatsAppLead } from "@/lib/wa-share";
import { fetchProjects, projectFromLead } from "@/lib/projects";
import { fetchQuoteTemplate, isFlowV3, type QuoteTemplate } from "@/lib/quotation-template";
import type { QuotePrefill } from "@/lib/quote-prefill";
import { tel, words } from "@/lib/gozerobils";
import { fetchMembers, type MemberRow } from "@/lib/members";
import { fmtDate, localIsoDate } from "@/lib/dates";
import { noteLines } from "@/lib/notes-log";
import { MOBILE_RE } from "@/lib/validators";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import {
  fetchLeads, saveLead, addLeadNote, deleteLead, leadsChanged, filedElsewhere, isDue,
  inLeads, nextLeadMove, wonMoveIn, wonMoveText, leadStatusLabel, followUpTone,
  LEAD_STATUSES, LEAD_STATUSES_V3, LEAD_STATUS_LABEL, LEAD_STATUS_PILL, LEAD_SOURCES, LEAD_SOURCE_LABEL, CONNECTION_PHASES, CONNECTION_LABEL,
  type ConnectionPhase, type LeadMeta, type LeadRow, type LeadStatus, type LeadSource,
} from "@/lib/leads";

type Filter = "all" | "due" | LeadStatus;
// Flow v3's tabs: the Meta enquiries, then the leads a person adds.
const TABS: LeadSource[] = ["meta", ...LEAD_SOURCES];
// A lead saved before the source was asked counts as a cold call.
const sourceOf = (r: Pick<LeadRow, "source">): LeadSource => r.source ?? "cold_call";
/** Is the lead under this status tab (all / follow-up due / a status)? */
const inFilter = (r: LeadRow, f: Filter, today: string) => f === "all" || (f === "due" ? isDue(r, today) : r.status === f);
/** The list with a saved lead in it (a new one first). */
const upsert = (rows: LeadRow[], r: LeadRow) =>
  rows.some((x) => x.id === r.id) ? rows.map((x) => (x.id === r.id ? r : x)) : [r, ...rows];

/** A quotation made from a lead starts with its customer and size; flow v3 also links the lead
 *  (the database then marks it Quotation sent) and brings a Meta enquiry's pincode and state; a
 *  Quotation won lead's move is said once its quotation is saved (0168). */
function prefillOf(r: LeadRow, v3: boolean): QuotePrefill {
  const base = { name: r.name, mobile: r.mobile, city: r.city, kw: r.kw, phase: r.connection_phase, panel_brand: r.panel_brand, inverter_brand: r.inverter_brand };
  return v3 ? { ...base, lead_id: r.id, lead_won: r.status === "won", pincode: r.meta?.pincode ?? null, state: r.meta?.state ?? null } : base;
}

export default function LeadsPage() {
  return <SectionGate section="leads"><Leads /></SectionGate>;
}

function Leads() {
  const router = useRouter();
  const me = getBusiness();
  const work = canWork(me), assign = canManageOrg(me) && seesAll(me), seeOwners = seesAll(me);
  const ownerName = (me?.contact_name || "").trim() || "Owner"; // a lead with no staff owner = the company's
  const [rows, setRows] = useState<LeadRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<LeadRow | "new" | null>(null);
  const [members, setMembers] = useState<MemberRow[]>([]);
  // Flow v3: a lead 5 minutes past Quotation won is in Quotations (lib/leads inLeads); one timer
  // takes it off this page on time, with no read (0168).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const ms = rows ? nextLeadMove(rows, now) : null;
    if (ms === null) return;
    const t = window.setTimeout(() => setNow(Date.now()), ms + 250);
    return () => window.clearTimeout(t);
  }, [rows, now]);

  const v2 = portalV2(me);
  useEffect(() => { if (!v2) router.replace("/dashboard"); }, [v2, router]);
  // WhatsApp (paid) + the company's name for the message — both cached reads.
  const [wa, setWa] = useState(false);
  const [org, setOrg] = useState("");
  useEffect(() => { if (v2) { fetchWhatsAppOn().then(setWa, () => {}); void fetchEpcName().then(setOrg); } }, [v2]);
  const canLoan = loanAccess(me) && hasModule(me, "loans");
  const lockedLoan = loanLocked(me) && hasModule(me, "loans");
  useEffect(() => { fetchLeads().then(setRows, () => setFailed(true)); }, []);
  // Flow v3 (Sustera): the Meta / Cold call / Reference tabs and its own statuses —
  // its template is a cached read the portal already makes.
  const [tpl, setTpl] = useState<QuoteTemplate | null>(null);
  const v3 = isFlowV3(tpl);
  const [tab, setTab] = useState<LeadSource>("meta");
  useEffect(() => { fetchQuoteTemplate().then(setTpl, () => {}); }, []);
  // "Make quotation" on a lead: the template chooser, the lead's customer and size carried in.
  const [quoteFor, setQuoteFor] = useState<LeadRow | null>(null);
  const canQuote = work && hasModule(me, "quotes");
  // Opened from a dashboard tile: ?f=due | ?f=<status> filters, ?owner=<member id | company>
  // shows one lead owner's leads, ?new=1 adds a lead.
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const f = u.get("f");
    if (f && (f === "due" || Object.keys(LEAD_STATUS_LABEL).includes(f))) setFilter(f as Filter);
    setOwner(u.get("owner"));
    if (u.get("new") === "1" && canWork(getBusiness())) setOpen("new");
    // ?new=1 opens the form once — Back to this page or a refresh doesn't open it again
    // (left alone while a non-v2 login is being sent to /dashboard above).
    if (u.has("new") && portalV2(getBusiness())) { u.delete("new"); const s = u.toString(); window.history.replaceState(null, "", `/dashboard/leads${s ? `?${s}` : ""}`); }
  }, []);
  // Lead owners to pick from (CEO / Manager): the team working on Leads — read when the form first opens.
  useEffect(() => {
    if (open && assign && !members.length) fetchMembers().then((m) => setMembers(m.filter((x) => x.active && x.member_role !== "VIEWER" && x.member_role !== "SITE"
      && (x.member_role === "CEO" || x.modules.includes("leads")))), () => {});
  }, [open, assign, members.length]);

  const today = localIsoDate(new Date());
  // Flow v3: a lead 5 minutes past Quotation won lives in Quotations, so it is left out of the list, its counts and its tabs.
  const listed = useMemo(() => (rows ?? []).filter((r) => inLeads(r, now)), [rows, now]);
  const count = (f: Filter) => listed.filter((r) => (!v3 || sourceOf(r) === tab) && inFilter(r, f, today)).length;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = listed.filter((r) => (!v3 || sourceOf(r) === tab) && inFilter(r, filter, today)
      && (!owner || (owner === "company" ? !r.owner_member_id : r.owner_member_id === owner))
      && (!s || [r.name, r.mobile, r.city].some((v) => String(v ?? "").toLowerCase().includes(s))));
    return filter === "due" ? [...list].sort((a, b) => String(a.follow_up_at).localeCompare(String(b.follow_up_at))) : list;
  }, [listed, filter, q, today, owner, v3, tab]);
  const tabCount = (t: LeadSource) => listed.filter((r) => sourceOf(r) === t).length;
  const showRef = v3 && tab === "reference";
  // Quotation won is in Leads 5 minutes at most, or while it waits for its quotation: its tab shows while one is here.
  const statusTabs: Filter[] = ["all", "due", ...(v3 ? LEAD_STATUSES_V3.filter((s) => s !== "won" || filter === "won" || count("won") > 0) : LEAD_STATUSES)];

  function apply(next: LeadRow[]) { setRows(next); setNow(Date.now()); leadsChanged(next); }

  return (
    <div>
      <ListToolbar left={v3 && (
        <div className="inline-flex rounded-xl border border-line bg-white p-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-pressed={tab === t}
              className={["px-4 py-2 rounded-lg text-[13.5px] font-semibold", tab === t ? "text-white" : "text-text-mid hover:bg-bg-soft"].join(" ")}
              style={tab === t ? { background: NAVY } : undefined}>
              {LEAD_SOURCE_LABEL[t]}{rows && <span className="ml-1.5 opacity-70">{tabCount(t)}</span>}
            </button>
          ))}
        </div>
      )}>
        {owner && (
          <button type="button" onClick={() => setOwner(null)}
            className="px-3.5 py-1.5 rounded-full text-[13px] font-semibold text-white whitespace-nowrap" style={{ background: NAVY }}>
            {owner === "company" ? ownerName : rows?.find((r) => r.owner_member_id === owner)?.owner?.name ?? "—"} ×
          </button>
        )}
        <SearchBox q={q} onQ={setQ} placeholder="Search name, mobile, city" />
        {work && (
          <button type="button" onClick={() => setOpen("new")} className={LIST_BTN} style={{ background: NAVY }}>
            + Add lead
          </button>
        )}
      </ListToolbar>

      {failed ? (
        <p className="text-[13px] text-red-600">Couldn&apos;t load your leads. Please refresh.</p>
      ) : !rows ? (
        <p className="text-[13px] text-text-muted">Loading…</p>
      ) : (
        <ListCard tabs={<FilterTabs label="Status" active={filter} onPick={setFilter}
          tabs={statusTabs.map((k) => ({
            key: k, label: k === "all" ? "All" : k === "due" ? "Follow-up due" : leadStatusLabel(k, v3), count: count(k), alert: k === "due",
          }))} />}>
          <table className="w-full text-[13.5px] min-w-[860px]">
            <thead className={LIST_THEAD}>
              <tr className={LIST_HEAD_ROW}>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">City</th>
                <th className="px-4 py-3 font-semibold text-right">Size</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Follow-up</th>
                {showRef && <th className="px-4 py-3 font-semibold">Reference from</th>}
                {seeOwners && <th className="px-4 py-3 font-semibold">Lead owner</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const tone = followUpTone(r.follow_up_at, today, r.status === "won" || r.status === "lost");
                return (
                  <tr key={r.id} onClick={() => setOpen(r)} className={LIST_ROW}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-text">{r.name}</div>
                      {r.mobile && <div className="text-[12px] text-text-muted">+91 {r.mobile}</div>}
                    </td>
                    <td className="px-4 py-3 text-text-mid">{r.city || "—"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">{r.kw ? `${+Number(r.kw).toFixed(2)} kW` : "—"}</td>
                    <td className="px-4 py-3"><span className={`px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap ${LEAD_STATUS_PILL[r.status]}`}>{leadStatusLabel(r.status, v3)}</span></td>
                    <td className={`px-4 py-3 whitespace-nowrap ${tone}`}>{r.follow_up_at ? fmtDate(r.follow_up_at) : "—"}</td>
                    {showRef && <td className="px-4 py-3 text-text-mid">{r.referred_by || "—"}</td>}
                    {seeOwners && <td className="px-4 py-3 text-text-mid whitespace-nowrap">{r.owner?.name || ownerName}</td>}
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr><td colSpan={6 + (seeOwners ? 1 : 0) + (showRef ? 1 : 0)} className="px-4 py-10 text-center text-[13px] text-text-muted">No leads.</td></tr>
              )}
            </tbody>
          </table>
        </ListCard>
      )}

      {open && rows && (
        // Keyed by the flow: a form opened (?new=1) before the cached template arrives starts again in the right one.
        <LeadEditor key={v3 ? "v3" : "std"} lead={open === "new" ? null : open} rows={rows} members={members} ownerName={ownerName} v3={v3}
          // A lead added on the Meta tab is a cold call (Meta leads come from gozerobils.com).
          source={v3 ? (tab === "meta" ? "cold_call" : tab) : null}
          assign={assign} readOnly={!work} wa={wa} org={org} canLoan={canLoan && work} loanLocked={lockedLoan && work}
          seeLoans={hasModule(me, "loans")} canProject={hasModule(me, "projects")}
          // Flow v3 can make the quotation while adding the lead (it is saved first).
          onQuote={canQuote && (v3 || open !== "new") ? (r) => { if (r !== open) apply(upsert(rows, r)); setQuoteFor(r); setOpen(null); } : null}
          onGo={(href) => router.push(href)}
          onSaved={(r) => { apply(upsert(rows, r)); if (v3) setTab(sourceOf(r)); setOpen(null); }}
          // Flow v3: a note saved with Enter (0169). A new lead is saved with it and the window stays on it.
          onNoted={(r, isNew) => {
            if (isNew) { apply(upsert(rows, r)); setTab(sourceOf(r)); setOpen(r); return; }
            setRows((all) => (all ? upsert(all, r) : all));
            setOpen((o) => (o && o !== "new" && o.id === r.id ? r : o));
          }}
          onDeleted={(id) => { apply(rows.filter((x) => x.id !== id)); setOpen(null); }}
          onClose={() => setOpen(null)} />
      )}
      {quoteFor && (
        <NewQuoteChooser segment="residential" tpl={tpl} onClose={() => setQuoteFor(null)} prefill={prefillOf(quoteFor, v3)} />
      )}
    </div>
  );
}

type Draft = { name: string; mobile: string; city: string; kw: string; status: LeadStatus;
  follow_up_at: string; contacted_on: string; notes: string; owner_member_id: string; source: LeadSource | null; referred_by: string;
  phase: ConnectionPhase | ""; panel_brand: string; inverter_brand: string }; // 0171, optional

const draftOf = (lead: LeadRow | null, source: LeadSource | null, v3: boolean): Draft => ({
  name: lead?.name ?? "", mobile: lead?.mobile ?? "", city: lead?.city ?? "",
  kw: lead?.kw != null ? String(lead.kw) : "",
  status: lead?.status ?? "new", follow_up_at: lead?.follow_up_at ?? "", contacted_on: lead?.contacted_on ?? "",
  notes: v3 ? "" : lead?.notes ?? "", // flow v3: the box for a new note (the saved ones are in notes_log, 0169)
  owner_member_id: lead ? lead.owner_member_id ?? "" : getBusiness()?.member?.id ?? "", // a new lead: the person adding it
  source: source && lead ? sourceOf(lead) : source, referred_by: lead?.referred_by ?? "",
  phase: lead?.connection_phase ?? "", panel_brand: lead?.panel_brand ?? "", inverter_brand: lead?.inverter_brand ?? "",
});
/** Flow v3: where a lead stands before its quotation (Follow up with its date, Contacted with its
 *  call and a note, else New), never a status that says the quotation is made. */
const stepBefore = (v: Draft, noted: boolean): LeadStatus => (v.follow_up_at ? "follow_up" : v.contacted_on && noted ? "contacted" : "new");

// What a Meta enquiry's form asked, shown in its lead.
const META_ROWS: [keyof LeadMeta, string][] = [
  ["monthly_bill", "Monthly bill"], ["looking_for", "Looking for"], ["pincode", "Pincode"], ["timeline", "Timeline"],
];
// Flow v3's full window: a card per column.
const LINK = "text-navy hover:underline disabled:opacity-60";

// `source`: flow v3 asks where the lead came from (a new one starts on the open tab); null = not asked.
// `v3`: the full window, flow v3's statuses and their rules; Make quotation saves the edits first.
function LeadEditor({ lead, rows, members, ownerName, source, v3, assign, readOnly, wa, org, canLoan, loanLocked, seeLoans, canProject, onQuote, onGo, onSaved, onNoted, onDeleted, onClose }: {
  lead: LeadRow | null; rows: LeadRow[]; members: MemberRow[]; ownerName: string; source: LeadSource | null; v3: boolean;
  assign: boolean; readOnly: boolean;
  onQuote: ((r: LeadRow) => void) | null; // "Make quotation" from this lead (as saved)
  wa: boolean; org: string; canLoan: boolean; loanLocked: boolean; onGo: (href: string) => void;
  seeLoans: boolean;   // "Open loan" (the Loans feature)
  canProject: boolean; // "Create project" (the Projects feature)
  onSaved: (r: LeadRow) => void; onDeleted: (id: string) => void; onClose: () => void;
  onNoted: (r: LeadRow, isNew: boolean) => void; // flow v3: a note saved with Enter (a new lead: saved with it)
}) {
  const [start, setStart] = useState(() => draftOf(lead, source, v3));
  const [d, setD] = useState(start);
  const dirty = (Object.keys(d) as (keyof Draft)[]).some((k) => d[k] !== start[k]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const today = localIsoDate(new Date());
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  // Flow v3: a note saving with Enter (0169): Save and Make quotation wait for it, and it counts as the lead's note.
  const [noting, setNoting] = useState(false);
  // Flow v3: the lead has a note when one is typed, saving or saved (its latest, 0169).
  const noted = (v: Draft) => !!(v.notes.trim() || (v3 && (noting || lead?.notes?.trim())));
  // A lead owned by someone who isn't in the list (switched off) keeps its owner.
  const owners = lead?.owner_member_id && !members.some((m) => m.id === lead.owner_member_id) && lead.owner
    ? [...members, { id: lead.owner_member_id, name: lead.owner.name } as MemberRow] : members;
  const flowLocked = planLocked(getBusiness(), "flow");
  const brands = useBrandOptions();
  const [files, setFiles] = useState<LeadDoc[] | null>(lead ? null : []);
  const [pending, setPending] = useState<PendingLeadFiles>({});
  useEffect(() => {
    if (lead?.id) fetchLeadDocs(lead.id).then(setFiles, (e) => { setFiles([]); setError((e as Error).message); });
  }, [lead?.id]);
  // Flow v3: the lead has its quotation once it is Quotation sent (the database sets it when the
  // quotation is made, 0164) or Quotation won with its time stamped (0168).
  const hasQuote = start.status === "quoted" || (start.status === "won" && !!lead?.won_at);
  // Quotation sent / won need the quotation (the Quotations feature, or one already made); an older status stays as it is.
  const statusOptions = !v3 ? LEAD_STATUSES
    : [...LEAD_STATUSES_V3.filter((s) => (s !== "quoted" && s !== "won") || s === start.status || hasQuote || !!onQuote),
       ...(LEAD_STATUSES_V3.includes(start.status) ? [] : [start.status])];

  // Flow v3: Contacted dates the call (today unless changed). Quotation sent / won on a lead
  // with no quotation yet makes it first: the database then sets Quotation sent; Quotation won
  // is saved now and its 5 minutes start once the quotation is saved (0168).
  function pickStatus(s: LeadStatus) {
    if (v3 && (s === "quoted" || s === "won") && s !== start.status && !hasQuote) { void quote(s); return; }
    setD((p) => ({ ...p, status: s, contacted_on: v3 && s === "contacted" ? p.contacted_on || today : start.contacted_on }));
  }

  /** The draft's first problem in plain words; null when it can be saved. */
  function problem(v: Draft = d): string | null {
    if (!v.name.trim()) return "Enter the customer's name.";
    if (v.mobile && !MOBILE_RE.test(v.mobile)) return "Enter a valid 10-digit mobile.";
    if (v.source === "reference" && !v.referred_by.trim()) return "Enter whose reference it is.";
    if (v3 && v.status === "contacted" && !v.contacted_on) return "Pick the date contacted.";
    if (v3 && v.status === "contacted" && !noted(v)) return "Add a note about the call.";
    if (v3 && v.status === "follow_up" && !v.follow_up_at) return "Pick the follow-up date.";
    return null;
  }

  /** Checks and saves the draft: the saved lead, or null (the problem is shown, or a question was declined).
   *  `status`: saved instead of the draft's (Quotation won, or leaving it, on the way to the quotation).
   *  `note`: the note to add instead of the box's (Enter on a new lead). */
  async function write(status?: LeadStatus, note?: string): Promise<LeadRow | null> {
    const v = { ...d, ...(status ? { status } : {}), ...(note !== undefined ? { notes: note } : {}) };
    const why = problem(v);
    if (why) { setError(why); return null; }
    setBusy(true); setError(null);
    try {
      if (v.mobile && v.mobile !== (lead?.mobile ?? "")) {
        // Your leads as read (flow v3: one moved to Quotations through Quotation won is there, not here).
        const mine = rows.find((r) => r.mobile === v.mobile && r.id !== lead?.id);
        if (mine && !(await askConfirm(`${mine.name} already has this mobile in your leads. Save anyway?`))) return null;
        if (await filedElsewhere(v.mobile).catch(() => false)
            && !(await askConfirm("This customer has already applied for a loan through another partner. Save the lead anyway?"))) return null;
      }
      return await saveLead(lead?.id ?? null, {
        name: v.name, mobile: v.mobile || null, city: v.city || null,
        kw: v.kw ? Number(v.kw) : null,
        status: v.status, follow_up_at: v.follow_up_at || null,
        ...(v3 ? (v.notes.trim() ? { note_add: v.notes.trim() } : {}) : { notes: v.notes || null }), // flow v3: the box's note is added (0169)
        owner_member_id: assign ? v.owner_member_id || null : lead?.owner_member_id ?? null,
        source: v.source ?? lead?.source ?? null, referred_by: v.source ? v.referred_by : lead?.referred_by ?? null,
        ...(v3 ? { contacted_on: v.contacted_on || null } : {}),
        connection_phase: v.phase || null, panel_brand: v.panel_brand.trim() || null, inverter_brand: v.inverter_brand.trim() || null,
      }).then(async (r) => { if (!lead) await uploadPending(r.id); return r; });
    } catch (e) { setError((e as Error).message || "Couldn't save the lead."); return null; }
    finally { setBusy(false); }
  }

  // A new lead's files, once it is saved: each one that fails says so (the lead is saved).
  async function uploadPending(leadId: string) {
    const picked = Object.entries(pending) as [LeadDocCategory, File][];
    if (!picked.length) return;
    const done: LeadDoc[] = [];
    for (const [cat, file] of picked) {
      try { done.push(await uploadLeadDoc(leadId, cat, file)); }
      catch (e) { notify.error(`${LEAD_DOCS.find((x) => x.key === cat)?.label}: ${(e as Error).message}`); }
    }
    setPending({});
    setFiles(done);
  }

  async function save() {
    const r = await write();
    if (r) { onSaved(r); notify.success(lead ? "Lead saved" : "Lead added"); }
  }

  // Make quotation (flow v3: also Quotation sent / won). Flow v3 saves the lead first when it is
  // new or changed, so the quotation starts from what is on screen and links the lead; Quotation
  // won is saved with it. Quotation sent is the database's, set once the quotation is saved (0164),
  // so a Quotation won lead still waiting for its quotation is saved at its step before (stepBefore).
  async function quote(s?: "quoted" | "won") {
    if (!onQuote) return;
    if (flowLocked) { flowLock(); return; }
    const status = s === "won" ? s : s === "quoted" && d.status === "won" ? stepBefore(d, noted(d)) : undefined;
    const r = v3 && (!lead || dirty || status) ? await write(status) : lead;
    if (r) onQuote(r);
  }

  // A won lead becomes a project (once — an existing one opens instead).
  async function toProject() {
    if (!lead) return;
    setBusy(true); setError(null);
    try {
      const have = (await fetchProjects()).find((p) => p.lead_id === lead.id || (!!lead.application_id && p.application_id === lead.application_id));
      onGo(`/dashboard/projects?open=${(have ?? (await projectFromLead(lead))).id}`);
    } catch (e) { setError((e as Error).message || "Couldn't make the project."); setBusy(false); }
  }

  async function remove() {
    if (!lead || !(await askConfirm(`Delete the lead ${lead.name}? This can't be undone.`, { danger: true }))) return;
    setBusy(true); setError(null);
    try { await deleteLead(lead.id); onDeleted(lead.id); notify.success("Lead deleted"); }
    catch (e) { setError((e as Error).message || "Couldn't delete the lead."); setBusy(false); }
  }

  // Flow v3: Enter in Notes (0169). A saved lead gets only the note (the other edits wait for
  // Save); a new lead is saved with it, as Save would, and the window stays on it.
  async function addNote(text: string): Promise<boolean> {
    if (lead) {
      setNoting(true);
      try { onNoted(await addLeadNote(lead.id, text), false); return true; } finally { setNoting(false); }
    }
    const r = await write(undefined, text);
    if (!r) return false;
    setStart(draftOf(r, source, v3));
    onNoted(r, true);
    notify.success("Lead added");
    return true;
  }

  // ── The fields and actions (both windows) ──────────────────────────────────
  const sourceFields = d.source && (
    <>
      <Field l="Source">
        {d.source === "meta" ? <div className={input + " bg-bg-soft text-text-mid"}>{LEAD_SOURCE_LABEL.meta}</div> : (
          <div className="flex gap-1.5">
            {LEAD_SOURCES.map((x) => (
              <button key={x} type="button" onClick={() => set("source", x)} aria-pressed={d.source === x}
                className={["flex-1 px-3 py-2.5 rounded-xl text-[14.5px] font-semibold border", d.source === x ? "text-white border-transparent" : "bg-white border-line text-text-mid"].join(" ")}
                style={d.source === x ? { background: NAVY } : undefined}>
                {LEAD_SOURCE_LABEL[x]}
              </button>
            ))}
          </div>
        )}
      </Field>
      {d.source === "reference"
        ? <Field l="Reference from"><input className={input} value={d.referred_by} onChange={(e) => set("referred_by", e.target.value)} placeholder="Name" /></Field>
        : <div className="hidden sm:block xl:hidden" />}
    </>
  );
  const customerFields = (
    <>
      <Field l="Customer name"><input className={input} value={d.name} onChange={(e) => set("name", e.target.value)} /></Field>
      <Field l="Mobile"><input className={input} inputMode="numeric" value={d.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
      <Field l="City"><input className={input} value={d.city} onChange={(e) => set("city", e.target.value)} /></Field>
      <Field l="System size (kW)"><input className={input} inputMode="decimal" value={d.kw} onChange={(e) => set("kw", decimal(e.target.value))} /></Field>
    </>
  );
  const statusField = (
    <Field l="Status">
      <select className={input} value={d.status} onChange={(e) => pickStatus(e.target.value as LeadStatus)}>
        {statusOptions.map((s) => <option key={s} value={s}>{leadStatusLabel(s, v3)}</option>)}
      </select>
    </Field>
  );
  const followUpField = <Field l="Follow-up date"><DateField value={d.follow_up_at} onChange={(v) => set("follow_up_at", v)} className={input} /></Field>;
  const ownerField = assign && (
    <Field l="Lead owner">
      <select className={input} value={d.owner_member_id} onChange={(e) => set("owner_member_id", e.target.value)}>
        <option value="">{ownerName}</option>
        {owners.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </Field>
  );
  const notesField = <Field l="Notes"><textarea className={input + " min-h-[80px]"} value={d.notes} onChange={(e) => set("notes", e.target.value)} /></Field>;
  // The site (0171, all optional): the connection (a second click clears it) and the brands the customer prefers,
  // from the quotation's lists (search, or add one).
  const siteFields = (
    <>
      <Field l="Connection">
        <div className="flex gap-1.5">
          {CONNECTION_PHASES.map((x) => (
            <button key={x} type="button" onClick={() => set("phase", d.phase === x ? "" : x)} aria-pressed={d.phase === x}
              className={["flex-1 px-3 py-2.5 rounded-xl text-[14.5px] font-semibold border", d.phase === x ? "text-white border-transparent" : "bg-white border-line text-text-mid"].join(" ")}
              style={d.phase === x ? { background: NAVY } : undefined}>
              {CONNECTION_LABEL[x]}
            </button>
          ))}
        </div>
      </Field>
      <SearchableSelect label="Preferred panel" value={d.panel_brand} onChange={(v) => set("panel_brand", v)} clearable
        options={brands(MODULE_BRANDS, BRAND_FIELDS.module)} field={BRAND_FIELDS.module} placeholder="Search or add" triggerClass={input + " bg-white"} />
      <SearchableSelect label="Preferred inverter" value={d.inverter_brand} onChange={(v) => set("inverter_brand", v)} clearable
        options={brands(INVERTER_BRANDS, BRAND_FIELDS.inverter)} field={BRAND_FIELDS.inverter} placeholder="Search or add" triggerClass={input + " bg-white"} />
    </>
  );
  const leadFiles = (
    <LeadFiles leadId={lead?.id ?? null} files={files} onFiles={(f) => setFiles((all) => f(all ?? []))}
      pending={pending} onPending={setPending} readOnly={readOnly} onError={setError} />
  );

  const act = v3 ? RECORD_ACTION : LINK, locked = v3 ? RECORD_ACTION_OFF : FLOW_LOCKED;
  const waAction = lead?.mobile && <WhatsAppButton on={wa} boxed={v3} onClick={() => whatsAppLead(lead.name, lead.mobile, org)} />;
  const quoteAction = onQuote && (flowLocked
    ? <LockedAction label="Make quotation" why={PLAN_LOCKED_MSG} onClick={flowLock} className={locked} />
    : <button type="button" onClick={() => void quote()} disabled={busy || noting} className={act}>Make quotation</button>);
  const loanAction = lead && (lead.application_id
    ? seeLoans && <button type="button" onClick={() => onGo(`/dashboard/${lead.application_id}?from=leads`)} className={act}>Open loan</button>
    : (canLoan || loanLocked) && <button type="button" onClick={() => (loanLocked ? showLoanReview() : onGo(`/dashboard/apply/chat?lead=${lead.id}`))} className={act}>Apply for loan</button>);
  const deleteAction = !readOnly && lead && (canRemoveAny(getBusiness()) || (!!lead.owner_member_id && lead.owner_member_id === getBusiness()?.member?.id)) && (
    <button type="button" onClick={() => void remove()} disabled={busy}
      className={v3 ? RECORD_DANGER : "px-3 py-2 rounded-xl text-[13.5px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60"}>Delete</button>
  );
  const saveAction = !readOnly && (
    <button type="button" onClick={() => void save()} disabled={busy || noting}
      className={v3 ? RECORD_PRIMARY : "px-5 py-2.5 rounded-xl text-white text-[13.5px] font-semibold disabled:opacity-60"} style={v3 ? undefined : { background: NAVY }}>
      {busy ? "Saving…" : "Save"}
    </button>
  );

  // Flow v3: when a Quotation won lead moves to Quotations (0168).
  const who = d.name.trim();
  const wonNote = !v3 || d.status !== "won" ? null
    : start.status !== "won" ? wonMoveText(who)
    : lead?.won_at ? wonMoveText(who, wonMoveIn(lead) ?? 0)
    : `Make the quotation to move ${who || "the lead"} to Quotations.`;

  if (!v3) return (
    <Modal onClose={onClose} closeOnBackdrop="mousedown" busy={busy} overlayClassName={OVERLAY.soft} className="bg-white rounded-2xl shadow-xl w-full max-w-[640px] max-h-[92vh] overflow-y-auto p-6" aria-labelledby={titleId}>
      <div id={titleId} className="text-[17px] font-display font-bold text-cc-ink mb-4">{lead ? lead.name : "New lead"}</div>
      <fieldset disabled={readOnly || busy} className="grid sm:grid-cols-2 gap-3">
        {customerFields}
        {siteFields}
        <div className="sm:col-span-2">{leadFiles}</div>
        {statusField}
        {followUpField}
        {ownerField}
        <div className="sm:col-span-2">{notesField}</div>
      </fieldset>
      {lead && (
        <div className="flex items-center gap-4 flex-wrap mt-4 pt-4 border-t border-line text-[13px] font-semibold">
          {waAction}
          {quoteAction}
          {loanAction}
          {!readOnly && canProject && lead.status === "won" && (flowLocked
            ? <LockedAction label="Create project" why={PLAN_LOCKED_MSG} onClick={flowLock} className={FLOW_LOCKED} />
            : <button type="button" onClick={() => void toProject()} disabled={busy} className={LINK}>Create project</button>
          )}
        </div>
      )}
      {error && <p className="text-[13px] text-red-600 mt-3">{error}</p>}
      <div className="flex items-center gap-2 mt-5">
        {deleteAction}
        <button type="button" onClick={onClose} disabled={busy} className="ml-auto px-4 py-2.5 rounded-xl text-[13.5px] font-semibold text-text-mid hover:bg-bg-soft disabled:opacity-60">{readOnly ? "Close" : "Cancel"}</button>
        {saveAction}
      </div>
    </Modal>
  );

  // Flow v3: the full window: the customer, the status (with a Meta enquiry's answers) and the
  // notes side by side, filling the window; the actions along the bottom.
  const extras = lead?.source === "meta"
    ? META_ROWS.flatMap(([k, label]) => { const v = words(lead.meta?.[k] ?? null); return v ? [{ k, label, v }] : []; }) : [];
  const fields = "grid sm:grid-cols-2 xl:grid-cols-1 gap-4";
  return (
    <RecordWindow onClose={onClose} busy={busy} titleId={titleId}>
      <RecordHeader titleId={titleId} title={lead ? lead.name : "New lead"} onClose={onClose} busy={busy}
        meta={lead && <>
          <RecordChip>{leadStatusLabel(lead.status, v3)}</RecordChip>
          <RecordChip>{LEAD_SOURCE_LABEL[sourceOf(lead)]}</RecordChip>
          {lead.mobile && <span>+91 {lead.mobile}</span>}
          {lead.city && <span>{lead.city}</span>}
        </>} />
      <RecordBody className="lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-4 xl:grid-rows-[minmax(0,1fr)]">
        <RecordCard title="Customer">
          <fieldset disabled={readOnly || busy} className={fields}>
            {sourceFields}
            {customerFields}
          </fieldset>
        </RecordCard>
        <RecordCard title="Site">
          <fieldset disabled={readOnly || busy} className="flex flex-col gap-5">
            <div className={fields}>{siteFields}</div>
            {leadFiles}
          </fieldset>
        </RecordCard>
        <RecordCard title="Status">
          <fieldset disabled={readOnly || busy} className={fields}>
            {statusField}
            {wonNote && <p className="sm:col-span-2 xl:col-span-1 text-[14px] font-medium text-cc-green">{wonNote}</p>}
            {d.status === "contacted" && (
              <Field l="Date contacted"><DateField value={d.contacted_on} onChange={(v) => set("contacted_on", v)} className={input} max={today} /></Field>
            )}
            {followUpField}
            {ownerField}
          </fieldset>
          {extras.length > 0 && (
            <div className="mt-5 pt-5 border-t border-line">
              <RecordFacts items={extras.map((x): [string, string] => [x.label, x.v])} />
            </div>
          )}
        </RecordCard>
        <RecordCard title="Notes" bodyClassName="flex flex-col">
          <fieldset disabled={readOnly || busy} className="flex-1 min-h-0 flex flex-col">
            <NotesBox fill className="flex-1" lines={noteLines(lead?.notes_log, lead?.notes)} value={d.notes}
              onChange={(v) => set("notes", v)} onSave={addNote} readOnly={readOnly} />
          </fieldset>
        </RecordCard>
      </RecordBody>
      <RecordFooter error={error}>
        {lead?.mobile && <a href={tel(lead.mobile)} className={RECORD_ACTION}>Call</a>}
        {waAction}
        {quoteAction}
        {loanAction}
        <div className="ml-auto flex items-center gap-2">
          {deleteAction}
          {saveAction}
        </div>
      </RecordFooter>
    </RecordWindow>
  );
}

// A connected-flow action outside the plan: greyed with a lock; a click names the plan that has it.
const FLOW_LOCKED = "inline-flex items-center gap-1.5 text-text-muted";
const flowLock = () => showPlanLock("Connected flow", "ultra");
