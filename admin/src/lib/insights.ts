// Business Insights (0152) — the Partner Portal's analytics for an EPC on the Ultra
// plan: one epc_insights call returns every figure the four insights pages show
// (counts, sums, monthly series — never rows). Read when an insights page opens,
// kept for a while in the tab per period, so moving between the pages or periods
// reads nothing new. No refetch on focus, no polling.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { getCached, setCached } from "./list-cache";
import type { LeadStatus } from "./leads";
import type { QuoteStatus } from "./quotes";
import type { PaymentMode, ProjectStage } from "./projects";

/** The period an insights page covers: the last N calendar months, or all time (null). */
export type InsightsPeriod = 3 | 6 | 12 | null;
export const INSIGHT_PERIODS: { key: InsightsPeriod; label: string }[] = [
  { key: 3, label: "3 months" }, { key: 6, label: "6 months" }, { key: 12, label: "12 months" }, { key: null, label: "All time" },
];

type Keyed = { key: string | null; total: number; won: number };
export type Insights = {
  since: string | null; today: string;
  leads: {
    total: number; status: Record<Exclude<LeadStatus, "follow_up">, number> & { follow_up?: number }; // follow_up from 0164
    pipeline_value: number; won_value: number; won_kw: number; followups_due: number;
    by_source: Keyed[]; by_owner: Keyed[]; by_city: Keyed[];
    monthly: { m: string; total: number; won: number }[];
  };
  quotes: {
    total: number; status: Record<QuoteStatus, number>;
    value: number; accepted_value: number; kw: number; accepted_kw: number;
    by_segment: { key: "residential" | "commercial"; total: number; value: number; kw: number; accepted: number }[];
    by_size: { upto3: number; to5: number; to10: number; to50: number; above50: number };
    monthly: { m: string; total: number; value: number; accepted: number }[];
  };
  projects: {
    total: number; kw: number;
    stages: Partial<Record<ProjectStage, number>>; modes: Partial<Record<PaymentMode, number>>;
    value: number; received: number; outstanding: number; overdue_n: number; overdue_amount: number;
    by_source: Partial<Record<"customer" | "lender", number>>;
    monthly: { m: string; total: number; kw: number; received: number }[];
  };
  invoices: { total: number; value: number; gst: number; monthly: { m: string; value: number }[] };
  loans: {
    total: number; drafts: number; review: number; approved: number; rejected: number; disbursed_n: number;
    project_cost: number; applied: number; sanctioned: number; disbursed: number; tat_days: number | null;
    by_lender: { key: string; total: number; sanctioned: number }[];
    monthly: { m: string; total: number; approved: number }[];
  };
};

const TTL = 15 * 60_000;
// Per login (the company and the staff member): two logins of a company in one tab never share figures.
const key = (p: InsightsPeriod) => `insights.${getBusiness()?.id ?? ""}.${getBusiness()?.member?.id ?? ""}.${p ?? "all"}`;

// The period picked last (kept while the tab is open, so every insights page opens on it).
let lastPeriod: InsightsPeriod = 12;
export const insightsPeriod = () => lastPeriod;
export const setInsightsPeriod = (p: InsightsPeriod) => { lastPeriod = p; };

/** The signed-in EPC's figures for a period (Ultra only — the server checks too). */
export async function fetchInsights(p: InsightsPeriod): Promise<Insights> {
  const hit = getCached<Insights>(key(p), TTL);
  if (hit) return hit;
  const { data, error } = await supabase().rpc("epc_insights", { p_months: p });
  if (error) throw new Error(/plan_locked/.test(error.message) ? "Business Insights is on the Ultra plan." : error.message);
  const v = data as Insights;
  setCached(key(p), v);
  return v;
}

/** "Dec" / "Dec 26" for a "YYYY-MM" month (the year once it differs from today's). */
export function monthLabel(m: string, today: string): string {
  const [y, mo] = m.split("-").map(Number);
  const name = new Date(Date.UTC(y, mo - 1, 1)).toLocaleString("en-IN", { month: "short", timeZone: "UTC" });
  return y === Number(today.slice(0, 4)) ? name : `${name} ${String(y).slice(2)}`;
}

/** "42%" — a share, whole percent; null when there's nothing to divide by. */
export const pct = (part: number, whole: number): string | null => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : null);
