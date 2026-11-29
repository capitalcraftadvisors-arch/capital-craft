// POST /api/epc/insurance/[id]/submit
//
// Marks the insurance application submitted. Like the loan flow, it does NOT
// lock the record — the EPC/admin can revisit and edit; a re-submit just
// refreshes submitted_at. Each submit shows the team a message badge on it
// (epc_last_activity_at, lib/use-epc-updates) and an entry in My Day's
// "Submitted by EPC" + the bell (epc_submitted_at, 0147).

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { errText } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token } = auth;
    const id = params.id;
    if (!UUID_RE.test(id)) return err("Invalid application id.", 400);

    // Submitting puts it in the admin's queue. 'submitted' is no longer a valid
    // status (migration 0047) — an application awaiting our review IS
    // under_review; the admin then moves it to issued / hold / rejected.
    const now = new Date().toISOString();
    const supabase = dbAs(token);
    const { error: updErr } = await supabase
      .from("insurance_applications")
      .update({ status: "under_review", submitted_at: now, epc_last_activity_at: now, epc_submitted_at: now })
      .eq("id", id);
    if (updErr) return err(`Submit failed: ${updErr.message}`, 500);

    return NextResponse.json({ ok: true, status: "under_review", submitted_at: now });
  } catch (e) {
    const msg = errText(e);
    console.error("[insurance/submit] error:", msg);
    return err(msg, 500);
  }
}
