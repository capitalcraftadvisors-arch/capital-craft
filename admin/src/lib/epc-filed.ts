"use client";

// Files the EPC submitted on its portal (0147 epc_submitted_at): a loan
// application's first submit (new) or an edit re-submit (updated), an insurance
// application's submit. Shown on the team's My Day ("Submitted by EPC") and in
// the bell for 14 days, until each person marks it read (lib/epc-alerts).

import { epcAlertStore } from "./epc-alerts";

/** Add to an epc_applications select (insurance: epc_submitted_at alone). */
export const EPC_FILED_COLS = "epc_submitted_at, epc_updated_at";
export const EPC_FILED_DAYS = 14;

export type EpcFiled = {
  id: string; source: "loan" | "insurance"; name: string; epc: string | null;
  at: string; updated: boolean; // updated = a loan's edit re-submit
  href: string;
};

/** A file the EPC submitted in the last 14 days, else null. */
export function epcFiledOf(r: Record<string, any>, source: EpcFiled["source"], name: string, epc: string | null): EpcFiled | null {
  const at = r.epc_submitted_at as string | null | undefined;
  if (!at || Date.now() - new Date(at).getTime() > EPC_FILED_DAYS * 86_400_000) return null;
  return {
    id: r.id, source, name, epc, at,
    updated: !!r.epc_updated_at && r.epc_updated_at >= at, // the edit re-submit stamps both at once
    href: source === "loan" ? `/admin/app/${r.id}/view` : `/admin/insurance/${r.id}/view`,
  };
}

const store = epcAlertStore<EpcFiled>("epcfiled");
export const readEpcFiled = store.read;
export const publishEpcFiled = store.publish;
export const onEpcFiled = store.on;
export const markEpcFiledRead = store.markRead;
export const useUnreadEpcFiled = store.useUnread;
