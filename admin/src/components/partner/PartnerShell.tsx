"use client";

// The partner portal's frame — the navy icon rail (expands on hover), the
// mobile top nav and the header with the organization menu (logo / initial →
// Settings, Log out). The dashboard switches its own sections in place
// (onSection); every other page links back to them (/dashboard?s=<section>).
// The name and logo come from the cached read in lib/epc-name — no extra request.
//
// An EPC on the plan (lib/subscription planOn — for now the demo EPC, Pri Solars)
// gets a grouped sidebar instead: Dashboard, My Business, Loan, Insurance,
// Business Insights and My Account. A group's pages open under it, inside the panel
// (on a phone they show as a second row). A page outside the plan shows a lock and
// opens a "locked" panel.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { logout, getBusiness, greetingName, loanAccess, loanLocked, insuranceAccess, type Business } from "@/lib/auth";
import { PLAN_LOCKED_MSG, planBuilt, planFor, planLocked, planOn, type PlanFeature, type PlanKey } from "@/lib/subscription";
import { PlanLockHost } from "@/components/partner/PlanLock";
import { I } from "@/components/view/ViewKit";
import { fetchEpcName, fetchEpcLogo, shortEpcName } from "@/lib/epc-name";
import { orgImageUrl } from "@/lib/org-profile";
import { fetchQuoteTemplate, type QuoteTemplate } from "@/lib/quotation-template";
import { SARVATRA } from "@/lib/quotation-brands";
import { canManageOrg, epcRole, hasModule, isSiteStaff, personName, portalV2, roleLabel, type EpcModule } from "@/lib/epc-roles";
import { watchDue } from "@/lib/leads";
import { useCloseOnOutsideClick } from "@/lib/use-close-on-outside-click";

export const NAVY = "#14235c", NAVY_ACCENT = "#1e3a8a";

export type PartnerSection = "home" | "loans" | "insurance" | "emi" | "documents" | "quotation" | "customers" | "leads" | "projects" | "invoices" | "settings"
  // The plan's grouped sidebar: its in-place tabs on /dashboard …
  | "tracking" | "plan" | "support"
  // … and its Business Insights pages (locked panels until built; "team" is the Users page).
  | "lead_insights" | "quote_insights" | "project_insights" | "finance_insights" | "team";
export const PARTNER_SECTIONS: PartnerSection[] = [
  "home", "loans", "insurance", "emi", "documents", "customers",
  "tracking", "plan", "support",
  "lead_insights", "quote_insights", "project_insights", "finance_insights",
];

// The feature (lib/epc-roles) each page needs; Dashboard, Subscription & Billing and Help & Support are everyone's.
const SECTION_MODULE: Partial<Record<PartnerSection, EpcModule>> = {
  leads: "leads", quotation: "quotes", customers: "quotes", projects: "projects", invoices: "invoices",
  loans: "loans", tracking: "loans", documents: "documents", insurance: "insurance", emi: "emi",
  lead_insights: "insights", quote_insights: "insights", project_insights: "insights", finance_insights: "insights",
};
/** The signed-in person may open this page: its feature is ticked (Site staff: Projects only);
 *  Business Profile and Team Members are the CEO's and Managers'. */
export function sectionAllowed(me: Business | null, s: PartnerSection): boolean {
  if (s === "settings" || s === "team") return canManageOrg(me);
  if (s === "projects" && isSiteStaff(me)) return true;
  const m = SECTION_MODULE[s];
  return !m || hasModule(me, m);
}
/** A page of a feature the signed-in person doesn't have → the dashboard (nothing of it loads). */
export function SectionGate({ section, children }: { section: PartnerSection; children: ReactNode }) {
  const router = useRouter();
  const ok = sectionAllowed(getBusiness(), section);
  useEffect(() => { if (!ok) router.replace("/dashboard"); }, [ok, router]);
  return ok ? <>{children}</> : null;
}

