// POST /api/webhooks/creditfair/<env>/<token>   (env = uat | live)
//
// Credit Fair sends every application / NACH / VKYC / agreement event here.
// Each event is one row in creditfair_webhook_events (key-gated database
// function creditfair_save_webhook, migration 0165; the same body again is
// counted on its row) and answered at once. Live events go into this app's
// own database; UAT events into the TEST database when this server has the
// CREDITFAIR_UAT_SUPABASE_* settings (lib/creditfair-webhook webhookDb), so
// localhost on TEST sees them. A UAT event is never stored in PROD.
// Nothing changes on a loan yet: applying events waits for Credit Fair's answer
// on how to check their Credit-Fair-Signature header (stored as received).
//
// Answers:
//   200 {"status":"OK"}     stored, or the same body again (counted on its row:
//                           Credit Fair's retry, or the same state a second time)
//   404 (empty)             unknown env, token not set on this server (also
//                           logged, by env), or wrong token
//   413 (empty)             body over 1 MB
//   500 {"status":"ERROR"}  not stored (also: the token's hash isn't seeded in
//                           that database, or the UAT database settings are
//                           half set, or missing on a server on PROD) — Credit
//                           Fair sends it again
//   405 (empty)             any method but POST
//
// One database request per event; nothing else is read. This code's own logs
// name the env and the error only: never the link, the token or the body.
// Cloud Run's request log does record the address (with the token): 0165
// deploy step 6 leaves these requests out of it.

import { NextResponse } from "next/server";
import { emptyReply, publicDb } from "@/lib/api";
import { errText } from "@/lib/errors";
import { readBodyCapped, webhookDb, webhookFields, webhookPayload, webhookTokenOk, webhookTokenUnset } from "@/lib/creditfair-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: { env: string; token: string } };

export async function POST(req: Request, { params }: Params) {
  const { env, token } = params;
  if (!webhookTokenOk(env, token)) {
    if (webhookTokenUnset(env)) console.error("[creditfair webhook]", env, "token not set on this server");
    return emptyReply(404);
  }
  try {
    const raw = await readBodyCapped(req);
    if (raw === null) return emptyReply(413);

    const payload = webhookPayload(raw);
    const f = webhookFields(payload, raw);
    const { data, error } = await publicDb(webhookDb(env) ?? undefined).rpc("creditfair_save_webhook", {
      p_env: env,
      p_token: token,
      p_raw_body: raw,
      p_payload: payload,
      p_signature: req.headers.get("credit-fair-signature"),
      p_application_no: f.application_no,
      p_type: f.type,
      p_status: f.status,
      p_unique_id_number: f.unique_id_number,
    });
    const r = (data ?? {}) as { ok?: boolean; error?: string };
    if (error || !r.ok) {
      console.error("[creditfair webhook]", env, error?.message ?? r.error ?? "not_saved");
      return NextResponse.json({ status: "ERROR" }, { status: 500 });
    }
    return NextResponse.json({ status: "OK" });
  } catch (e) {
    console.error("[creditfair webhook]", env, errText(e));
    return NextResponse.json({ status: "ERROR" }, { status: 500 });
  }
}

// OPTIONS too: Next would answer it on its own (204 with the methods). HEAD runs GET.
const postOnly = () => emptyReply(405, { Allow: "POST" });
export const GET = postOnly;
export const PUT = postOnly;
export const PATCH = postOnly;
export const DELETE = postOnly;
export const OPTIONS = postOnly;
