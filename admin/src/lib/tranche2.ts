"use client";

// 2nd-tranche documents from the EPC's partner portal: 0125 stamps
// epc_applications.tranche2_epc_at / tranche2_docs on its uploads, 0138
// tranche2_submitted_at when it presses Send. The bell's red count and My Day's
// "2nd tranche received" list are built from loan rows a page ALREADY loads —
// kept in this browser, read per person (lib/epc-alerts).

import { COMPLETION_CATEGORIES } from "@/lib/disbursement";
import { epcAlertStore } from "@/lib/epc-alerts";

/** Add to an epc_applications select (with the 42703 fallback until 0125 / 0138 are everywhere). */
export const TRANCHE2_COLS = "tranche2_epc_at, tranche2_docs, tranche2_submitted_at";
export const TRANCHE2_TOTAL = COMPLETION_CATEGORIES.length;

/** `at` = the EPC's latest upload or Send. `lender` = the approving lender (the email). */
export type Tranche2 = { id: string; name: string; epc: string | null; lender: string | null; at: string; docs: number };

/** A loan whose EPC uploaded or sent 2nd-tranche documents and whose 2nd disbursement isn't entered yet. */
export function tranche2Of(r: Record<string, any>, name: string, epc: string | null): Tranche2 | null {
  const at = [r.tranche2_epc_at, r.tranche2_submitted_at].filter(Boolean).sort().pop() as string | undefined;
  if (!at || r.second_disbursement_amount != null) return null;
  return { id: r.id, name, epc, lender: r.approved_lender ?? null, at, docs: Number(r.tranche2_docs) || 0 };
}

export const tranche2Href = (id: string) => `/admin/app/${id}/view?tab=second`;

// The browser list and "Mark read" (keys cc_tranche2 / cc_tranche2_read, as before).
const store = epcAlertStore<Tranche2>("tranche2");
export const readTranche2 = store.read;
/** Save the list a page just loaded and tell the bell (same tab). CC accounts only. */
export const publishTranche2 = store.publish;
export const onTranche2 = store.on;
/** Marks these cases read — they leave this person's list and bell. */
export const markTranche2Read = store.markRead;
/** The cases not marked read since the EPC's latest upload / Send — live across the list and the bell. */
export const useUnreadTranche2 = store.useUnread;
