// PATCH /api/admin/loan-app/[id]/update-fields
//
// Admin-only. The field writer the Capital Craft team's chat saves through.
// Unlike the complete-step-N routes (which advance current_step and log
// step-completions), this updates ONLY the allow-listed columns you send and
// leaves current_step, status, and the wizard cursor untouched — so editing a
// finished profile never rewinds it.
//
// The chat sends only the details that changed since its last save (15/12/2026 —
// it sent its whole ~70-column form on every answer, putting back values the EPC
// or a teammate had changed since).
//
// Body: a partial map of column → value. Unknown keys are ignored. Empty
// strings become NULL; numeric / date / boolean columns are coerced. Since
// 15/12/2026 every value is also checked the way complete-step-1..4 and the
// Partner Portal check it (lib/validators). A value that fails is NOT written;
// the rest of the save still lands (a read document's path must never be lost)
// and the reply is a 400 naming it, which the chat shows.
//   • aadhaar_number / coapp_aadhaar_number → normalizeAadhaar; the masked copy
//     the profile shows is written with it.
//   • aadhaar_dob / coapp_dob / coapp_aadhaar_dob are TEXT on purpose (0023:
//     Aadhaar can print a year only) → toDobText. borrower_dob is a DATE.
//   • bill_on_applicant_name = true ("No co-applicant") clears every
//     co-applicant column in the same write; the co-applicant's files are filed
//     as "other" rows first, so they stay on the loan.
//   • Credit Fair details (23/12/2026, migration 0165): the choice columns take
//     only the shared values (lib/creditfair-fields), monthly incomes are
//     ₹1,000 or more, and an answer that makes a detail not apply clears it
//     (cfClearCols — e.g. "lives at the site" clears the home status).
//   • The PAN cards signed + the e-bill name tick (23/12/2026, migration 0166,
//     lib/id-checks): "true" / "false", "" → null; "No co-applicant" clears the
//     co-applicant's flag with the rest. A tick saved here stamps
//     ebill_name_confirmed_by "team" (an untick clears it).
//
// Returns: { ok, updated: string[], values } | { ok:false, error, updated?, rejected? }

import { NextRequest, NextResponse } from "next/server";
import { err, dbAs, requireLogin, numOrNull } from "@/lib/api";
import { UUID_RE, PAN_RE, MOBILE_RE, EMAIL_RE, PINCODE_RE, IFSC_RE, ACCOUNT_RE } from "@/lib/validators";
import { logLoanActivityServer } from "@/lib/loan-activity-server";
import { toDobText, toIsoDate } from "@/lib/dates";
import { numberInput } from "@/lib/money";
import { normalizeAadhaar, AADHAAR_INVALID } from "@/lib/aadhaar-mask";
import { fileAsOtherRows } from "@/lib/loan-docs-refile";
import { isOwnLoanPath } from "@/lib/loan-docs-server";
import { LOAN_PATH_COLUMNS } from "@/lib/loan-doc-checklist";
import { errText } from "@/lib/errors";
import { BILL_TICK_BY } from "@/lib/id-checks";
import {
  ADDRESS_STATUSES, BRAND_MAX, EMPLOYMENT_TYPES, MARITAL_STATUSES, MIN_MONTHLY_INCOME, NAME_MAX, cfClearCols,
} from "@/lib/creditfair-fields";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Columns the chat is allowed to write, grouped by coercion type.
const TEXT_COLS = new Set([
  "borrower_name", "borrower_mobile", "borrower_email", "lead_owner_name",
  "epc_business_id", // chat "change EPC partner" re-points the application in place
  "borrower_pan", "borrower_father_name", "customer_photo_path",
  "install_pincode", "install_state", "install_district", "install_city", "install_address",
  "system_type", "plant_use_type",
  "aadhaar_name", "aadhaar_gender", "aadhaar_care_of", "aadhaar_address",
  "aadhaar_front_path", "aadhaar_back_path", "aadhaar_face_path",
  "project_size_unit", "discom_name", "ca_number", "ebill_address_line", "ebill_name",
  "ebill_path", "proforma_invoice_path", "rooftop_photo_path",
  "coapp_name", "coapp_mobile", "coapp_email", "coapp_father_name", "coapp_pan", "coapp_pan_path", "coapp_relation",
  "coapp_aadhaar_name", "coapp_aadhaar_gender", "coapp_aadhaar_care_of", "coapp_aadhaar_address",
  "coapp_aadhaar_front_path", "coapp_aadhaar_back_path", "coapp_aadhaar_face_path",
  "employment_type", "profession", "profession_other", "organization_name",
  "bank_statement_method", "bank_statement_path",
  "bank_account_holder", "bank_name", "bank_account_no", "bank_ifsc", "bank_account_type", "bank_mobile", "bank_email",
  // Credit Fair details (0165).
  "aadhaar_linked_mobile", "marital_status", "coapp_marital_status", "coapp_employment_type", "coapp_organization_name",
  "install_address_status", "home_address_status", "panel_brand", "inverter_brand", "bank_branch",
]);
const NUM_COLS = new Set([
  "project_size", "total_project_cost", "loan_amount_required", "monthly_bill_amount", "annual_income",
  "roi_percent", "central_subsidy", "state_subsidy", "selected_tenure_years", "selected_monthly_emi", "selected_subsidy_emi",
  "monthly_income", "coapp_monthly_income",
]);
// A monthly income is ₹1,000 or more (as the Partner Portal checks it).
const INCOME_COLS = new Set(["monthly_income", "coapp_monthly_income"]);
// Free text kept to the length the profile and Credit Fair take.
const TEXT_CAP: Record<string, number> = {
  panel_brand: BRAND_MAX, inverter_brand: BRAND_MAX, bank_branch: BRAND_MAX,
  organization_name: NAME_MAX, coapp_organization_name: NAME_MAX,
};
// Real DATE / timestamp columns. The Aadhaar DOBs are text — DOB_TEXT_COLS.
const DATE_COLS = new Set([
  "borrower_dob",
  "ebill_uploaded_at", "proforma_uploaded_at", "rooftop_photo_uploaded_at", "bank_statement_uploaded_at",
]);
// 15/12/2026: aadhaar_dob / coapp_dob were DATE_COLS here (ISO, and a year-only
// DOB became NULL) and coapp_aadhaar_dob wasn't allowed at all (an edit was dropped).
const DOB_TEXT_COLS = new Set(["aadhaar_dob", "coapp_dob", "coapp_aadhaar_dob"]);
const BOOL_COLS = new Set([
  "bill_on_applicant_name", "mobile_aadhaar_linked", "lives_at_install",
  // The PAN cards are signed + the e-bill name tick (0166, lib/id-checks).
  "pan_signed", "coapp_pan_signed", "ebill_name_confirmed",
]);
// consent_policies is no longer written here (15/12/2026): consent goes through
// complete-step-1, which stamps it once with the full list.

