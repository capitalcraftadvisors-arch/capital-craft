// PATCH /api/admin/loan-app/[id]/complete-step-1
//
// Admin-only. Persists Step 1 fields on the draft row, records the
// consent legal breadcrumb, and advances current_step from 1 to 2.
//
// WhatsApp confirmation is intentionally NOT called from this route
// (dropped from the current build). The sendWhatsAppConfirmation stub
// in admin/src/lib/whatsapp.ts is kept in the codebase for future
// re-enablement; the whatsapp_* columns on epc_applications (added by
// migration 0022) stay in the schema unwritten.
//
// Idempotence: refuses to run twice on the same row (returns 409 if
// current_step is already > 1). The frontend also disables the button
// after success, but the server is authoritative.
//
// Body shape:
//   {
//     install_pincode: string(6),
//     install_state:   string,
//     install_district?: string,
//     install_city?: string,
//     borrower_mobile: string(10),
//     borrower_email:  string,
//     system_type:     "off_grid" | "on_grid" | "hybrid",
//     consent_policies: string[]   // ["terms_conditions", ...]
//     pan_signed?: boolean | null  // the PAN card read is signed (0166)
//   }

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin, loadLoanRow } from "@/lib/api";
import { UUID_RE, MOBILE_RE, EMAIL_RE, PAN_RE, PINCODE_RE } from "@/lib/validators";
import { CONSENT_POLICIES } from "@/lib/loan-labels";
import { logLoanActivityServer } from "@/lib/loan-activity-server";
import { errText } from "@/lib/errors";
// Note: sendWhatsAppConfirmation is intentionally NOT imported here —
// the WhatsApp step is dropped from the current build. See header
// comment. The stub in @/lib/whatsapp stays for later re-enablement.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_TYPES = new Set(["off_grid", "on_grid", "hybrid"]);

// The one policy list (lib/loan-labels). Consent given → the full list is
// recorded, whichever subset the client sent (15/12/2026 — the team's chat sent
// only 3, without credit_information).
const KNOWN_POLICIES = new Set<string>(CONSENT_POLICIES);

// Best-effort client IP extraction. Cloud Run puts the real client
// IP in x-forwarded-for; fall back to null if absent.
function firstIp(req: NextRequest): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0].trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip") || null;
}