export const ICON: Partial<Record<PartnerSection, ReactNode>> = {
  home: <path d="M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5" />,
  loans: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>,
  insurance: <path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />,
  emi: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h3M8 15h3" /></>,
  documents: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  quotation: <><path d="M3 11V4a1 1 0 0 1 1-1h7l9 9-8 8-9-9Z" /><circle cx="7.5" cy="7.5" r="1.5" /></>,
  customers: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" /></>,
  leads: <><path d="M3 5h18l-7 8v6l-4 2v-8z" /></>,
  projects: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 4v16" /></>,
  invoices: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>,
};

const SETTINGS_HREF = "/dashboard/settings/organization";
const USERS_HREF = "/dashboard/settings/users";

// ── The plan's grouped sidebar ───────────────────────────────────────────────
type Tab = {
  key: PartnerSection; label: string; show: boolean; href?: string;
  /** Outside the plan → a locked panel, and the pop-up / panel name it by `name`. */
  plan?: PlanFeature; name?: string;
  /** Why it shows a lock (outside the plan). */
  why?: string;
  /** false: part of the group (it lights the group) but not in its menu — the EMI calculator opens from the dashboard. */
  strip?: false;
};
type Group = { key: string; label: string; icon: ReactNode; tabs: Tab[] };

export const GROUP_ICON = {
  business: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M16 20V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v15" /></>,
  finance: <><path d="M3 10h18M5 10V20M19 10V20M9 10v10M15 10v10M3 20h18" /><path d="M12 3 3 8h18z" /></>,
  insights: <><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 6-7" /></>,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
};

function planGroups(me: Business | null): Group[] {
  const can = (key: PartnerSection) => sectionAllowed(me, key);
  const locked = (key: PartnerSection, label: string, plan: PlanFeature, name = label): Tab =>
    ({ key, label, show: can(key), plan, name, why: planLocked(me, plan) ? PLAN_LOCKED_MSG : undefined });
  const loans = can("loans") && (loanAccess(me) || loanLocked(me));
  return [
    { key: "dashboard", label: "Dashboard", icon: ICON.home, tabs: [
      { key: "home", label: "Dashboard", show: true },
      { key: "emi", label: "EMI Calculator", show: can("emi"), strip: false },
    ] },
    // Business Insights: its own group, right under Dashboard (the user, 10/12/2026).
    { key: "insights", label: "Business Insights", icon: GROUP_ICON.insights, tabs: [
      locked("lead_insights", "Lead Conversion", "insights"),
      locked("quote_insights", "Quotation", "insights", "Quotation insights"),
      locked("project_insights", "Project", "insights", "Project insights"),
      locked("finance_insights", "Financing Analytics", "insights"),
    ] },
    { key: "business", label: "My Business", icon: GROUP_ICON.business, tabs: [
      { key: "leads", label: "Leads", show: can("leads"), href: "/dashboard/leads" },
      { key: "quotation", label: "Quotation", show: can("quotation"), href: "/dashboard/quotes" },
      { key: "invoices", label: "Invoice", show: can("invoices"), href: "/dashboard/invoices" },
      { key: "projects", label: "Project", show: can("projects"), href: "/dashboard/projects" },
    ] },
    { key: "loan", label: "Loan", icon: GROUP_ICON.finance, tabs: [
      { key: "loans", label: "Loan Applications", show: loans },
      { key: "tracking", label: "Loan Case Tracking", show: loans },
      { key: "documents", label: "Document pending", show: can("documents") },
    ] },
    { key: "insurance", label: "Insurance", icon: ICON.insurance, tabs: [
      { key: "insurance", label: "Insurance", show: insuranceAccess(me) && can("insurance") },
    ] },
    { key: "account", label: "My Account", icon: GROUP_ICON.account, tabs: [
      { key: "settings", label: "Business Profile", show: can("settings"), href: SETTINGS_HREF },
      { key: "team", label: "Team Members", show: can("team"), href: USERS_HREF },
      { key: "plan", label: "Subscription & Billing", show: true },
      { key: "support", label: "Help & Support", show: true },
    ] },
  ];
}

