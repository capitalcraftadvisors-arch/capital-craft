// Paid features an EPC has (epc_subscriptions, 0128 / 0129) — WhatsApp and
// Invoices, each until an optional end date. CC switches them on per EPC from the
// EPC profile; until then (or after the end date) the buttons show a lock
// (SUBSCRIPTION_MSG). The server checks again on every invoice / WhatsApp action
// (epc_has_feature). One small read, kept for a while in the tab.

import { supabase } from "./supabase";
import { getBusiness, type Business } from "./auth";
import { CUSTOM_LOCKED_MSG, CUSTOM_PLAN_LOCKED_MSG, PLAN_LOCKED_MSG, SUBSCRIPTION_MSG } from "./custom-template";
import { getCached, setCached } from "./list-cache";
import { ALL_FREE } from "./plan-free";
import { inrPlain } from "./money";

export { SUBSCRIPTION_MSG, PLAN_LOCKED_MSG } from "./custom-template";
export { ALL_FREE } from "./plan-free";

export type Feature = "whatsapp" | "invoices";
export type Subscription = { whatsapp: boolean; invoices: boolean; valid_until: string | null };
const NONE: Subscription = { whatsapp: false, invoices: false, valid_until: null };
const FREE: Subscription = { whatsapp: true, invoices: true, valid_until: null };
const TTL = 15 * 60_000;

/** On, and not past its end date (India time). */
export function hasFeature(s: Subscription | null | undefined, f: Feature): boolean {
  if (!s || !s[f]) return false;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()); // YYYY-MM-DD
  return !s.valid_until || s.valid_until >= today;
}

/** The signed-in EPC's subscription (in the free period: everything on, no read). */
export async function fetchSubscription(): Promise<Subscription> {
  if (ALL_FREE) return FREE;
  const key = `subscription.${getBusiness()?.id ?? ""}`;
  const hit = getCached<Subscription>(key, TTL);
  if (hit) return hit;
  const { data } = await supabase().from("epc_subscriptions").select("whatsapp, invoices, valid_until").maybeSingle();
  const s = (data as Subscription | null) ?? NONE;
  setCached(key, s);
  return s;
}

/** Does the signed-in EPC have WhatsApp today? */
export const fetchWhatsAppOn = async () => hasFeature(await fetchSubscription(), "whatsapp");

// ── The Partner Portal plans (the user, 07/12/2026) ──────────────────────────
//   Pro    FREE (was ₹499)          1 user — the basics
//   Max    ₹799 / month (₹1,499)    3 users — + own quotation template, GST invoices,
//                                   WhatsApp, quotation from a bill photo
//   Ultra  ₹2,499 / month, or ₹1,999 / month billed annually (the user, 17/12/2026)
//                                   unlimited users — + the connected flow (lead →
//                                   quotation → invoice → project), Business Insights,
//                                   dedicated support
// For now EPCs see only Ultra, free — the whole portal, so they get used to it
// before plans are charged (the user, 09/12/2026); Pro and Max stay for later.
// Every EPC is on the plans (10/12/2026; Pri Solars first, 07/12). In the free
// period (lib/plan-free) every EPC is on Ultra; after it, each EPC's plan is
// epc_subscriptions.plan (0150, set by the main admin; none = Pro). WhatsApp,
// Invoices and the custom template also keep their own switches, which the server
// checks; picking Max or Ultra turns WhatsApp and Invoices on (SubscriptionCard).
export type PlanKey = "pro" | "max" | "ultra";
export type PlanFeature = "custom_template" | "invoices" | "whatsapp" | "bill_photo" | "flow" | "insights" | "support";

export const PLAN_KEYS: PlanKey[] = ["pro", "max", "ultra"];
export const PLAN_NAME: Record<PlanKey, string> = { pro: "Pro", max: "Max", ultra: "Ultra" };
/** Monthly price (₹), billed monthly; 0 = free. */
export const PLAN_PRICE: Record<PlanKey, number> = { pro: 0, max: 799, ultra: 2499 };
/** Ultra billed annually: the monthly price (₹), paid for the whole year at once. */
export const ANNUAL_PRICE = 1999;
/** "₹2,499 / month" or "Free". */
export const planPriceText = (p: PlanKey): string => (PLAN_PRICE[p] ? `₹${inrPlain(PLAN_PRICE[p])} / month` : "Free");
/** Logins a plan includes, the owner's counted. */
export const PLAN_USERS: Record<PlanKey, number> = { pro: 1, max: 3, ultra: Infinity };

const MAX_ADDS: PlanFeature[] = ["custom_template", "invoices", "whatsapp", "bill_photo"];
const PLAN_HAS: Record<PlanKey, ReadonlySet<PlanFeature>> = {
  pro: new Set<PlanFeature>(),
  max: new Set<PlanFeature>(MAX_ADDS),
  ultra: new Set<PlanFeature>([...MAX_ADDS, "flow", "insights", "support"]),
};
// Not built yet: locked on every plan until their pages exist (none now — Business Insights is built, 07/12).
const NOT_BUILT: ReadonlySet<PlanFeature> = new Set<PlanFeature>();

/** On the plans (the grouped sidebar + the plan locks): every signed-in EPC. */
export const planOn = (me: Business | null | undefined): boolean => !!me;

/** This EPC's plan: Ultra in the free period, else its own (none picked = Pro). */
export const planOf = (me: Business | null | undefined): PlanKey => (ALL_FREE ? "ultra" : me?.plan ?? "pro");

/** Plan order: pro 0 < max 1 < ultra 2. */
export const planRank = (p: PlanKey): number => PLAN_KEYS.indexOf(p);

/** Built (a page / button exists) — the not-built ones stay locked on every plan. */
export const planBuilt = (f: PlanFeature): boolean => !NOT_BUILT.has(f);

/** The first plan that has `f`. */
export const planFor = (f: PlanFeature): PlanKey => (PLAN_HAS.max.has(f) ? "max" : "ultra");

/** A plan feature this EPC can't use. */
export function planLocked(me: Business | null | undefined, f: PlanFeature): boolean {
  return planOn(me) && (NOT_BUILT.has(f) || !PLAN_HAS[planOf(me)].has(f));
}

/** Staff logins this EPC may add on its plan (its owner is the first user); Infinity off the plans. */
export function staffLimit(me: Business | null | undefined): number {
  return planOn(me) ? PLAN_USERS[planOf(me)] - 1 : Infinity;
}

/** What a locked paid button says (WhatsApp, Invoices). */
export const lockedMsg = (me: Business | null | undefined = getBusiness()): string => (planOn(me) ? PLAN_LOCKED_MSG : SUBSCRIPTION_MSG);
/** What a ready-but-locked custom template says. */
export const customLockedMsg = (me: Business | null | undefined = getBusiness()): string => (planOn(me) ? CUSTOM_PLAN_LOCKED_MSG : CUSTOM_LOCKED_MSG);
