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
// note, Follow up needs its date, and Quotation sent makes the quotation. Once the
// quotation is made the database moves the lead to Quotations ('quoted'), so Leads
// leaves quoted leads out; its projects come from the quotation's documents.

import { useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { NAVY, SectionGate } from "@/components/partner/PartnerShell";
import { input, decimal, digits, Field } from "@/components/quotation/form-kit";
import DateField from "@/components/ui/DateField";
import Modal, { FULL_PANEL, OVERLAY } from "@/components/ui/Modal";
import WhatsAppButton from "@/components/partner/WhatsAppButton";
import NewQuoteChooser from "@/components/partner/NewQuoteChooser";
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
import { fmtRupees } from "@/lib/money";
import { MOBILE_RE } from "@/lib/validators";
import { askConfirm } from "@/lib/confirm";
import { notify } from "@/lib/notify";
import {
  fetchLeads, saveLead, deleteLead, leadsChanged, filedElsewhere, isDue,
  LEAD_STATUSES, LEAD_STATUSES_V3, LEAD_STATUS_LABEL, LEAD_STATUS_PILL, LEAD_SOURCES, LEAD_SOURCE_LABEL,
  type LeadMeta, type LeadRow, type LeadStatus, type LeadSource,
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
 *  (the database then moves it to Quotations) and brings a Meta enquiry's pincode and state. */
function prefillOf(r: LeadRow, v3: boolean): QuotePrefill {
  const base = { name: r.name, mobile: r.mobile, city: r.city, kw: r.kw, cost: r.project_cost };
  return v3 ? { ...base, lead_id: r.id, pincode: r.meta?.pincode ?? null, state: r.meta?.state ?? null } : base;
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
  // Flow v3: a quoted lead lives in Quotations — left out of the list, its counts and its tabs.
  const listed = useMemo(() => (rows ?? []).filter((r) => !v3 || r.status !== "quoted"), [rows, v3]);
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
  const statusTabs: Filter[] = ["all", "due", ...(v3 ? LEAD_STATUSES_V3.filter((s) => s !== "quoted") : LEAD_STATUSES)];

  function apply(next: LeadRow[]) { setRows(next); leadsChanged(next); }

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
            key: k, label: k === "all" ? "All" : k === "due" ? "Follow-up due" : LEAD_STATUS_LABEL[k], count: count(k), alert: k === "due",
          }))} />}>
          <table className="w-full text-[13.5px] min-w-[860px]">
            <thead className={LIST_THEAD}>
              <tr className={LIST_HEAD_ROW}>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">City</th>
                <th className="px-4 py-3 font-semibold text-right">Size</th>
                <th className="px-4 py-3 font-semibold text-right">Project cost</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Follow-up</th>
                {showRef && <th className="px-4 py-3 font-semibold">Reference from</th>}
                {seeOwners && <th className="px-4 py-3 font-semibold">Lead owner</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const tone = !r.follow_up_at || r.status === "won" || r.status === "lost" ? "text-text-mid"
                  : r.follow_up_at < today ? "text-red-600 font-semibold" : r.follow_up_at === today ? "text-amber-700 font-semibold" : "text-text";
                return (
                  <tr key={r.id} onClick={() => setOpen(r)} className={LIST_ROW}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-text">{r.name}</div>
                      {r.mobile && <div className="text-[12px] text-text-muted">+91 {r.mobile}</div>}
                    </td>
                    <td className="px-4 py-3 text-text-mid">{r.city || "—"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">{r.kw ? `${+Number(r.kw).toFixed(2)} kW` : "—"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">{r.project_cost ? fmtRupees(r.project_cost) : "—"}</td>
                    <td className="px-4 py-3"><span className={`px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap ${LEAD_STATUS_PILL[r.status]}`}>{LEAD_STATUS_LABEL[r.status]}</span></td>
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
          onDeleted={(id) => { apply(rows.filter((x) => x.id !== id)); setOpen(null); }}
          onClose={() => setOpen(null)} />
      )}
      {quoteFor && (
        <NewQuoteChooser segment="residential" tpl={tpl} onClose={() => setQuoteFor(null)} prefill={prefillOf(quoteFor, v3)} />
      )}
    </div>
  );
}

type Draft = { name: string; mobile: string; city: string; kw: string; project_cost: string; status: LeadStatus;
  follow_up_at: string; contacted_on: string; notes: string; owner_member_id: string; source: LeadSource | null; referred_by: string };

