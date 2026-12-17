// POST /api/admin/loan-app/[id]/complete-step-2
//
// Admin-only. Persists the Aadhaar KYC fields captured on Step 2
// (previously returned by /extract-aadhaar) and advances current_step
// from 2 to 3.
//
// The Aadhaar number goes through normalizeAadhaar (15/12/2026 — the old
// header here said the full number is never stored, which was false): 12
// digits → the full number + its masked copy; a masked "xxxxxxxx1234" → the
// masked copy, keeping the full number on file only when its last 4 match;
// anything else → 400. The DOB is stored as toDobText (DD/MM/YYYY, a year-only
// Aadhaar DOB as printed) — the same form every writer of aadhaar_dob uses.

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin, loadLoanRow, strOrNull } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { normalizeAadhaar } from "@/lib/aadhaar-mask";
import { toDobText } from "@/lib/dates";
import { logLoanActivityServer } from "@/lib/loan-activity-server";
import { errText } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireLogin(req, { role: "admin" });
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;

    const appId = params.id;
    if (!UUID_RE.test(appId)) return err("Invalid application id.", 400);

    const body = await req.json().catch(() => ({}));
    const b = body as Record<string, unknown>;

    const aadhaar_name          = strOrNull(b.aadhaar_name);
    const aadhaar_dob           = toDobText(strOrNull(b.aadhaar_dob));
    const aadhaar_gender        = strOrNull(b.aadhaar_gender);
    const aadhaar_care_of       = strOrNull(b.aadhaar_care_of);
    const aadhaar_address       = strOrNull(b.aadhaar_address);
    const aadhaar_front_path    = strOrNull(b.aadhaar_front_path);
    const aadhaar_back_path     = strOrNull(b.aadhaar_back_path);
    const aadhaar_face_path     = strOrNull(b.aadhaar_face_path);

    // Admin-only route — no required-field blocking.
    const supabase = dbAs(token);

    // Idempotence guard: if already past Step 2 we still succeed but
    // don't rewind. Fresh state -> current_step becomes 3.
    const app = await loadLoanRow(supabase, appId, "id, current_step, aadhaar_number");
    if (app instanceof Response) return app;
    if ((app.current_step ?? 1) < 2) {
      return err("Complete Step 1 before Step 2.", 409);
    }

    // 15/12/2026: a masked number used to NULL a full number already on file,
    // and a hand-typed "XXXX XXXX 1234" was stored as "1234".
    const aadhaar = normalizeAadhaar(strOrNull(b.aadhaar_number), app.aadhaar_number);
    if ("error" in aadhaar) return err(aadhaar.error, 400);
    const aadhaar_number        = aadhaar.number;
    const aadhaar_number_masked = aadhaar.masked;

    const nextStep = Math.max(app.current_step ?? 2, 3);

    const { error: updErr } = await supabase
      .from("epc_applications")
      .update({
        aadhaar_name,
        aadhaar_dob,
        aadhaar_gender,
        aadhaar_number,
        aadhaar_number_masked,
        aadhaar_care_of,
        aadhaar_address,
        aadhaar_front_path,
        aadhaar_back_path,
        aadhaar_face_path,
        kyc_extracted_at: new Date().toISOString(),
        current_step: nextStep,
      })
      .eq("id", appId);
    if (updErr) return err(`Save failed: ${updErr.message}`, 500);

    // Append-only activity trail (migration 0042). Best-effort.
    await logLoanActivityServer(supabase, appId, "step_completed", claims.business_id ?? null, { step: 2 });

    return NextResponse.json({ ok: true, next_step: nextStep });
  } catch (e) {
    const msg = errText(e);
    console.error("[complete-step-2] error:", msg);
    return err(msg, 500);
  }
}
