// The signed-in EPC's quotation template (storage_path + next serial no.) — one
// lookup shared by the dashboard (shows the builder only when there is one) and
// the builder page (picks the form), so opening the builder from the dashboard
// costs no extra request. Cached per business, like fetchEpcName.

import { supabase } from "./supabase";
import { getBusiness } from "./auth";
import { SARVATRA } from "./quotation-brands";

// ready_at / unlocked: CC's Ready + Unlock of the custom template (0122, lib/custom-template).
export type QuoteTemplate = { storage_path: string; serial_next: number | null; ready_at: string | null; unlocked: boolean | null };

/** Sustera flow v3 (19/12/2026): the gozerobils builder's company — its Quotations are the
 *  three documents, and the PCR + agreement make the project (0164 epc_flow_v3). */
export const isFlowV3 = (t: { storage_path?: string | null } | null | undefined) => t?.storage_path === SARVATRA.key;

// The read in flight is shared, so pages opening together ask once.
let cached: { id: string; tpl: Promise<QuoteTemplate | null> } | null = null;

/** The next serial no. moved on (a quotation downloaded): the next read asks again. */
export function forgetQuoteTemplate() { cached = null; }

/** A saved quotation used serial no. n - 1: the kept copy moves on to n, with no read. */
export function keepQuoteSerial(n: number) {
  if (!cached || cached.id !== (getBusiness()?.id ?? "")) return;
  cached.tpl = cached.tpl.then((t) => t && { ...t, serial_next: Math.max(t.serial_next ?? 1, n) });
}

/** null = no template. `fresh` re-reads (the dashboard, on each load). Throws if the read fails. */
export function fetchQuoteTemplate(fresh = false): Promise<QuoteTemplate | null> {
  const id = getBusiness()?.id ?? "";
  if (!fresh && cached?.id === id) return cached.tpl;
  const tpl = (async () => {
    const { data, error } = await supabase().from("epc_quotation_templates")
      .select("storage_path, serial_next, ready_at, unlocked").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return data as QuoteTemplate | null;
  })();
  const mine = { id, tpl };
  cached = mine;
  tpl.catch(() => { if (cached === mine) cached = null; }); // a failed read is asked again next time
  return tpl;
}
