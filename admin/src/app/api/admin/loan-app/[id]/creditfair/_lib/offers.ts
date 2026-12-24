// Credit Fair · Get Offers, kept 10 minutes per server instance (per env and base
// URL): the Send window asks on every opening, and the offers are the merchant's,
// the same for every loan. Only a good list is kept; a failure is asked again.

import { cfOffersOf, type CfOffer } from "@/lib/creditfair-events";
import { callCf, type CfCtx } from "./context";

const KEEP_MS = 10 * 60_000;

type Offers = { offers: CfOffer[]; error: string | null };

const kept = new Map<string, { at: number; offers: CfOffer[] }>();
const reading = new Map<string, Promise<Offers>>();

async function readOffers(ctx: CfCtx): Promise<Offers> {
  const { res, thrown } = await callCf(ctx, "getOffers");
  if (!res) return { offers: [], error: thrown ?? "Credit Fair did not answer." };
  if (!res.ok) return { offers: [], error: res.returnText ?? "Credit Fair did not give the offers." };
  const offers = cfOffersOf(res.data);
  return offers.length ? { offers, error: null } : { offers: [], error: "Credit Fair has no offers for us yet." };
}

/** Get Offers, kept 10 minutes per server instance (env + base URL); `fresh` reads again.
 *  One read at a time is shared by every caller. */
export async function getOffersCached(ctx: CfCtx, opts: { fresh?: boolean } = {}): Promise<Offers> {
  const key = `${ctx.cfg.env}|${ctx.cfg.baseUrl}`;
  const hit = kept.get(key);
  if (!opts.fresh && hit && Date.now() - hit.at < KEEP_MS) return { offers: hit.offers, error: null };
  const running = reading.get(key);
  if (running) return running;
  const p = readOffers(ctx)
    .then((r) => {
      if (!r.error) kept.set(key, { at: Date.now(), offers: r.offers });
      return r;
    })
    .finally(() => reading.delete(key));
  reading.set(key, p);
  return p;
}
