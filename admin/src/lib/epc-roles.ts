// EPC staff roles (0119 / 0120 / 0128 / 0162) in the partner portal — what the
// signed-in person may do. The owner (the company's own login) has no member; a
// staff login carries business.member. The database enforces the same rules
// (epc_member_role / epc_has_module / epc_sees_all, 0162); these only decide what
// the portal shows.
//
// Team roles (the user, 18/12/2026):
//   CEO      — more than one allowed; every feature, everyone's work, runs the team.
//   Manager  — (ADMIN) runs the team (not CEOs / Managers); features as ticked.
//   Sales    — features as ticked.
//   Viewer   — sees, doesn't change; features as ticked.
//   Site staff — only the projects given to them.
// Each person (not CEO / Site staff) has feature ticks (modules) and a switch:
// everyone's work, or only their own (sees_all).

import type { Business } from "./auth";

export type EpcRole = "OWNER" | "CEO" | "ADMIN" | "SALES" | "VIEWER" | "SITE";
export type StaffRole = Exclude<EpcRole, "OWNER">;
export type EpcModule = "leads" | "quotes" | "projects" | "invoices" | "loans" | "documents" | "insurance" | "emi" | "insights";

export const STAFF_ROLES: StaffRole[] = ["CEO", "ADMIN", "SALES", "VIEWER", "SITE"];
// The owner is the company's own login: User 1, its CEO (the user, 17/12/2026).
export const ROLE_LABEL: Record<EpcRole, string> = { OWNER: "CEO", CEO: "CEO", ADMIN: "Admin", SALES: "Sales", VIEWER: "Viewer", SITE: "Site staff" };
/** The features a person can be given, in the order the Team Members form lists them. */
export const EPC_MODULES: { key: EpcModule; label: string }[] = [
  { key: "leads", label: "Leads" }, { key: "quotes", label: "Quotations" }, { key: "projects", label: "Projects" },
  { key: "invoices", label: "Invoices" }, { key: "loans", label: "Loans" }, { key: "documents", label: "Document pending" },
  { key: "insurance", label: "Insurance" }, { key: "emi", label: "EMI calculator" }, { key: "insights", label: "Business Insights" },
];
export const ALL_MODULES: EpcModule[] = EPC_MODULES.map((m) => m.key);
/** Whose work a new person sees until it is changed: Managers and Viewers everyone's, Sales their own. */
export const SEES_ALL_DEFAULT: Record<StaffRole, boolean> = { CEO: true, ADMIN: true, SALES: false, VIEWER: true, SITE: false };

export const epcRole = (b: Business | null | undefined): EpcRole => (b?.member ? b.member.role : "OWNER");
/** The company's own login or a CEO: everything. */
export const isCeo = (b: Business | null | undefined) => ["OWNER", "CEO"].includes(epcRole(b));
/** Business profile, Team Members, bank details. */
export const canManageOrg = (b: Business | null | undefined) => ["OWNER", "CEO", "ADMIN"].includes(epcRole(b));
/** Create / change loans, insurance, quotations, leads. */
export const canWork = (b: Business | null | undefined) => !["VIEWER", "SITE"].includes(epcRole(b));
/** A feature ticked for this person (CEOs have all; Site staff only their projects). */
export const hasModule = (b: Business | null | undefined, m: EpcModule) =>
  isCeo(b) || (!!b?.member && b.member.role !== "SITE" && b.member.modules.includes(m));
/** Sees everyone's work (CEOs always), else only their own. */
export const seesAll = (b: Business | null | undefined) => isCeo(b) || (!!b?.member && b.member.role !== "SITE" && !!b.member.sees_all);
/** Removes / cancels anyone's records: the owner, CEOs and Managers who see everyone's work. */
export const canRemoveAny = (b: Business | null | undefined) => canManageOrg(b) && seesAll(b);
/** Partner Portal v2 (leads, projects, Site staff, WhatsApp, …) — every EPC (10/12/2026; epc_portal_v2, 0154). */
export const portalV2 = (b: Business | null | undefined) => !!b;
/** Site staff (0128): their projects only. */
export const isSiteStaff = (b: Business | null | undefined) => epcRole(b) === "SITE";
/** A role's name in the portal — Portal v2 calls Admin "Manager". */
export const roleLabel = (r: EpcRole, b: Business | null | undefined) => (r === "ADMIN" && portalV2(b) ? "Manager" : ROLE_LABEL[r]);
/** The roles a person may give: a CEO any; a Manager Sales, Viewer and Site staff. */
export const staffRoles = (b: Business | null | undefined): StaffRole[] =>
  STAFF_ROLES.filter((r) => isCeo(b) || (r !== "CEO" && r !== "ADMIN"));
/** The signed-in person's name (a staff member's own, else the company contact's). */
export const personName = (b: Business | null | undefined) => (b?.member?.name || b?.contact_name || "").trim();
