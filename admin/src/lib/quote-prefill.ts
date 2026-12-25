// What a new quotation starts from when it comes from a lead or an electricity
// bill (Partner Portal): the customer and the system size. Handed to the page
// that opens next — the standard editor or the EPC's custom template — through
// the tab's sessionStorage (one use, a few minutes at most), so no customer
// detail goes into the address bar. lead_id (flow v3): the lead it was made from —
// saved on the quotation, which marks the lead Quotation sent (0164); lead_won says a
// Quotation won lead's move (0168). A lead's site details (0171): its connection and the
// panel / inverter brands the customer prefers.

import { useEffect, useState } from "react";
import { withAutoItems, type QuoteDoc } from "./quote-calc";
import { STANDARD } from "./quotation-brands";
import type { ConnectionPhase } from "./leads";

export type QuotePrefill = {
  name: string; mobile?: string | null; email?: string | null;
  address?: string | null; city?: string | null; pincode?: string | null;
  kw?: number | null;
  cost?: number | null; // the project cost incl. GST (from the e-bill quotation)
  discom?: string | null; state?: string | null; k_number?: string | null;
  sanctioned_kw?: number | null; domestic?: boolean | null; // from the bill
  lead_id?: string | null;
  lead_won?: boolean | null; // flow v3: the lead is Quotation won; once this quotation is saved it moves to Quotations in 5 minutes (0168)
  phase?: ConnectionPhase | null; panel_brand?: string | null; inverter_brand?: string | null; // the lead's (0171)
};

const KEY = "cc.quotePrefill";
const TTL = 5 * 60_000;

/** Hands the details to the quotation page about to open. */
export function handQuotePrefill(p: QuotePrefill) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), p })); } catch { /* the page opens empty */ }
}

function read(): QuotePrefill | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || "null") as { at: number; p: QuotePrefill } | null;
    return v && Date.now() - v.at < TTL ? v.p : null;
  } catch { return null; }
}

/** The handed details, read once on mount and then removed. */
export function useQuotePrefill(): QuotePrefill | null {
  const [p] = useState(read);
  useEffect(() => {
    // After the mount (React may mount twice in development): the next new quotation starts empty.
    const t = setTimeout(() => { try { sessionStorage.removeItem(KEY); } catch { /* nothing to remove */ } }, 0);
    return () => clearTimeout(t);
  }, []);
  return p;
}

// The address (else the city), with the PIN code when it isn't in it already.
function billingOf(p: QuotePrefill): string {
  const base = (p.address || p.city || "").trim();
  const pin = p.pincode?.trim();
  return pin && !base.includes(pin) ? [base, pin].filter(Boolean).join(" - ") : base;
}

/** A new standard quotation with the details in: the customer, the size and phase (its items follow), the
 *  module and inverter makes, and the cost as the price before GST. */
export function withPrefill(doc: QuoteDoc, p: QuotePrefill): QuoteDoc {
  const c = doc.customer;
  const make = (key: string) => (key === "std_module" ? p.panel_brand : key === "std_inverter" ? p.inverter_brand : null)?.trim();
  return withAutoItems({
    ...doc,
    customer: {
      ...c, name: p.name.trim(), mobile: p.mobile ?? c.mobile, email: p.email?.trim() || c.email,
      billing: billingOf(p) || c.billing,
      discom: p.discom?.trim() || c.discom, state: p.state || c.state, k_number: p.k_number?.trim() || c.k_number,
    },
    kw: p.kw || doc.kw,
    phase: p.phase ? STANDARD.phases[p.phase === "three" ? 1 : 0] : doc.phase,
    items: doc.items.map((it) => (make(it.key ?? "") ? { ...it, make: make(it.key ?? "")! } : it)),
    price: p.cost ? Math.round((p.cost / (1 + STANDARD.gst / 100)) * 100) / 100 : doc.price,
  });
}
