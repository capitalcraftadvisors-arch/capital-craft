// What a new quotation starts from when it comes from a lead or an electricity
// bill (Partner Portal): the customer and the system size. Handed to the page
// that opens next — the standard editor or the EPC's custom template — through
// the tab's sessionStorage (one use, a few minutes at most), so no customer
// detail goes into the address bar.

import { useEffect, useState } from "react";
import { withAutoItems, type QuoteDoc } from "./quote-calc";
import { STANDARD } from "./quotation-brands";

export type QuotePrefill = {
  name: string; mobile?: string | null; address?: string | null; city?: string | null;
  kw?: number | null;
  cost?: number | null; // the project cost incl. GST (a lead's)
  discom?: string | null; state?: string | null; k_number?: string | null;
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

/** A new standard quotation with the details in: the customer, the size (its items follow) and a lead's cost as the price before GST. */
export function withPrefill(doc: QuoteDoc, p: QuotePrefill): QuoteDoc {
  const c = doc.customer;
  return withAutoItems({
    ...doc,
    customer: {
      ...c, name: p.name.trim(), mobile: p.mobile ?? c.mobile,
      billing: (p.address || p.city || "").trim() || c.billing,
      discom: p.discom?.trim() || c.discom, state: p.state || c.state, k_number: p.k_number?.trim() || c.k_number,
    },
    kw: p.kw || doc.kw,
    price: p.cost ? Math.round((p.cost / (1 + STANDARD.gst / 100)) * 100) / 100 : doc.price,
  });
}