const draftOf = (lead: LeadRow | null, source: LeadSource | null): Draft => ({
  name: lead?.name ?? "", mobile: lead?.mobile ?? "", city: lead?.city ?? "",
  kw: lead?.kw != null ? String(lead.kw) : "", project_cost: lead?.project_cost != null ? String(lead.project_cost) : "",
  status: lead?.status ?? "new", follow_up_at: lead?.follow_up_at ?? "", contacted_on: lead?.contacted_on ?? "", notes: lead?.notes ?? "",
  owner_member_id: lead ? lead.owner_member_id ?? "" : getBusiness()?.member?.id ?? "", // a new lead: the person adding it
  source: source && lead ? sourceOf(lead) : source, referred_by: lead?.referred_by ?? "",
});

// What a Meta enquiry's form asked, shown in its lead.
const META_ROWS: [keyof LeadMeta, string][] = [
  ["monthly_bill", "Monthly bill"], ["looking_for", "Looking for"], ["pincode", "Pincode"], ["timeline", "Timeline"],
];
// Flow v3's full window: a card per column.
const PANEL = "min-w-0 rounded-2xl bg-white border border-line p-4 sm:p-5";
const PANEL_TITLE = "text-[13px] font-semibold text-cc-ink mb-3";
const LINK = "text-navy hover:underline disabled:opacity-60";

