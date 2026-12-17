// POST /api/admin/loan-app/[id]/complete-step-3
//
// Admin-only. Persists all Step 3 fields (project / loan / electricity
// bill / installation address / bill-ownership + optional co-applicant)
// and advances current_step 3 → 4.
//
// Server-side validation:
//   - Both proforma_invoice_path and ebill_path required.
//   - loan_amount_required must be > 0 and ≤ total_project_cost.
//   - project_size / project_size_unit must both be present if either is.
//   - install_pincode must be a valid 6-digit PIN.
//   - install_state required.
//   - bill_on_applicant_name must be an explicit boolean.
//   - If bill_on_applicant_name === false, ALL coapp_* fields required
//     (name, pan, dob, relation, mobile, email, pan_path).
//
// Since 15/12/2026: the co-applicant Aadhaar number goes through
// normalizeAadhaar (a masked value is never stored in the full column) and the
// DOBs through toDobText. With no co-applicant (bill_on_applicant_name not
// false) every co-applicant column is cleared — the co-applicant's files are
// filed as "other" rows first, so they stay on the loan.

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin, loadLoanRow, strOrNull, numOrNull } from "@/lib/api";
import { UUID_RE, MOBILE_RE, EMAIL_RE, PAN_RE, PINCODE_RE } from "@/lib/validators";
import { normalizeAadhaar } from "@/lib/aadhaar-mask";
import { PROJECT_SIZE_UNITS as UNITS } from "@/lib/emi";
import { toDobText } from "@/lib/dates";
import { fileAsOtherRows } from "@/lib/loan-docs-refile";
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

    // ── Documents ─────────────────────────────────────────
    const proforma_invoice_path = strOrNull(b.proforma_invoice_path);
    const proforma_uploaded_at  = strOrNull(b.proforma_uploaded_at);
    const ebill_path            = strOrNull(b.ebill_path);
    const ebill_uploaded_at     = strOrNull(b.ebill_uploaded_at);
    // Admin-only route — no required-doc/field blocking (see below).

    // ── Project + loan ────────────────────────────────────
    const project_size         = numOrNull(b.project_size);
    const project_size_unit_raw = strOrNull(b.project_size_unit)?.toLowerCase() ?? null;
    // Coerce to a valid enum or null so the DB CHECK (kw|mw) always holds.
    const project_size_unit    = project_size_unit_raw && UNITS.has(project_size_unit_raw) ? project_size_unit_raw : null;
    const total_project_cost   = numOrNull(b.total_project_cost);
    const loan_amount_required = numOrNull(b.loan_amount_required);

    // Admin-only route — no required-field blocking. Reject only present-and-
    // invalid values; missing values save as null.
    if (project_size !== null && project_size <= 0) return err("Project size must be positive.", 400);
    if (total_project_cost !== null && total_project_cost <= 0) return err("Total project cost must be positive.", 400);
    if (loan_amount_required !== null && loan_amount_required <= 0) return err("Loan amount must be positive.", 400);
    if (loan_amount_required !== null && total_project_cost !== null && loan_amount_required > total_project_cost) {
      return err("Loan amount cannot exceed total project cost.", 400);
    }

    // ── Electricity ───────────────────────────────────────
    const monthly_bill_amount = numOrNull(b.monthly_bill_amount);
    const discom_name         = strOrNull(b.discom_name);
    const ca_number           = strOrNull(b.ca_number);

    // ── Installation address (reuses 0022 columns) ────────
    const install_pincode = strOrNull(b.install_pincode);
    const install_state   = strOrNull(b.install_state);
    const install_city    = strOrNull(b.install_city);
    const ebill_address_line = strOrNull(b.ebill_address_line);
    const ebill_name         = strOrNull(b.ebill_name);

    // Installation address optional for admin (only reject a present-invalid PIN).
    if (install_pincode && !PINCODE_RE.test(install_pincode)) {
      return err("Installation pincode must be a valid 6-digit PIN.", 400);
    }

    // ── Bill ownership + co-applicant ─────────────────────
    // Optional for admin — null when unanswered.
    const bill_on_applicant_name =
      typeof b.bill_on_applicant_name === "boolean" ? b.bill_on_applicant_name : null;

    let coapp_pan:         string | null = null;
    let coapp_name:        string | null = null;
    let coapp_father_name: string | null = null;
    let coapp_dob:         string | null = null;
    let coapp_relation:    string | null = null;
    let coapp_mobile:      string | null = null;
    let coapp_email:       string | null = null;
    let coapp_pan_path:    string | null = null;

    // Co-applicant Aadhaar KYC (optional even when co-app is required)
    let coapp_aadhaar_name:          string | null = null;
    let coapp_aadhaar_dob:           string | null = null;
    let coapp_aadhaar_gender:        string | null = null;
    let coapp_aadhaar_number:        string | null = null;
    let coapp_aadhaar_number_masked: string | null = null;
    let coapp_aadhaar_care_of:       string | null = null;
    let coapp_aadhaar_address:       string | null = null;
    let coapp_aadhaar_front_path:    string | null = null;
    let coapp_aadhaar_back_path:     string | null = null;
    let coapp_aadhaar_face_path:     string | null = null;

    if (bill_on_applicant_name === false) {
      coapp_pan         = strOrNull(b.coapp_pan)?.toUpperCase() ?? null;
      coapp_name        = strOrNull(b.coapp_name);
      coapp_father_name = strOrNull(b.coapp_father_name);
      coapp_dob         = toDobText(strOrNull(b.coapp_dob));
      coapp_relation    = strOrNull(b.coapp_relation);
      coapp_mobile      = strOrNull(b.coapp_mobile);
      coapp_email       = strOrNull(b.coapp_email);
      coapp_pan_path    = strOrNull(b.coapp_pan_path);

      coapp_aadhaar_name          = strOrNull(b.coapp_aadhaar_name);
      coapp_aadhaar_dob           = toDobText(strOrNull(b.coapp_aadhaar_dob));
      coapp_aadhaar_gender        = strOrNull(b.coapp_aadhaar_gender);
      // Raw as sent; normalised below, once the stored number is read.
      coapp_aadhaar_number        = strOrNull(b.coapp_aadhaar_number);
      coapp_aadhaar_care_of       = strOrNull(b.coapp_aadhaar_care_of);
      coapp_aadhaar_address       = strOrNull(b.coapp_aadhaar_address);
      coapp_aadhaar_front_path    = strOrNull(b.coapp_aadhaar_front_path);
      coapp_aadhaar_back_path     = strOrNull(b.coapp_aadhaar_back_path);
      coapp_aadhaar_face_path     = strOrNull(b.coapp_aadhaar_face_path);

      // Admin-only route — co-applicant fields optional; reject only
      // present-and-invalid values.
      if (coapp_pan && !PAN_RE.test(coapp_pan)) return err("Co-applicant PAN is invalid.", 400);
      if (coapp_mobile && !MOBILE_RE.test(coapp_mobile)) return err("Co-applicant mobile is invalid.", 400);
      if (coapp_email && !EMAIL_RE.test(coapp_email)) return err("Co-applicant email is invalid.", 400);
    }

    // Cross-check: co-applicant contact must NOT match applicant contact.
    // Load Step-1 borrower_mobile/email for the comparison.
    let rooftop_photo_path        = strOrNull(b.rooftop_photo_path);
    let rooftop_photo_uploaded_at = strOrNull(b.rooftop_photo_uploaded_at);
    const rooftop_photo_gps       = (b.rooftop_photo_gps && typeof b.rooftop_photo_gps === "object")
      ? b.rooftop_photo_gps as Record<string, unknown>
      : null;

    // ── Persist + advance ─────────────────────────────────
    const supabase = dbAs(token);

    // With a co-applicant: the stored Aadhaar number (a masked one keeps it).
    // Without: the co-applicant files about to be cleared.
    const app = await loadLoanRow(supabase, appId, "id, current_step, borrower_mobile, borrower_email, " + (
      bill_on_applicant_name === false ? "coapp_aadhaar_number" : "coapp_pan_path, coapp_aadhaar_front_path, coapp_aadhaar_back_path"));
    if (app instanceof Response) return app;
    if ((app.current_step ?? 1) < 3) return err("Complete Step 2 before Step 3.", 409);

    // 15/12/2026: a masked value was kept IN coapp_aadhaar_number (the full column).
    if (bill_on_applicant_name === false) {
      const n = normalizeAadhaar(coapp_aadhaar_number, app.coapp_aadhaar_number);
      if ("error" in n) return err("Co-applicant Aadhaar number must be exactly 12 digits.", 400);
      coapp_aadhaar_number = n.number;
      coapp_aadhaar_number_masked = n.masked;
    }

    // Applicant vs co-applicant collision check (spec).
    if (bill_on_applicant_name === false) {
      if (coapp_mobile && app.borrower_mobile && coapp_mobile === app.borrower_mobile) {
        return err("Co-applicant mobile must differ from the applicant's mobile.", 400);
      }
      if (coapp_email && app.borrower_email &&
          coapp_email.toLowerCase() === app.borrower_email.toLowerCase()) {
        return err("Co-applicant email must differ from the applicant's email.", 400);
      }
    }

    const nextStep = Math.max(app.current_step ?? 3, 4);

    // No co-applicant: their documents stay on the loan as "other" rows before
    // the columns are cleared (15/12/2026 — the files were left with nothing
    // pointing at them). The Aadhaar face is a crop of the front — not filed.
    const filed = bill_on_applicant_name === false ? { ok: true as const, ids: [] as string[] }
      : await fileAsOtherRows(supabase, appId, [app.coapp_pan_path, app.coapp_aadhaar_front_path, app.coapp_aadhaar_back_path]);
    if (!filed.ok) return err(`Save failed: ${filed.error}`, 500);

    const { error: updErr } = await supabase
      .from("epc_applications")
      .update({
        proforma_invoice_path,
        proforma_uploaded_at,
        ebill_path,
        ebill_uploaded_at,
        project_size,
        project_size_unit,
        total_project_cost,
        loan_amount_required,
        monthly_bill_amount,
        discom_name,
        ca_number,
        ebill_address_line,
        ebill_name,
        install_pincode,
        install_state,
        install_city,
        bill_on_applicant_name,
        coapp_pan,
        coapp_name,
        coapp_father_name,
        coapp_dob,
        coapp_relation,
        coapp_mobile,
        coapp_email,
        coapp_pan_path,
        coapp_aadhaar_name,
        coapp_aadhaar_dob,
        coapp_aadhaar_gender,
        coapp_aadhaar_number,
        coapp_aadhaar_number_masked,
        coapp_aadhaar_care_of,
        coapp_aadhaar_address,
        coapp_aadhaar_front_path,
        coapp_aadhaar_back_path,
        coapp_aadhaar_face_path,
        // The 0091 co-applicant details go with the co-applicant.
        ...(bill_on_applicant_name === false ? {} : { coapp_earning: null, coapp_monthly_income: null, coapp_role_reason: null }),
        rooftop_photo_path,
        rooftop_photo_uploaded_at,
        // GPS is written when the caller sends it, or when there's no rooftop
        // photo any more. A caller that doesn't send it (the intake chat) keeps it.
        ...("rooftop_photo_gps" in b || !rooftop_photo_path ? { rooftop_photo_gps } : {}),
        step3_completed_at: new Date().toISOString(),
        current_step: nextStep,
      })
      .eq("id", appId);
    if (updErr) {
      if (filed.ids.length) await supabase.from("user_application_docs").delete().in("id", filed.ids);
      return err(`Save failed: ${updErr.message}`, 500);
    }

    // Append-only activity trail (migration 0042). Best-effort.
    await logLoanActivityServer(supabase, appId, "step_completed", claims.business_id ?? null, { step: 3 });

    return NextResponse.json({ ok: true, next_step: nextStep });
  } catch (e) {
    const msg = errText(e);
    console.error("[complete-step-3] error:", msg);
    return err(msg, 500);
  }
}
