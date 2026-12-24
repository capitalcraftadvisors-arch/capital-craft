// /api/creditfair/uat-relay/<Credit Fair path>   (on the PROD server)
//
// Credit Fair's UAT takes calls only from our fixed IP, so a laptop's UAT calls
// (lib/creditfair relay mode) come here and go on to https://mconnectuat.creditfair.in
// (lib/creditfair-relay: UAT only, never live).
//
// Answers:
//   404 (empty)   x-relay-key missing or wrong, CREDITFAIR_RELAY_KEY not set on this
//                 server, or a path lib/creditfair doesn't call
//   405 (empty)   a method that path isn't called with (Allow: its method)
//   413 (empty)   body over 20 MB
//   502 / 504     Credit Fair did not answer / took over 60 s (empty)
//   otherwise     Credit Fair's own status and body, as they are
//
// No database is touched. The logs name only the path and what went wrong:
// never a body, a header or the query.

import { NextResponse } from "next/server";
import { emptyReply } from "@/lib/api";
import { isTimeout } from "@/lib/creditfair";
import { readBodyCapped } from "@/lib/creditfair-webhook";
import {
  CF_RELAY_MAX_BYTES, CF_RELAY_TIMEOUT_MS, NO_BODY_STATUS, relayEndpoint, relayHeaders, relayKeyOk, relayUrl,
} from "@/lib/creditfair-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: { path: string[] } };

async function relay(req: Request, { params }: Params) {
  if (!relayKeyOk(req.headers)) return emptyReply(404);
  const endpoint = relayEndpoint(params.path);
  if (!endpoint) return emptyReply(404);
  if (req.method !== endpoint.method) return emptyReply(405, { Allow: endpoint.method });

  let body: string | undefined;
  if (endpoint.method === "POST") {
    const raw = await readBodyCapped(req, CF_RELAY_MAX_BYTES);
    if (raw === null) return emptyReply(413);
    body = raw || undefined;
  }

  try {
    const res = await fetch(relayUrl(endpoint, new URL(req.url).search), {
      method: endpoint.method,
      headers: relayHeaders(req.headers, body !== undefined),
      body,
      signal: AbortSignal.timeout(CF_RELAY_TIMEOUT_MS),
      redirect: "manual",
      cache: "no-store",
    });
    const out = NO_BODY_STATUS.has(res.status) ? null : await res.arrayBuffer();
    return new NextResponse(out, {
      status: res.status,
      headers: { "Content-Type": res.headers.get("content-type") ?? "application/json", "Cache-Control": "no-store" },
    });
  } catch (e) {
    console.error("[creditfair relay]", endpoint.path, isTimeout(e) ? "timed out" : "no answer");
    return emptyReply(isTimeout(e) ? 504 : 502);
  }
}

// Every method, OPTIONS too (Next would answer it on its own, 204 with the methods,
// before the key is checked). HEAD runs GET.
export const GET = relay;
export const POST = relay;
export const PUT = relay;
export const PATCH = relay;
export const DELETE = relay;
export const OPTIONS = relay;