/** A plan page this EPC can't open: its name, the first plan that has it and whether it's built (its locked panel), or null. */
export function planLockedTab(me: Business | null, key: PartnerSection): { name: string; need: PlanKey; built: boolean } | null {
  for (const g of planGroups(me)) {
    const t = g.tabs.find((x) => x.key === key);
    if (t?.plan && planLocked(me, t.plan)) return { name: t.name ?? t.label, need: planFor(t.plan), built: planBuilt(t.plan) };
  }
  return null;
}

export default function PartnerShell({ active, onSection, badge = 0, quoteTpl, title, children }: {
  active: PartnerSection | null;
  onSection?: (s: PartnerSection) => void; // the dashboard: switch sections in place
  badge?: number;                          // open "Document pending" count
  quoteTpl?: QuoteTemplate | null;         // the dashboard's own read; omitted → the cached one
  title?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const me = getBusiness();
  const [name, setName] = useState(() => shortEpcName(me?.contact_name) || greetingName(me));
  const [logo, setLogo] = useState<string | null>(null);
  const [tpl, setTpl] = useState<QuoteTemplate | null>(quoteTpl ?? null);
  useEffect(() => { void fetchEpcName().then(setName); void fetchEpcLogo().then(setLogo); }, []);
  useEffect(() => {
    if (quoteTpl !== undefined) { setTpl(quoteTpl); return; }
    fetchQuoteTemplate().then(setTpl, () => setTpl(null));
  }, [quoteTpl]);

  const customers = tpl?.storage_path === SARVATRA.key;
  const manage = canManageOrg(me), v2 = portalV2(me), site = isSiteStaff(me);
  const can = (k: PartnerSection) => sectionAllowed(me, k);
  // Leads: follow-ups due today or earlier (lib/leads — this browser's copy, no read of its own).
  const [due, setDue] = useState(0);
  const leads = v2 && can("leads");
  useEffect(() => (leads ? watchDue(setDue) : undefined), [leads]);
  const badgeOf = (k: PartnerSection) => (k === "documents" ? badge : k === "leads" ? due : 0);
  // A staff login sees only its features (sectionAllowed); Settings is the CEO's / Managers';
  // Site staff (0128) only their projects.
  const nav: { key: PartnerSection; label: string; show: boolean; href?: string }[] = [
    { key: "home", label: "Dashboard", show: !site },
    { key: "leads", label: "Leads", show: leads, href: "/dashboard/leads" },
    { key: "projects", label: "Projects", show: v2 && can("projects"), href: "/dashboard/projects" },
    { key: "invoices", label: "Invoices", show: v2 && can("invoices"), href: "/dashboard/invoices" },
    { key: "loans", label: "Loans", show: (loanAccess(me) || loanLocked(me)) && can("loans") },
    { key: "insurance", label: "Insurance", show: insuranceAccess(me) && can("insurance") },
    { key: "documents", label: "Document pending", show: can("documents") },
    { key: "emi", label: "EMI calculator", show: can("emi") },
    { key: "customers", label: "Customer applications", show: customers && can("customers") },
    // Quotations — "New quotation" there picks the Simple or the Custom template. A
    // Customer-applications company gets it on the new portal (bill photo, proposal link).
    { key: "quotation", label: "Quotations", show: can("quotation") && (!customers || v2), href: "/dashboard/quotes" },
    { key: "settings", label: "Settings", show: manage, href: SETTINGS_HREF },
  ];
  const items = nav.filter((n) => n.show);
  const go = (n: { key: PartnerSection; href?: string }) => {
    if (n.href) router.push(n.href);
    else if (onSection) onSection(n.key);
    else router.push(n.key === "home" ? "/dashboard" : `/dashboard?s=${n.key}`);
  };
  const countPill = (n: number) => (n > 9 ? "9+" : String(n));

  // On the plan: the groups, and the open group's tabs (Site staff keep their one page).
  const path = usePathname();
  const grouped = planOn(me) && !site;
  const here: PartnerSection | null = path?.startsWith(USERS_HREF) ? "team" : active;
  const groups = grouped
    ? planGroups(me).map((g) => ({ ...g, tabs: g.tabs.filter((t) => t.show) })).filter((g) => g.tabs.length > 0)
    : [];
  const openGroup = groups.find((g) => g.tabs.some((t) => t.key === here)) ?? null;
  const stripOf = (g: Group) => g.tabs.filter((t) => t.strip !== false);
  const strip = openGroup ? stripOf(openGroup) : [];
  type RailItem = { key: string; label: string; icon: ReactNode; on: boolean; badge: number; why?: string; go: () => void;
    menu?: Tab[]; sub?: string };
  const rail: RailItem[] = grouped
    ? groups.map((g) => ({
        key: g.key, label: g.label, icon: g.icon, on: g === openGroup,
        badge: g.tabs.reduce((n, t) => n + badgeOf(t.key), 0),
        why: g.tabs.every((t) => t.plan && t.why) ? PLAN_LOCKED_MSG : undefined,
        go: () => go(stripOf(g)[0] ?? g.tabs[0]),
        menu: stripOf(g).length > 1 ? stripOf(g) : undefined,
        sub: g === openGroup && stripOf(g).length > 1 ? stripOf(g).find((t) => t.key === here)?.label : undefined,
      }))
    : items.map((n) => ({
        key: n.key, label: n.label, icon: ICON[n.key], on: active === n.key, badge: badgeOf(n.key),
        go: () => go(n),
      }));

  // The plan's groups open inside the panel, one at a time: the current page's group
  // starts open, a click on a group opens (or closes) its pages under it, and leaving
  // the panel goes back to the current page's group.
  const home = openGroup?.key ?? null;
  const [openKey, setOpenKey] = useState<string | null>(home);
  useEffect(() => setOpenKey(home), [home]);
  const toggle = (key: string) => setOpenKey((k) => (k === key ? null : key));

  return (
    <div className="min-h-screen flex bg-bg-soft">
      {/* Sidebar (desktop) — a slim icon rail that expands on hover to reveal
          labels + the full logo, overlaying the content (which reserves 68px). */}
      <div className="hidden md:block w-[68px] shrink-0" aria-hidden />
      <aside onMouseLeave={grouped ? () => setOpenKey(home) : undefined}
        className="hidden md:flex group/side fixed top-0 left-0 z-40 h-screen w-[68px] hover:w-[224px] focus-within:w-[224px] transition-[width] duration-200 ease-out flex-col text-white overflow-hidden shadow-xl" style={{ background: NAVY }}>
        <div className="flex flex-col h-full p-3">
          {/* Logo — mark when collapsed, full logo (on white) when expanded. */}
          <a href="/" aria-label="Capital Craft" className="flex items-center justify-center group-hover/side:justify-start group-focus-within/side:justify-start h-11 mb-4 shrink-0">
            <span className="group-hover/side:hidden group-focus-within/side:hidden w-9 h-9 rounded-lg bg-white grid place-items-center shrink-0">
              <img src="/brand/capital-craft-mark.png" alt="" className="w-7 h-7 object-contain" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
            </span>
            <span className="hidden group-hover/side:flex group-focus-within/side:flex items-center bg-white rounded-lg px-2.5 h-9">
              <img src="/brand/capital-craft.png" alt="Capital Craft" className="h-6 w-auto object-contain" />
            </span>
          </a>
          <nav className="flex flex-col gap-1 flex-1 min-h-0 overflow-y-auto overflow-x-hidden [scrollbar-width:none]">
            {rail.map((n) => {
              const on = n.on;
              const b = n.badge;
              const open = !!n.menu && openKey === n.key;
              return (
                <div key={n.key}>
                  <button onClick={n.menu ? () => toggle(n.key) : n.go} title={n.why ? `${n.label} · ${n.why}` : n.label} aria-label={n.label} aria-current={on ? "page" : undefined}
                    aria-expanded={n.menu ? open : undefined} aria-controls={n.menu ? `side-${n.key}` : undefined}
                    className={["relative w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] font-medium transition-colors justify-center group-hover/side:justify-start group-focus-within/side:justify-start", on ? (open ? "bg-white/10 text-white" : "bg-white/15 text-white") : open ? "text-white hover:bg-white/10" : "text-white/70 hover:bg-white/10 hover:text-white"].join(" ")}>
                    <span className="relative shrink-0">
                      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{n.icon}</svg>
                      {b > 0 && (
                        <span className="group-hover/side:hidden group-focus-within/side:hidden absolute -top-2 -right-2 min-w-[16px] h-[16px] px-1 grid place-items-center rounded-full bg-red-600 text-white text-[9px] font-bold leading-none">{countPill(b)}</span>
                      )}
                    </span>
                    <span className="hidden group-hover/side:flex group-focus-within/side:flex flex-col items-start min-w-0 text-left">
                      <span className="whitespace-nowrap">{n.label}</span>
                      {n.sub && !open && <span className="text-[11px] font-normal text-white/55 whitespace-nowrap">{n.sub}</span>}
                    </span>
                    {n.why && <span aria-hidden className="hidden group-hover/side:inline-flex group-focus-within/side:inline-flex ml-auto text-white/50">{I.lock}</span>}
                    {b > 0 && (
                      <span className="hidden group-hover/side:grid group-focus-within/side:grid ml-auto min-w-[18px] h-[18px] px-1 place-items-center rounded-full bg-red-600 text-white text-[10px] font-bold leading-none">{countPill(b)}</span>
                    )}
                    {n.menu && (
                      <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
                        className={["hidden group-hover/side:block group-focus-within/side:block shrink-0 text-white/45 transition-transform duration-200", b > 0 ? "" : "ml-auto", open ? "rotate-90" : ""].join(" ")}>
                        <path d="m9 6 6 6-6 6" />
                      </svg>
                    )}
                  </button>
                  {/* The group's pages — under it, inside the panel (only while the panel is
                      open); the height eases open and shut. A line joins them to the icon. */}
                  {n.menu && (
                    <div id={`side-${n.key}`} aria-hidden={!open}
                      className="hidden group-hover/side:grid group-focus-within/side:grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
                      style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}>
                      <div className="min-h-0 overflow-hidden">
                        <div className="ml-[21px] mt-1 mb-1.5 pl-2.5 border-l border-white/15 flex flex-col gap-0.5">
                          {n.menu.map((t) => {
                            const cur = t.key === here;
                            const tb = badgeOf(t.key);
                            return (
                              <button key={t.key} type="button" tabIndex={open ? undefined : -1} title={t.why} aria-current={cur ? "page" : undefined}
                                onClick={() => go(t)}
                                className={["relative w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-left whitespace-nowrap transition-colors",
                                  cur ? "bg-white/15 text-white font-semibold" : "text-white/65 hover:bg-white/10 hover:text-white"].join(" ")}>
                                {cur && <span aria-hidden className="absolute -left-[11px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-white" />}
                                <span className="flex-1 min-w-0 truncate">{t.label}</span>
                                {t.why && <span aria-hidden className="inline-flex text-white/50">{I.lock}</span>}
                                {tb > 0 && <span className="min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-red-600 text-white text-[10px] font-bold leading-none">{countPill(tb)}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
          <div className="pt-3 border-t border-white/15 hidden group-hover/side:block group-focus-within/side:block">
            <div className="text-[12px] font-semibold truncate">{name}</div>
            <button onClick={() => { logout(); router.replace("/login"); }} className="text-[11.5px] text-white/60 hover:text-white mt-1 whitespace-nowrap">Log out</button>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile top nav */}
        <div className="md:hidden text-white px-4 py-3 flex items-center gap-3 overflow-x-auto" style={{ background: NAVY }}>
          <img src="/brand/capital-craft-mark.png" alt="" className="w-7 h-7 rounded-md bg-white object-contain p-0.5 shrink-0" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
          {rail.map((n) => (
            <button key={n.key} onClick={n.go} aria-current={n.on ? "page" : undefined} className={["relative text-[13px] whitespace-nowrap px-2 py-1 rounded-lg", n.on ? "bg-white/20" : "text-white/70"].join(" ")}>
              {n.label}
              {n.why && <span aria-hidden className="inline-flex ml-1 align-middle text-white/50">{I.lock}</span>}
              {n.badge > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 grid place-items-center rounded-full bg-red-600 text-white text-[9px] font-bold leading-none">{countPill(n.badge)}</span>
              )}
            </button>
          ))}
        </div>

        <header className="px-5 sm:px-8 pt-6 pb-2 flex items-start justify-between gap-3">
          <div className="min-w-0">{title}</div>
          <OrgMenu name={name} logo={logo} person={me ? [personName(me), roleLabel(epcRole(me), me)].filter(Boolean).join(" · ") : null}
            onSettings={manage ? () => router.push(SETTINGS_HREF) : null} onLogout={() => { logout(); router.replace("/login"); }} />
        </header>

        {openGroup && strip.length > 1 && (
          <nav aria-label={openGroup.label} className="md:hidden px-5 sm:px-8 pt-1">
            <div className="flex gap-1 overflow-x-auto border-b border-line">
              {strip.map((t) => {
                const on = t.key === here;
                const b = badgeOf(t.key);
                return (
                  <button key={t.key} type="button" onClick={() => go(t)} aria-current={on ? "page" : undefined} title={t.why}
                    className={["inline-flex items-center gap-1.5 px-3.5 py-2.5 -mb-px border-b-2 text-[13.5px] font-semibold whitespace-nowrap transition-colors",
                      on ? "border-navy text-navy" : "border-transparent text-text-mid hover:text-text"].join(" ")}>
                    {t.why && <span aria-hidden className="inline-flex text-text-muted">{I.lock}</span>}
                    {t.label}
                    {b > 0 && <span className="min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-red-600 text-white text-[10px] font-bold leading-none">{countPill(b)}</span>}
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {children}
        <PlanLockHost />
      </div>
    </div>
  );
}

// The partner's own logo (or its initial) — who is signed in, Settings (owner / admins), Log out.
function OrgMenu({ name, logo, person, onSettings, onLogout }: {
  name: string; logo: string | null; person: string | null; onSettings: (() => void) | null; onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useCloseOnOutsideClick(ref, open, setOpen);
  const avatar = (size: string) => logo ? (
    <img src={orgImageUrl(logo)} alt="" className={`${size} rounded-full bg-white border border-line object-contain p-1`} />
  ) : (
    <div className={`${size} rounded-full text-white grid place-items-center font-display font-bold text-[15px]`} style={{ background: NAVY_ACCENT }} aria-hidden>{(name || "C").slice(0, 1).toUpperCase()}</div>
  );
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={name} className="flex items-center gap-3 rounded-full hover:opacity-90">
        <div className="text-right hidden sm:block min-w-0">
          <div className="text-[13px] font-semibold text-cc-ink truncate max-w-[220px]">{name}</div>
          <div className="text-[11px] text-text-muted truncate max-w-[220px]">{person ?? "Portal"}</div>
        </div>
        {avatar("w-10 h-10")}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-50 w-56 rounded-2xl border border-line bg-white shadow-xl p-2">
          <div className="flex items-center gap-3 px-2 py-2 border-b border-line mb-1">
            {avatar("w-9 h-9 shrink-0")}
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-text truncate">{name}</span>
              {person && <span className="block text-[11.5px] text-text-muted truncate">{person}</span>}
            </span>
          </div>
          {onSettings && <button type="button" onClick={() => { setOpen(false); onSettings(); }} className="w-full text-left px-3 py-2 rounded-xl text-[13.5px] text-text hover:bg-bg-soft">Settings</button>}
          <button type="button" onClick={onLogout} className="w-full text-left px-3 py-2 rounded-xl text-[13.5px] text-red-600 hover:bg-red-50">Log out</button>
        </div>
      )}
    </div>
  );
}
