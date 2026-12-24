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
// The applicant photo, bank statement + bank details, profession and annual
// income were the OLD applicant's and have no co-applicant column, so they are
// cleared and the profile asks for the new applicant's (15/12/2026 — they
// stayed on the new applicant, and a lender pack sent them). Since 0165 the
// work type, employer and marital status swap with the co-applicant's, and the
// Aadhaar-linked mobile and house answers are cleared. Their files are kept as "other" documents: the customer_photo /
// bank_statement rows are re-filed, and a photo / statement held only in its
// *_path column gets an "other" row first.
//
// borrower_dob is a DATE (ISO); coapp_dob is text kept DD/MM/YYYY like the rest
// of the co-applicant form. A relation survives only when it is symmetric
// (spouse / wife / husband → Spouse, any case). The 0091 earning columns and the
// 0165 Credit Fair columns are swapped once their migration has run (42703 →
// read/write without them; before 0165 the work type and employer are cleared, as
// they were). A work type goes across as one of the six (lib/creditfair-fields
// workTypeOf), so an older free-text one never breaks the co-applicant's CHECK.
// Since 0166 the PAN signed flags swap with their PANs.
//
// Never once the file is with Credit Fair (0165 creditfair_applications: its number, or a
// Create sent or with no clear answer): their customer, PAN and Aadhaar stay the old
// applicant's, so a swap would send the other person's KYC as the applicant's.

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin } from "@/lib/api";
import { UUID_RE } from "@/lib/validators";
import { isMainAdmin } from "@/lib/hierarchy";
import { hasCoapp, type CoappCols } from "@/lib/loan-doc-checklist";
import { docRowFor, fileAsOtherRows } from "@/lib/loan-docs-refile";
import { logLoanActivityServer, type LoanAction } from "@/lib/loan-activity-server";
import { fmtDate, toIsoDate } from "@/lib/dates";
import { isUndefinedColumn, isUndefinedTable } from "@/lib/optional-column";
import { errText } from "@/lib/errors";
import { workTypeOf } from "@/lib/creditfair-fields";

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
// Migration 0165: the Credit Fair details both people have.
const CF_PAIRS: [string, string][] = [
  ["marital_status",       "coapp_marital_status"],
  ["employment_type",      "coapp_employment_type"],
  ["organization_name",    "coapp_organization_name"],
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
  "profession", "profession_other", "annual_income",
];
// Since 0165 the Aadhaar-linked mobile, the house answers and the bank branch too.
const CF_APPLICANT_ONLY_CLEAR = ["bank_branch", "mobile_aadhaar_linked", "aadhaar_linked_mobile", "lives_at_install", "home_address_status"];
// Before 0165 the old applicant's work type and employer had no co-applicant column.
const PRE_CF_CLEAR = ["employment_type", "organization_name"];
const BASE_COLS = [
  "bill_on_applicant_name", "borrower_dob", "coapp_dob", "coapp_relation", "coapp_pan_path",
  "customer_photo_path", "bank_statement_path", ...PAIRS.flat(),
];
// Migration 0166: each PAN card's signed flag goes with its PAN.
const SIGNED_PAIRS: [string, string][] = [["pan_signed", "coapp_pan_signed"]];
// The optional groups, newest last: a database without one lacks the later ones too.
const OPTIONAL_GROUPS = [EARNING_PAIRS.flat(), [...CF_PAIRS.flat(), ...CF_APPLICANT_ONLY_CLEAR], SIGNED_PAIRS.flat()];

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
    // With every optional group; a missing column drops the newest group still in.
    let groups = OPTIONAL_GROUPS.length;
    let loaded = await load([...BASE_COLS, ...OPTIONAL_GROUPS.flat()]);
    while (groups > 0 && isUndefinedColumn(loaded.error)) {
      groups -= 1;
      loaded = await load([...BASE_COLS, ...OPTIONAL_GROUPS.slice(0, groups).flat()]);
    }
    const hasEarning = groups >= 1;
    const hasCf = groups >= 2;
    const hasSigned = groups >= 3;
    if (loaded.error) return err(loaded.error.message, 500);
    const app = loaded.data as Record<string, unknown> | null;
    if (!app) return err("Loan application not found.", 404);
    if (!hasCoapp(app as CoappCols)) return err("This file has no co-applicant.", 409);

    // With Credit Fair already (any env): their application holds the old applicant.
    const { data: cfRows, error: cfErr } = await supabase
      .from("creditfair_applications")
      .select("application_no, steps")
      .eq("application_id", appId);
    if (cfErr && !isUndefinedTable(cfErr)) return err(cfErr.message, 500);
    const withCf = (cfRows ?? []).some((r: { application_no: string | null; steps: Record<string, { state?: string }> | null }) =>
      !!r.application_no || ["sending", "unknown", "done"].includes(r.steps?.create?.state ?? ""));
    if (withCf) return err("This file is with Credit Fair, so the applicant and co-applicant can't be swapped.", 409);

    // Newest first — the newest borrower_pan row is the one the profile shows.
    const { data: panRows, error: panErr } = await supabase
      .from("user_application_docs")
      .select("id, storage_path")
      .eq("application_id", appId)
      .eq("category", "borrower_pan")
      .order("created_at", { ascending: false });
    if (panErr) return err(panErr.message, 500);

    const patch: Record<string, unknown> = {};
    for (const [a, c] of [...PAIRS, ...(hasEarning ? EARNING_PAIRS : []), ...(hasCf ? CF_PAIRS : []), ...(hasSigned ? SIGNED_PAIRS : [])]) {
      patch[a] = app[c] ?? null;
      patch[c] = app[a] ?? null;
    }
    if (hasCf) patch.coapp_employment_type = workTypeOf(app.employment_type);
    patch.borrower_dob   = toIsoDate(app.coapp_dob as string | null);
    patch.coapp_dob      = app.borrower_dob ? fmtDate(app.borrower_dob as string) : null;
    patch.coapp_relation = /^(spouse|wife|husband)$/i.test(String(app.coapp_relation ?? "").trim()) ? "Spouse" : null;
    patch.coapp_pan_path = panRows?.[0]?.storage_path ?? null;
    patch.bill_on_applicant_name = false; // the old applicant is now the co-applicant
    for (const c of [...APPLICANT_ONLY_CLEAR, ...(hasCf ? CF_APPLICANT_ONLY_CLEAR : PRE_CF_CLEAR)]) patch[c] = null;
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