// `source`: flow v3 asks where the lead came from (a new one starts on the open tab); null = not asked.
// `v3`: the full window, flow v3's statuses and their rules; Make quotation saves the edits first.
function LeadEditor({ lead, rows, members, ownerName, source, v3, assign, readOnly, wa, org, canLoan, loanLocked, seeLoans, canProject, onQuote, onGo, onSaved, onDeleted, onClose }: {
  lead: LeadRow | null; rows: LeadRow[]; members: MemberRow[]; ownerName: string; source: LeadSource | null; v3: boolean;
  assign: boolean; readOnly: boolean;
  onQuote: ((r: LeadRow) => void) | null; // "Make quotation" from this lead (as saved)
  wa: boolean; org: string; canLoan: boolean; loanLocked: boolean; onGo: (href: string) => void;
  seeLoans: boolean;   // "Open loan" (the Loans feature)
  canProject: boolean; // "Create project" (the Projects feature)
  onSaved: (r: LeadRow) => void; onDeleted: (id: string) => void; onClose: () => void;
}) {
  const [start] = useState(() => draftOf(lead, source));
  const [d, setD] = useState(start);
  const dirty = (Object.keys(d) as (keyof Draft)[]).some((k) => d[k] !== start[k]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const today = localIsoDate(new Date());
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  // A lead owned by someone who isn't in the list (switched off) keeps its owner.
  const owners = lead?.owner_member_id && !members.some((m) => m.id === lead.owner_member_id) && lead.owner
    ? [...members, { id: lead.owner_member_id, name: lead.owner.name } as MemberRow] : members;
  const flowLocked = planLocked(getBusiness(), "flow");
  // Flow v3: Quotation sent with the Quotations feature; an older status stays as it is.
  const statusOptions = !v3 ? LEAD_STATUSES
    : [...LEAD_STATUSES_V3.filter((s) => s !== "quoted" || !!onQuote), ...(LEAD_STATUSES_V3.includes(start.status) ? [] : [start.status])];

  // Flow v3: Contacted dates the call (today unless changed); Quotation sent makes the
  // quotation, and the database sets the status once it is made.
  function pickStatus(s: LeadStatus) {
    if (v3 && s === "quoted") { void quote(); return; }
    setD((p) => ({ ...p, status: s, contacted_on: v3 && s === "contacted" ? p.contacted_on || today : start.contacted_on }));
  }

  /** The draft's first problem in plain words; null when it can be saved. */
  function problem(): string | null {
    if (!d.name.trim()) return "Enter the customer's name.";
    if (d.mobile && !MOBILE_RE.test(d.mobile)) return "Enter a valid 10-digit mobile.";
    if (d.source === "reference" && !d.referred_by.trim()) return "Enter whose reference it is.";
    if (v3 && d.status === "contacted" && !d.contacted_on) return "Pick the date contacted.";
    if (v3 && d.status === "contacted" && !d.notes.trim()) return "Add a note about the call.";
    if (v3 && d.status === "follow_up" && !d.follow_up_at) return "Pick the follow-up date.";
    return null;
  }

  /** Checks and saves the draft: the saved lead, or null (the problem is shown, or a question was declined). */
  async function write(): Promise<LeadRow | null> {
    const why = problem();
    if (why) { setError(why); return null; }
    setBusy(true); setError(null);
    try {
      if (d.mobile && d.mobile !== (lead?.mobile ?? "")) {
        const mine = rows.find((r) => r.mobile === d.mobile && r.id !== lead?.id);
        if (mine && !(await askConfirm(`${mine.name} already has this mobile in your leads. Save anyway?`))) return null;
        if (await filedElsewhere(d.mobile).catch(() => false)
            && !(await askConfirm("This customer has already applied for a loan through another partner. Save the lead anyway?"))) return null;
      }
      return await saveLead(lead?.id ?? null, {
        name: d.name, mobile: d.mobile || null, city: d.city || null,
        kw: d.kw ? Number(d.kw) : null, project_cost: d.project_cost ? Number(d.project_cost) : null,
        status: d.status, follow_up_at: d.follow_up_at || null, notes: d.notes || null,
        owner_member_id: assign ? d.owner_member_id || null : lead?.owner_member_id ?? null,
        source: d.source ?? lead?.source ?? null, referred_by: d.source ? d.referred_by : lead?.referred_by ?? null,
        ...(v3 ? { contacted_on: d.contacted_on || null } : {}),
      });
    } catch (e) { setError((e as Error).message || "Couldn't save the lead."); return null; }
    finally { setBusy(false); }
  }

  async function save() {
    const r = await write();
    if (r) { onSaved(r); notify.success(lead ? "Lead saved" : "Lead added"); }
  }

  // Make quotation (flow v3: also Quotation sent). Flow v3 saves the lead first when it is
  // new or changed, so the quotation starts from what is on screen and links the lead.
  async function quote() {
    if (!onQuote) return;
    if (flowLocked) { flowLock(); return; }
    const r = v3 && (!lead || dirty) ? await write() : lead;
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

  // ── The fields and actions (both windows) ──────────────────────────────────
  const sourceFields = d.source && (
    <>
      <Field l="Source">
        {d.source === "meta" ? <div className={input + " bg-bg-soft text-text-mid"}>{LEAD_SOURCE_LABEL.meta}</div> : (
          <div className="flex gap-1.5">
            {LEAD_SOURCES.map((x) => (
              <button key={x} type="button" onClick={() => set("source", x)} aria-pressed={d.source === x}
                className={["flex-1 px-3 py-2.5 rounded-xl text-[13.5px] font-semibold border", d.source === x ? "text-white border-transparent" : "bg-white border-line text-text-mid"].join(" ")}
                style={d.source === x ? { background: NAVY } : undefined}>
                {LEAD_SOURCE_LABEL[x]}
              </button>
            ))}
          </div>
        )}
      </Field>
      {d.source === "reference"
        ? <Field l="Reference from"><input className={input} value={d.referred_by} onChange={(e) => set("referred_by", e.target.value)} placeholder="Name" /></Field>
        : <div className="hidden sm:block" />}
    </>
  );
  const customerFields = (
    <>
      <Field l="Customer name"><input className={input} value={d.name} onChange={(e) => set("name", e.target.value)} /></Field>
      <Field l="Mobile"><input className={input} inputMode="numeric" value={d.mobile} onChange={(e) => set("mobile", digits(e.target.value).slice(0, 10))} placeholder="10-digit mobile" /></Field>
      <Field l="City"><input className={input} value={d.city} onChange={(e) => set("city", e.target.value)} /></Field>
      <Field l="System size (kW)"><input className={input} inputMode="decimal" value={d.kw} onChange={(e) => set("kw", decimal(e.target.value))} /></Field>
      <Field l="Project cost ₹"><input className={input} inputMode="decimal" value={d.project_cost} onChange={(e) => set("project_cost", decimal(e.target.value))} /></Field>
    </>
  );
  const statusField = (
    <Field l="Status">
      <select className={input} value={d.status} onChange={(e) => pickStatus(e.target.value as LeadStatus)}>
        {statusOptions.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}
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

  const waAction = lead?.mobile && <WhatsAppButton on={wa} onClick={() => whatsAppLead(lead.name, lead.mobile, org)} />;
  const quoteAction = onQuote && (flowLocked
    ? <LockedAction label="Make quotation" why={PLAN_LOCKED_MSG} onClick={flowLock} className={FLOW_LOCKED} />
    : <button type="button" onClick={() => void quote()} disabled={busy} className={LINK}>Make quotation</button>);
  const loanAction = lead && (lead.application_id
    ? seeLoans && <button type="button" onClick={() => onGo(`/dashboard/${lead.application_id}`)} className={LINK}>Open loan</button>
    : (canLoan || loanLocked) && <button type="button" onClick={() => (loanLocked ? showLoanReview() : onGo(`/dashboard/apply/chat?lead=${lead.id}`))} className={LINK}>Apply for loan</button>);
  const deleteAction = !readOnly && lead && (canRemoveAny(getBusiness()) || (!!lead.owner_member_id && lead.owner_member_id === getBusiness()?.member?.id)) && (
    <button type="button" onClick={() => void remove()} disabled={busy} className="px-3 py-2 rounded-xl text-[13.5px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60">Delete</button>
  );
  const saveAction = !readOnly && (
    <button type="button" onClick={() => void save()} disabled={busy} className="px-5 py-2.5 rounded-xl text-white text-[13.5px] font-semibold disabled:opacity-60" style={{ background: NAVY }}>
      {busy ? "Saving…" : "Save"}
    </button>
  );

  if (!v3) return (
    <Modal onClose={onClose} closeOnBackdrop="mousedown" busy={busy} overlayClassName={OVERLAY.soft} className="bg-white rounded-2xl shadow-xl w-full max-w-[640px] max-h-[92vh] overflow-y-auto p-6" aria-labelledby={titleId}>
      <div id={titleId} className="text-[17px] font-display font-bold text-cc-ink mb-4">{lead ? lead.name : "New lead"}</div>
      <fieldset disabled={readOnly || busy} className="grid sm:grid-cols-2 gap-3">
        {customerFields}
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

  // Flow v3: the full window — the customer on the left; the status, next step, owner,
  // notes and a Meta enquiry's answers on the right; the actions along the bottom.
  const extras = lead?.source === "meta"
    ? META_ROWS.flatMap(([k, label]) => { const v = words(lead.meta?.[k] ?? null); return v ? [{ k, label, v }] : []; }) : [];
  return (
    <Modal onClose={onClose} closeOnBackdrop="mousedown" busy={busy} overlayClassName={OVERLAY.full} className={`${FULL_PANEL} flex flex-col`} aria-labelledby={titleId}>
      <header className="sticky top-0 z-10 flex items-center gap-3 px-4 sm:px-6 py-4 bg-white border-b border-line">
        <h2 id={titleId} className="min-w-0 truncate font-display text-[19px] font-bold text-cc-ink">{lead ? lead.name : "New lead"}</h2>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
          className="ml-auto shrink-0 w-9 h-9 grid place-items-center rounded-lg text-text-muted hover:bg-bg-soft disabled:opacity-60">✕</button>
      </header>
      <fieldset disabled={readOnly || busy} className="min-w-0 flex-1 grid content-start gap-4 p-4 sm:p-6 bg-bg-soft lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section className={PANEL}>
          <h3 className={PANEL_TITLE}>Customer</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            {sourceFields}
            {customerFields}
          </div>
        </section>
        <section className={PANEL}>
          <h3 className={PANEL_TITLE}>Status</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            {statusField}
            {d.status === "contacted" && (
              <Field l="Date contacted"><DateField value={d.contacted_on} onChange={(v) => set("contacted_on", v)} className={input} max={today} /></Field>
            )}
            {followUpField}
            {ownerField}
            <div className="sm:col-span-2">{notesField}</div>
          </div>
          {extras.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 mt-4 pt-4 border-t border-line">
              {extras.map((x) => (
                <div key={x.k} className="min-w-0">
                  <dt className="text-[12px] text-text-muted">{x.label}</dt>
                  <dd className="text-[13.5px] font-medium text-text break-words">{x.v}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </fieldset>
      <footer className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-3 px-4 sm:px-6 py-3 bg-white border-t border-line text-[13px] font-semibold">
        {error && <p role="alert" className="w-full text-[13px] font-normal text-red-600">{error}</p>}
        {lead?.mobile && <a href={tel(lead.mobile)} className={LINK}>Call</a>}
        {waAction}
        {quoteAction}
        {loanAction}
        <div className="ml-auto flex items-center gap-2">
          {deleteAction}
          {saveAction}
        </div>
      </footer>
    </Modal>
  );
}

// A connected-flow action outside the plan: greyed with a lock; a click names the plan that has it.
const FLOW_LOCKED = "inline-flex items-center gap-1.5 text-text-muted";
const flowLock = () => showPlanLock("Connected flow", "ultra");
