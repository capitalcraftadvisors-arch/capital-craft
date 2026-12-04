// Paid features an EPC has (epc_subscriptions, 0128 / 0129) — WhatsApp and
// Invoices, each until an optional end date. CC switches them on per EPC from the
// EPC profile; until then (or after the end date) the buttons show a lock
// (SUBSCRIPTION_MSG). The server checks again on every invoice / WhatsApp action
// (epc_has_feature). One small read, kept for a while in the tab.

import { supabase } from "./supabase";
import { getBusiness, type Business } from "./auth";
import { CUSTOM_LOCKED_MSG, CUSTOM_PLAN_LOCKED_MSG, PLAN_LOCKED_MSG, SUBSCRIPTION_MSG } from "./custom-template";
import { getCached, setCached } from "./list-cache";

export { SUBSCRIPTION_MSG, PLAN_LOCKED_MSG } from "./custom-template";

export type Feature = "whatsapp" | "invoices";
export type Subscription = { whatsapp: boolean; invoices: boolean; valid_until: string | null };
const NONE: Subscription = { whatsapp: false, invoices: false, valid_until: null };
const TTL = 15 * 60_000;

/** On, and not past its end date (India time). */
export function hasFeature(s: Subscription | null | undefined, f: Feature): boolean {
  if (!s || !s[f]) return false;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()); // YYYY-MM-DD
  return !s.valid_until || s.valid_until >= today;
}

/** The signed-in EPC's subscription. */
export async function fetchSubscription(): Promise<Subscription> {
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

// ── The Partner Portal plan (the user, 02/12/2026) ───────────────────────────
// Free for every registered EPC: Business profile, Basic dashboard, Quotation
// Builder, EMI Calculator, Basic lead management, Invoice generation, Basic
// project tracking, Access to financial services. Everything else is locked and
// says to contact the Capital Craft team. For now only the demo EPC (Pri Solars,
// is_demo) is on the plan — every other EPC is unchanged.
// WhatsApp, Invoices and the custom template keep their own switches (CC unlocks
// them per EPC, and the server checks them); the features below have no switch
// yet, so on the plan they are simply locked.
export type PlanFeature = "customer_db" | "insights" | "reports" | "bill_photo";
const PLAN_LOCKED: ReadonlySet<PlanFeature> = new Set<PlanFeature>(["customer_db", "insights", "reports", "bill_photo"]);

/** Team logins the plan includes (the user, 04/12/2026); adding more is locked. */
export const PLAN_TEAM_LIMIT = 2;

/** On the plan (the grouped sidebar + the plan locks). */
export const planOn = (me: Business | null | undefined): boolean => !!me?.is_demo;

/** A plan feature this EPC can't use. */
export function planLocked(me: Business | null | undefined, f: PlanFeature): boolean {
  return planOn(me) && PLAN_LOCKED.has(f);
}

/** What a locked paid button says (WhatsApp, Invoices). */
export const lockedMsg = (me: Business | null | undefined = getBusiness()): string => (planOn(me) ? PLAN_LOCKED_MSG : SUBSCRIPTION_MSG);
/** What a ready-but-locked custom template says. */
export const customLockedMsg = (me: Business | null | undefined = getBusiness()): string => (planOn(me) ? CUSTOM_PLAN_LOCKED_MSG : CUSTOM_LOCKED_MSG);
