// Plan upgrade requests (0151). An EPC's owner or Admin login asks for Max or
// Ultra from the Partner Portal (a plan card's Upgrade, or a locked feature's
// pop-up); the request waits in the main admin's Pendings → Approve (the plan is
// set, with WhatsApp + Invoices on) or Decline. One pending request per EPC —
// asking again replaces its plan.
// The EPC side reads its pending request once (kept for a while in the tab) and
// tells the open plan cards / pop-ups when it sends one. No polling.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { getCached, setCached } from "./list-cache";
import type { PlanKey } from "./subscription";

export type PlanRequest = { id: string; plan: PlanKey; created_at: string };
const TTL = 15 * 60_000;
const key = () => `plan.request.${getBusiness()?.id ?? ""}`;
const listeners = new Set<(r: PlanRequest) => void>();

/** The signed-in EPC's pending request, or null. */
export async function fetchPlanRequest(): Promise<PlanRequest | null> {
  const hit = getCached<{ r: PlanRequest | null }>(key(), TTL);
  if (hit) return hit.r;
  const { data, error } = await supabase().from("epc_plan_requests").select("id, plan, created_at").eq("status", "pending").maybeSingle();
  if (error) throw error;
  const r = (data as PlanRequest | null) ?? null;
  setCached(key(), { r });
  return r;
}

/** Hear about a request sent from anywhere on the page (the plan cards follow the pop-up). */
export function onPlanRequest(f: (r: PlanRequest) => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

const ERROR: Record<string, string> = {
  not_allowed: "Only the owner or an Admin login can upgrade the plan.",
  already_on_plan: "You're already on this plan.",
};

/** Send (or replace) the EPC's request → the request, or the reason it failed. */
export async function requestPlan(plan: PlanKey): Promise<{ r: PlanRequest } | { error: string }> {
  const { data, error } = await supabase().rpc("epc_request_plan", { p_plan: plan });
  if (error) return { error: ERROR[error.message] ?? error.message };
  const r: PlanRequest = { id: String(data), plan, created_at: new Date().toISOString() };
  setCached(key(), { r });
  listeners.forEach((f) => f(r));
  return { r };
}

/** The main admin's Approve / Decline (Pendings) → null, or the error. */
export async function decidePlanRequest(id: string, approve: boolean): Promise<string | null> {
  const { error } = await supabase().rpc("admin_plan_request_decide", { p_id: id, p_approve: approve });
  return error ? error.message : null;
}
