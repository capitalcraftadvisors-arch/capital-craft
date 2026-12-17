// POST /api/admin/loan-app/[id]/swap-roles
//
// Admin-only. Swaps the applicant and the co-applicant of a file that has one
// (lib hasCoapp — the profile's own rule): identity, KYC, contact and earning
// columns trade places in ONE epc_applications update.
//
// The two PAN cards live in different stores — the applicant's in a
// user_application_docs "borrower_pan" row, the co-applicant's in the
// coapp_pan_path column — so they are moved across: the newest borrower_pan
// row's file → coapp_pan_path, the old coapp_pan_path → a new borrower_pan row.
// Any older borrower_pan rows are re-filed as "other" (their files stay on the loan).
//
// The applicant photo, bank statement + bank details, employment, profession,
// organisation and annual income were the OLD applicant's and have no
// co-applicant column, so they are cleared and the profile asks for the new
// applicant's (15/12/2026 — they stayed on the new applicant, and a lender pack
// sent them). Their files are kept as "other" documents: the customer_photo /
// bank_statement rows are re-filed, and a photo / statement held only in its
// *_path column gets an "other" row first.
//
// borrower_dob is a DATE (ISO); coapp_dob is text kept DD/MM/YYYY like the rest
// of the co-applicant form. A relation survives only when it is symmetric
// (spouse / wife / husband → Spouse, any case). The 0091 earning columns are
// swapped once that migration has run (42703 → read/write without them).

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { isMainAdmin } from "@/lib/hierarchy";
import { hasCoapp, type CoappCols } from "@/lib/loan-doc-checklist";
import { docRowFor, fileAsOtherRows } from "@/lib/loan-docs-refile";
import { logLoanActivityServer, type LoanAction } from "@/lib/loan-activity-server";
import { fmtDate, toIsoDate } from "@/lib/dates";
import { isUndefinedColumn } from "@/lib/optional-column";
import { errText } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Applicant column ↔ co-applicant column, swapped value for value.
const PAIRS: [string, string][] = [
  ["borrower_name",        "coapp_name"],
  ["borrower_pan",         "coapp_pan"],
  ["borrower_father_name", "coapp_father_name"],
  ["borrower_mobile",      "coapp_mobile"],
  ["borrower_email",       "coapp_email"],
  ...["name", "dob", "gender", "number", "number_masked", "care_of", "address", "front_path", "back_path", "face_path"]
    .map((f): [string, string] => [`aadhaar_${f}`, `coapp_aadhaar_${f}`]),
];
// Migration 0091. monthly_income predates it but only moves together with its
// co-applicant counterpart.
const EARNING_PAIRS: [string, string][] = [
  ["applicant_earning", "coapp_earning"],
  ["monthly_income",    "coapp_monthly_income"],
];
// The old applicant's own details with no co-applicant column — cleared on a swap.
const APPLICANT_ONLY_CLEAR = [
  "customer_photo_path", "bank_statement_path", "bank_statement_uploaded_at", "bank_statement_method",
  "bank_account_holder", "bank_name", "bank_account_no", "bank_ifsc", "bank_account_type", "bank_mobile", "bank_email",
  "employment_type", "profession", "profession_other", "organization_name", "annual_income",
];
const BASE_COLS = [
  "bill_on_applicant_name", "borrower_dob", "coapp_dob", "coapp_relation", "coapp_pan_path",
  "customer_photo_path", "bank_statement_path", ...PAIRS.flat(),
];

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireLogin(req, { role: "admin" });
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;
    if (!isMainAdmin(claims)) return err("Only the main admin can swap the applicant and co-applicant.", 403);

    const appId = params.id;
    if (!UUID_RE.test(appId)) return err("Invalid application id.", 400);

    const supabase = dbAs(token);

    const load = (cols: string[]) =>
      supabase.from("epc_applications").select(cols.join(", ")).eq("id", appId).maybeSingle();
    let loaded = await load([...BASE_COLS, ...EARNING_PAIRS.flat()]);
    const hasEarning = !isUndefinedColumn(loaded.error);
    if (!hasEarning) loaded = await load(BASE_COLS);
    if (loaded.error) return err(loaded.error.message, 500);
    const app = loaded.data as Record<string, unknown> | null;
    if (!app) return err("Loan application not found.", 404);
    if (!hasCoapp(app as CoappCols)) return err("This file has no co-applicant.", 409);

    // Newest first — the newest borrower_pan row is the one the profile shows.
    const { data: panRows, error: panErr } = await supabase
      .from("user_application_docs")
      .select("id, storage_path")
      .eq("application_id", appId)
      .eq("category", "borrower_pan")
      .order("created_at", { ascending: false });
    if (panErr) return err(panErr.message, 500);

    const patch: Record<string, unknown> = {};
    for (const [a, c] of hasEarning ? [...PAIRS, ...EARNING_PAIRS] : PAIRS) {
      patch[a] = app[c] ?? null;
      patch[c] = app[a] ?? null;
    }
    patch.borrower_dob   = toIsoDate(app.coapp_dob as string | null);
    patch.coapp_dob      = app.borrower_dob ? fmtDate(app.borrower_dob as string) : null;
    patch.coapp_relation = /^(spouse|wife|husband)$/i.test(String(app.coapp_relation ?? "").trim()) ? "Spouse" : null;
    patch.coapp_pan_path = panRows?.[0]?.storage_path ?? null;
    patch.bill_on_applicant_name = false; // the old applicant is now the co-applicant
    for (const c of APPLICANT_ONLY_CLEAR) patch[c] = null;
    if (hasEarning) patch.coapp_role_reason = "Roles swapped by team";

    // The old applicant's photo / statement held only in its column → an
    // "other" row, before the column is cleared.
    const filed = await fileAsOtherRows(supabase, appId, [app.customer_photo_path as string | null, app.bank_statement_path as string | null]);
    if (!filed.ok) return err(`Swap failed: ${filed.error}`, 500);
    const newRowIds = [...filed.ids];

    // The co-applicant's PAN becomes the applicant's borrower_pan row. Filed
    // BEFORE the update and the old rows changed only AFTER it, so a failure
    // part-way never loses a PAN file (a failed update takes the new rows back).
    const oldCoappPan = (app.coapp_pan_path as string | null) || null;
    if (oldCoappPan) {
      const panRow = docRowFor(appId, "borrower_pan", oldCoappPan);
      const { error: insErr } = await supabase.from("user_application_docs").insert(panRow);
      if (insErr) {
        if (newRowIds.length) await supabase.from("user_application_docs").delete().in("id", newRowIds);
        return err(`Swap failed: ${insErr.message}`, 500);
      }
      newRowIds.push(panRow.id);
    }

    const { error: updErr } = await supabase.from("epc_applications").update(patch).eq("id", appId);
    if (updErr) {
      if (newRowIds.length) await supabase.from("user_application_docs").delete().in("id", newRowIds);
      return err(`Swap failed: ${updErr.message}`, 500);
    }

    // The newest old PAN row's file is now coapp_pan_path — that row goes. Any
    // older ones are re-filed as "other" below (15/12/2026 — they were deleted
    // and their files left with no row).
    if (panRows?.length) {
      const { error: delErr } = await supabase.from("user_application_docs").delete().eq("id", panRows[0].id);
      if (delErr) console.warn("[swap-roles] old applicant PAN row:", delErr.message);
    }
    const olderPanIds = (panRows ?? []).slice(1).map((r) => r.id);
    if (olderPanIds.length) {
      const { error: oldErr } = await supabase.from("user_application_docs").update({ category: "other" }).in("id", olderPanIds);
      if (oldErr) console.warn("[swap-roles] older applicant PAN rows:", oldErr.message);
    }

    const { data: refiled, error: refileErr } = await supabase
      .from("user_application_docs")
      .update({ category: "other" })
      .eq("application_id", appId)
      .in("category", ["customer_photo", "bank_statement"])
      .select("id");
    if (refileErr) console.warn("[swap-roles] old applicant photo / bank statement rows:", refileErr.message);

    // Append-only activity trail. LoanAction doesn't list this action yet; the
    // column is free text and the log modal shows the detail.
    await logLoanActivityServer(supabase, appId, "roles_swapped" as LoanAction, claims.business_id ?? null, {
      detail: refiled?.length || filed.ids.length
        ? "Applicant ↔ co-applicant swapped; photo / bank statement moved to Other documents"
        : "Applicant ↔ co-applicant swapped",
    });

    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = errText(e);
    console.error("[swap-roles] error:", msg);
    return err(msg, 500);
  }
}