// Aadhaar number column → its masked copy.
const AADHAAR_COLS = new Map([
  ["aadhaar_number", "aadhaar_number_masked"],
  ["coapp_aadhaar_number", "coapp_aadhaar_number_masked"],
]);
const COAPP_AADHAAR_INVALID = "Co-applicant Aadhaar number must be exactly 12 digits.";

// Format checks — the lib/validators rules complete-step-1..4 and loan-apply use.
const digits = (s: string) => s.replace(/\D/g, "");
const compact = (s: string) => s.replace(/\s/g, "").toUpperCase();
// One of the shared Credit Fair choice lists (lib/creditfair-fields), exactly.
const oneOf = (values: readonly string[]) => new RegExp(`^(?:${values.join("|")})$`);
const MARITAL_RE = oneOf(MARITAL_STATUSES);
const ADDRESS_RE = oneOf(ADDRESS_STATUSES);
const WORK_RE = oneOf(EMPLOYMENT_TYPES);
const CHECKS: Record<string, { clean?: (s: string) => string; re: RegExp; error: string }> = {
  aadhaar_linked_mobile:  { clean: digits, re: MOBILE_RE,   error: "Aadhaar-linked mobile is invalid." },
  marital_status:         {                re: MARITAL_RE,  error: "Marital status is invalid." },
  coapp_marital_status:   {                re: MARITAL_RE,  error: "Co-applicant marital status is invalid." },
  employment_type:        {                re: WORK_RE,     error: "Employment type is invalid." },
  coapp_employment_type:  {                re: WORK_RE,     error: "Co-applicant work is invalid." },
  install_address_status: {                re: ADDRESS_RE,  error: "Installation property status is invalid." },
  home_address_status:    {                re: ADDRESS_RE,  error: "Home status is invalid." },
  borrower_pan:    { clean: compact, re: PAN_RE,     error: "Applicant PAN is invalid." },
  coapp_pan:       { clean: compact, re: PAN_RE,     error: "Co-applicant PAN is invalid." },
  borrower_mobile: { clean: digits,  re: MOBILE_RE,  error: "Applicant mobile is invalid." },
  coapp_mobile:    { clean: digits,  re: MOBILE_RE,  error: "Co-applicant mobile is invalid." },
  bank_mobile:     { clean: digits,  re: MOBILE_RE,  error: "Bank-registered mobile is invalid." },
  borrower_email:  {                 re: EMAIL_RE,   error: "Applicant email is invalid." },
  coapp_email:     {                 re: EMAIL_RE,   error: "Co-applicant email is invalid." },
  bank_email:      {                 re: EMAIL_RE,   error: "Bank-registered email is invalid." },
  install_pincode: {                 re: PINCODE_RE, error: "Installation pincode must be a valid 6-digit PIN." },
  bank_ifsc:       { clean: compact, re: IFSC_RE,    error: "IFSC code is invalid." },
  bank_account_no: { clean: (s) => s.replace(/[\s-]/g, ""), re: ACCOUNT_RE, error: "Enter a valid account number (9–18 digits)." },
};