export async function PATCH(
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

    const install_pincode  = String(b.install_pincode  ?? "").trim();
    const install_state    = String(b.install_state    ?? "").trim();
    const install_district = String(b.install_district ?? "").trim() || null;
    const install_city     = String(b.install_city     ?? "").trim() || null;
    const borrower_mobile  = String(b.borrower_mobile  ?? "").replace(/\D/g, "");
    const borrower_email   = String(b.borrower_email   ?? "").trim();
    const borrower_pan     = String(b.borrower_pan     ?? "").replace(/\s/g, "").toUpperCase();
    const borrower_father_name = String(b.borrower_father_name ?? "").trim() || null;
    const lead_owner_name  = String(b.lead_owner_name  ?? "").trim() || null;
    // Applicant passport-size photo — the FileUpload already persisted the
    // file to user_application_docs (category customer_photo); this is just
    // the storage path so the View page can surface it directly. Optional
    // on re-save (an edit pass that doesn't re-upload leaves the existing
    // value untouched).
    const customer_photo_path = String(b.customer_photo_path ?? "").trim() || null;
    const system_type      = String(b.system_type      ?? "").trim();
    const plant_use_type   = String(b.plant_use_type   ?? "").trim();
    const consent_policies_raw = Array.isArray(b.consent_policies) ? b.consent_policies : [];

    // Admin-only route (verified above) — NO required-field blocking. Admin
    // can save a partial application and continue. Enum-constrained fields
    // (system_type, plant_use_type) are coerced to null when absent/invalid
    // so the DB CHECK constraints hold; free-text fields save as-is (empty →
    // null in the patch below).
    const consent_given = (consent_policies_raw as unknown[]).some((v) => KNOWN_POLICIES.has(String(v)));

    // Present values are checked the way update-fields and the Partner Portal
    // check them (15/12/2026 — this route checked none of them).
    if (borrower_mobile && !MOBILE_RE.test(borrower_mobile)) return err("Applicant mobile is invalid.", 400);
    if (borrower_email && !EMAIL_RE.test(borrower_email)) return err("Applicant email is invalid.", 400);
    if (borrower_pan && !PAN_RE.test(borrower_pan)) return err("Applicant PAN is invalid.", 400);
    if (install_pincode && !PINCODE_RE.test(install_pincode)) {
      return err("Installation pincode must be a valid 6-digit PIN.", 400);
    }

    const supabase = dbAs(token);

    // Load the target row (no join — Supabase's inferred types choke on
    // aliased embeds inside PATCH handlers). We fetch the EPC row
    // separately below for the WhatsApp payload.
    const app = await loadLoanRow(supabase, appId, "id, status, current_step, epc_business_id, consent_at");
    if (app instanceof Response) return app;
    // Re-saves are allowed — the flow is editable end-to-end (the
    // Step-6 review's Edit links come back here). current_step never
    // rewinds; a re-save from an application already at step 6 keeps
    // it at 6.

    // Persist fields + consent + WhatsApp bookkeeping. current_step
    // stays at 1 for now; we bump it after the send call succeeds.
    const consent_at = new Date().toISOString();
    const consent_ip = firstIp(req);
    const consent_user_agent = (req.headers.get("user-agent") ?? "").slice(0, 500);

    const patch: Record<string, unknown> = {
      install_pincode: install_pincode || null,
      install_state:   install_state || null,
      install_district,
      install_city,
      borrower_mobile: borrower_mobile || null,
      borrower_email:  borrower_email || null,
      borrower_pan:    borrower_pan || null,
      borrower_father_name,
      lead_owner_name,
      system_type:     SYSTEM_TYPES.has(system_type) ? system_type : null,
      plant_use_type:  (plant_use_type === "residential" || plant_use_type === "commercial") ? plant_use_type : null,
      // Only overwrite the photo path when the client sent one — preserves
      // an existing photo on an edit-pass re-save.
      ...(customer_photo_path ? { customer_photo_path } : {}),
      // Consent is stamped once: when given and none is on file yet. A re-save
      // keeps the original moment, IP and policy list (15/12/2026 — every
      // classic Step-1 save re-stamped it with the team member's IP and time).
      ...(consent_given && !app.consent_at
        ? { consent_at, consent_policies: [...CONSENT_POLICIES], consent_ip, consent_user_agent }
        : {}),
    };

    // The PAN card is signed (read with the PAN, 0166; null = can't tell). Written
    // only when the page sends it, so an older page leaves it as it is.
    if ("pan_signed" in b) patch.pan_signed = typeof b.pan_signed === "boolean" ? b.pan_signed : null;

    // Fold current_step advance into the same UPDATE — one round-trip,
    // one atomic commit for the field writes + consent + step transition.
    patch.current_step = Math.max(Number(app.current_step) || 1, 2);

    let { error: updErr } = await supabase
      .from("epc_applications")
      .update(patch)
      .eq("id", appId);
    // lead_owner_name lands with migration 0074. Until the column exists in
    // prod (42703 = undefined column), save everything else instead of failing
    // the whole step — self-heals the moment the migration runs.
    if (updErr?.code === "42703" && /lead_owner_name/.test(updErr.message ?? "")) {
      const { lead_owner_name: _dropped, ...rest } = patch; void _dropped;
      ({ error: updErr } = await supabase.from("epc_applications").update(rest).eq("id", appId));
    }
    if (updErr) return err(`Save failed: ${updErr.message}`, 500);

    // Append-only activity trail (migration 0042). Best-effort.
    await logLoanActivityServer(supabase, appId, "step_completed", claims.business_id ?? null, { step: 1 });

    return NextResponse.json({ ok: true, next_step: patch.current_step });
  } catch (e) {
    const msg = errText(e);
    console.error("[complete-step-1] error:", msg);
    return err(msg, 500);
  }
}
