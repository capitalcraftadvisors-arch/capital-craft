// POST /api/admin/loan-app/[id]/creditfair/[action]
//
// The Capital Craft team's Credit Fair calls for one loan (admin login; the main
// admin for "clear"). One file dispatches, one request per step, so no request
// runs long enough for a Cloud Run timeout:
//   preview                     what will be sent, what is missing, the offers, the steps (no write)
//   create coapp bank document  the Send window's steps, in order; each claimed, called once,
//   ebill consent               its result saved (0167), so Send continues from the first unfinished
//   refresh                     fetch-loan-status, only on the team's click (status comes by webhook)
//   offers offer                Get Offers; change the offer
//   da references               DA confirmation (once only), add references
//   clear                       the main admin clears a Create / DA that got no clear answer
// The actions are in _lib/actions.ts. Credit Fair not set up (no key on this
// server) → 503 "Credit Fair is not set up." and nothing is read.
// Build contract: creditfair-api/stage3-5-spec.md section 6.

import type { NextRequest } from "next/server";
import { err } from "@/lib/api";
import { errText } from "@/lib/errors";
import { ACTIONS } from "../_lib/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// No maxDuration: on Cloud Run the service's own request timeout applies. One step's call runs at
// most lib/creditfair CF_LONGEST_CALL_MS (6 minutes in relay mode, on a laptop with no such limit);
// 0167 takes a claim back only after 7 minutes.

export async function POST(req: NextRequest, { params }: { params: { id: string; action: string } }) {
  const action = params.action;
  const run = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!run) return err("Not found.", 404);
  try {
    return await run(req, params.id);
  } catch (e) {
    // The error only: never a body.
    console.error("[creditfair]", action, errText(e));
    return err(errText(e), 500);
  }
}