// "No co-applicant" clears all of these, as complete-step-3 does. The documents
// among them (not the Aadhaar face crop) are filed as "other" rows first.
const COAPP_FILE_COLS = ["coapp_pan_path", "coapp_aadhaar_front_path", "coapp_aadhaar_back_path"];
const COAPP_CLEAR = [
  "coapp_name", "coapp_mobile", "coapp_email", "coapp_father_name", "coapp_dob", "coapp_pan", "coapp_relation",
  ...COAPP_FILE_COLS, "coapp_aadhaar_face_path",
  ...["name", "dob", "gender", "number", "number_masked", "care_of", "address"].map((f) => `coapp_aadhaar_${f}`),
  "coapp_earning", "coapp_monthly_income", "coapp_role_reason", // 0091
  "coapp_marital_status", "coapp_employment_type", "coapp_organization_name", // 0165
  "coapp_pan_signed", // 0166
];

const PATH_COLS = new Set<string>(LOAN_PATH_COLUMNS);

const allowed = (k: string) =>
  TEXT_COLS.has(k) || NUM_COLS.has(k) || DATE_COLS.has(k) || DOB_TEXT_COLS.has(k) || BOOL_COLS.has(k);

function coerce(key: string, raw: unknown): unknown {
  // "6,00,000" → 600000 (15/12/2026 — Number() made it NaN, saved as nothing).
  if (NUM_COLS.has(key)) return numOrNull(numberInput(String(raw ?? "")));
  if (DOB_TEXT_COLS.has(key)) return toDobText(String(raw ?? ""));
  // borrower_dob → YYYY-MM-DD (a year-only DOB can't be a DATE → null; the
  // Aadhaar DOB text keeps it). The *_uploaded_at ISO timestamps pass as is.
  if (DATE_COLS.has(key)) {
    const s = String(raw ?? "").trim();
    return /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s)) ? s : toIsoDate(s);
  }
  if (BOOL_COLS.has(key)) {
    if (typeof raw === "boolean") return raw;
    // The chats send "true" / "false" (23/12/2026 — Boolean("false") was true).
    if (raw === "yes" || raw === "true") return true;
    if (raw === "no" || raw === "false") return false;
    if (raw === "" || raw == null) return null;
    return Boolean(raw);
  }
  const s = String(raw ?? "").trim();
  const cap = TEXT_CAP[key];
  return s ? (cap ? s.slice(0, cap) : s) : null;
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const auth = await requireLogin(req, { role: "admin" });
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;

    const appId = params.id;
    if (!UUID_RE.test(appId)) return err("Invalid application id.", 400);

    const raw = await req.json().catch(() => ({}));
    const body = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;

    const patch: Record<string, unknown> = {};
    const rejected: { key: string; error: string }[] = [];
    for (const [k, v] of Object.entries(body)) {
      if (!allowed(k)) continue;
      let val = coerce(k, v);
      const chk = CHECKS[k];
      if (chk && typeof val === "string") {
        val = chk.clean ? chk.clean(val) : val;
        if (!chk.re.test(val as string)) { rejected.push({ key: k, error: chk.error }); continue; }
      }
      if (INCOME_COLS.has(k) && typeof val === "number" && val < MIN_MONTHLY_INCOME) {
        rejected.push({ key: k, error: "Monthly income must be ₹1,000 or more." }); continue;
      }
      // A document path must be this loan's own file (15/12/2026 — any stored
      // object could be attached; lib/loan-docs-server isOwnLoanPath).
      if (PATH_COLS.has(k) && typeof val === "string" && !isOwnLoanPath(appId, val)) {
        rejected.push({ key: k, error: "Invalid file." }); continue;
      }
      patch[k] = val;
    }

    // Aadhaar number + its masked copy, always together (15/12/2026 — the masked
    // copy went stale, and a masked or 4-digit value landed in the full column).
    const needStored: string[] = [];
    for (const [col, maskedCol] of Array.from(AADHAAR_COLS)) {
      if (!(col in body)) continue;
      const n = normalizeAadhaar(String(body[col] ?? ""));
      if ("error" in n) { rejected.push({ key: col, error: col === "aadhaar_number" ? AADHAAR_INVALID : COAPP_AADHAAR_INVALID }); continue; }
      if (n.masked && !n.number) needStored.push(col); // masked: the stored full number stays if its last 4 match
      patch[col] = n.number;
      patch[maskedCol] = n.masked;
    }

    // An answer that makes a detail not apply clears it in the same write (the
    // mobile is the Aadhaar one, lives at the site, no work): lib/creditfair-fields.
    // The co-applicant's employer and income go with their work only when this save
    // also names the applicant's (a pensioner's co-applicant keeps them); the chat and
    // the Credit Fair card send those clears themselves, worked out on the whole loan.
    for (const c of cfClearCols(patch)) patch[c] = null;
    // Who gave the e-bill name tick (0166): one saved here is the team's; an untick clears it.
    if ("ebill_name_confirmed" in patch) patch[BILL_TICK_BY] = patch.ebill_name_confirmed === true ? "team" : null;

    const supabase = dbAs(token);
    const clearCoapp = patch.bill_on_applicant_name === true;
    if (needStored.length || clearCoapp) {
      const cols = [...needStored, ...(clearCoapp ? COAPP_FILE_COLS : [])];
      const { data, error: readErr } = await supabase.from("epc_applications")
        .select(cols.join(", ")).eq("id", appId).maybeSingle();
      if (readErr) return err(readErr.message, 500);
      if (!data) return err("Loan application not found.", 404);
      const row = data as unknown as Record<string, string | null>;
      for (const col of needStored) {
        const n = normalizeAadhaar(String(body[col] ?? ""), row[col]);
        if (!("error" in n)) patch[col] = n.number;
      }
      if (clearCoapp) {
        const filed = await fileAsOtherRows(supabase, appId, COAPP_FILE_COLS.map((c) => row[c]));
        if (!filed.ok) return err(`Save failed: ${filed.error}`, 500);
        for (const c of COAPP_CLEAR) patch[c] = null;
      }
    }

    let saved = Object.keys(patch);
    if (saved.length) {
      patch.last_updated_by_user_id = claims.business_id;
      let { error: updErr } = await supabase.from("epc_applications").update(patch).eq("id", appId);
      // lead_owner_name lands with migration 0074. Until the column exists in
      // prod (42703 = undefined column), persist everything else rather than
      // losing the chat's whole save — self-heals once the migration runs.
      if (updErr?.code === "42703" && /lead_owner_name/.test(updErr.message ?? "")) {
        delete patch.lead_owner_name;
        saved = saved.filter((k) => k !== "lead_owner_name");
        ({ error: updErr } = await supabase.from("epc_applications").update(patch).eq("id", appId));
      }
      // No retry without the date columns any more (15/12/2026 — it dropped DOBs
      // and still answered ok): a failed save fails loudly.
      if (updErr) return err(`Save failed: ${updErr.message}`, 500);

      // Best-effort edit trail naming what changed (15/12/2026 — one "Updated N
      // details" line per answer said nothing). A "No co-applicant" shows as the flag.
      const shown = saved.filter((k) => !k.endsWith("_masked") && k !== BILL_TICK_BY && !(clearCoapp && COAPP_CLEAR.includes(k)));
      const detail = `Updated ${shown.length} detail${shown.length === 1 ? "" : "s"} via chatbot: ${shown.join(", ")}`;
      await logLoanActivityServer(supabase, appId, "field_edit", claims.business_id ?? null, { detail });
    }

    if (rejected.length) {
      return NextResponse.json(
        { ok: false, error: rejected[0].error, rejected: rejected.map((r) => r.key), updated: saved },
        { status: 400 },
      );
    }
    // `values` = each column as written (coerced, cleared ones null), so a caller
    // can patch the loan it holds without reading it again.
    return NextResponse.json({ ok: true, updated: saved, values: Object.fromEntries(saved.map((k) => [k, patch[k]])) });
  } catch (e) {
    const msg = errText(e);
    console.error("[update-fields] error:", msg);
    return err(msg, 500);
  }
}
