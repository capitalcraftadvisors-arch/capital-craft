// POST /api/epc/loan-apply — EPC-facing 3-page loan application.
//
// Two phases, same body key `phase`:
//
//   { phase: "register", ...page-1 fields }
//     → INSERTs a fresh epc_applications row auto-tagged to the
//       LOGGED-IN EPC (epc_business_id = caller's business_id — the
//       EPC never picks an EPC, unlike the admin flow). Saves the
//       registration fields + consent record; current_step = 2.
//       The 0030 trigger assigns the LA-<last5>-<seq> display id the
//       moment borrower_mobile lands. The 0017 BEFORE INSERT trigger
//       enforces loan_app_unlocked (at least one lender approval /
//       grandfathered) — the same gating the dashboard uses.
//     ← { ok, id, loan_display_id }
//
//   { phase: "submit", id, ...pages 2-3 fields }
//     → Ownership-checked UPDATE persisting KYC / e-bill / co-app /
//       project + loan + tenure + EMI fields, then status='submitted'
//       + submitted_at + current_step=6, entering the SAME pipeline as
//       admin-created applications. Fields the 3-page flow doesn't ask
//       stay NULL and remain editable later via the existing admin
//       step pages (guards removed) or this same record's View/Edit.
//       The chatbot also sends its applicant / co-applicant decision
//       (final applicant mobile + PAN, earning, income, reason) and the
//       Credit Fair details (0165: Aadhaar-linked mobile, marital status, work,
//       house status, brands, bank branch) and the PAN signed flags + the
//       e-bill name tick (0166, lib/id-checks) —
//       written only when sent.
//       A re-submit of a filed loan (an EPC edit) writes ONLY the rows the
//       Capital Craft team opened (the stored edit_allow grant → its columns,
//       lib/messages EDIT_GRANT_COLUMNS) plus the lock / status stamps.
//
// All DB access uses the CALLER's token — RLS ("own_applications")
// scopes every read/write to the EPC's own rows; no service-role.

import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { err, dbAs, requireLogin, strOrNull, numOrNull } from "@/lib/api";
import { UUID_RE, MOBILE_RE, EMAIL_RE, PAN_RE, PINCODE_RE, IFSC_RE, ACCOUNT_RE } from "@/lib/validators";
import { normalizeAadhaar, AADHAAR_INVALID, type AadhaarCols } from "@/lib/aadhaar-mask";
import { DEFAULT_INDICATIVE_ROI, PROJECT_SIZE_UNITS } from "@/lib/emi";
import { isUndefinedColumn, omitKeys, UNDEFINED_COLUMN } from "@/lib/optional-column";
import { toDobText, toIsoDate } from "@/lib/dates";
import { errText } from "@/lib/errors";
import { CONSENT_POLICIES } from "@/lib/loan-labels";
import { editGrantColumns } from "@/lib/messages";
import { isOwnLoanPath, replaceDocRow } from "@/lib/loan-docs-server";
import { LOAN_PATH_COLUMNS } from "@/lib/loan-doc-checklist";
import { BILL_TICK_BY, ID_CHECK_COLUMNS } from "@/lib/id-checks";
import {
  ADDRESS_STATUSES, BRAND_MAX, CF_NEW_COLUMNS, EARNING_WORK, EMPLOYMENT_TYPES, MARITAL_STATUSES, MIN_MONTHLY_INCOME, NAME_MAX,
  cfClearCols,
} from "@/lib/creditfair-fields";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The choice fields — the same check at register and at submit (15/12/2026 —
// submit checked none, and the chat sends them only at submit).
const CHOICES: Record<string, { ok: ReadonlySet<string>; msg: string }> = {
  system_type:         { ok: new Set(["off_grid", "on_grid", "hybrid"]), msg: "Choose a valid system type." },
  plant_use_type:      { ok: new Set(["residential", "commercial"]),     msg: "Choose Residential or Commercial." },
  connection_category: { ok: new Set(["domestic", "non_domestic"]),      msg: "Choose Domestic or Non-domestic." },
  // The Credit Fair details (0165); the applicant's work is one of the earning types.
  marital_status:         { ok: new Set<string>(MARITAL_STATUSES), msg: "Choose Married or Single." },
  coapp_marital_status:   { ok: new Set<string>(MARITAL_STATUSES), msg: "Choose Married or Single." },
  employment_type:        { ok: new Set<string>(EARNING_WORK),     msg: "Choose a valid work type." },
  coapp_employment_type:  { ok: new Set<string>(EMPLOYMENT_TYPES), msg: "Choose a valid work type." },
  install_address_status: { ok: new Set<string>(ADDRESS_STATUSES), msg: "Choose Owned, Parents' house or Rented." },
  home_address_status:    { ok: new Set<string>(ADDRESS_STATUSES), msg: "Choose Owned, Parents' house or Rented." },
};
function choiceError(b: Record<string, unknown>, writes: (col: string) => boolean = () => true): string | null {
  for (const [col, c] of Object.entries(CHOICES)) {
    const v = strOrNull(b[col]);
    if (writes(col) && v && !c.ok.has(v)) return c.msg;
  }
  return null;
}
// What an EPC edit writes besides the granted rows' columns: the lock, the
// status move, the consent (only when none is on file) and the activity stamps.
const SUBMIT_STAMP_COLS = new Set([
  "status", "submitted_at", "current_step", "edit_locked", "edit_allow",
  "epc_updated_at", "epc_last_activity_at", "epc_submitted_at",
  "attention_status", "attention_resolved_at", "attention_resolved_by",
  "consent_at", "consent_policies", "consent_ip", "consent_user_agent",
  "step3_completed_at", "step5_completed_at",
]);
// Submit columns whose migration may not be on this DB yet, by migration.
const OPTIONAL_COL_GROUPS = [
  ["lead_owner_name", "lead_owner_phone"],                                              // 0074 / 0089
  ["applicant_earning", "coapp_earning", "coapp_monthly_income", "coapp_role_reason"],  // 0091
  ["epc_submitted_at"],                                                                 // 0147
  [...CF_NEW_COLUMNS],                                                                  // 0165
  [...ID_CHECK_COLUMNS, BILL_TICK_BY],                                                  // 0166
];
// A WRITE naming an unknown column is rejected by PostgREST itself (PGRST204,
// the message names the column) before Postgres could answer 42703.
const missingColumn = (e: { code?: string; message?: string } | null, col?: string) =>
  isUndefinedColumn(e?.code === "PGRST204" ? { ...e, code: UNDEFINED_COLUMN } : e, col);

// A text answer, trimmed and capped.
const capText = (v: unknown, max: number) => strOrNull(v)?.slice(0, max) ?? null;

// Duplicate customer (0127): another EPC already filed a loan for this mobile / PAN
// → stop, without saying which. Only EPCs with Partner Portal v2 (`v2`, 0133; `demo`
// before it); before 0127 the call fails and nothing is blocked.
const TAKEN_MSG = "This customer has already applied through another partner.";
async function customerCheck(db: SupabaseClient, mobile: string | null, pan: string | null): Promise<{ taken: boolean; v2: boolean }> {
  const { data } = await db.rpc("epc_customer_taken", { p_mobile: mobile, p_pan: pan });
  const t = data as { mobile?: boolean; pan?: boolean; v2?: boolean; demo?: boolean } | null;
  const v2 = !!(t?.v2 ?? t?.demo);
  return { taken: v2 && (!!t?.mobile || !!t?.pan), v2 };
}
// The stored application the submit phase reads — besides the checks, what an
// edit keeps (size unit, ROI, state subsidy, consent, Aadhaar numbers), the
// files whose upload stamps move only with the file, every *_path column
// (a sent path is accepted when it's the one on file) (15/12/2026), and the work
// type (a new one clears the team's profession for the old one).
const SUBMIT_SELECT = [
  "id", "epc_business_id", "current_step", "status", "borrower_mobile", "borrower_email", "plant_use_type",
  "submitted_at", "edit_allow", "attention_status", "consent_at", "roi_percent", "state_subsidy",
  "project_size", "project_size_unit", "total_project_cost", "loan_amount_required", "selected_tenure_years",
  "aadhaar_number", "coapp_aadhaar_number", "employment_type", ...LOAN_PATH_COLUMNS,
].join(", ");
type SubmitRow = {
  id: string; epc_business_id: string; current_step: number | null; status: string;
  borrower_mobile: string | null; borrower_email: string | null; plant_use_type: string | null;
  submitted_at: string | null; edit_allow: string[] | null;
  attention_status: string | null; consent_at: string | null;
  roi_percent: number | null; state_subsidy: number | null;
  project_size: number | null; project_size_unit: string | null; total_project_cost: number | null;
  loan_amount_required: number | null; selected_tenure_years: number | null;
  aadhaar_number: string | null; coapp_aadhaar_number: string | null; employment_type: string | null;
} & Record<(typeof LOAN_PATH_COLUMNS)[number], string | null>;
// This submit's file differs from the stored one (an upload stamp moves only then).
const changed = (path: string | null, stored: string | null) => path !== (stored ?? null);
// The Aadhaar number columns a submit writes, by the shared rule (lib/aadhaar-mask):
// null = leave the stored ones (an edit that sends no number for the same card).
function aadhaarWrite(input: unknown, stored: string | null, sameCard: boolean): AadhaarCols | { error: string } | null {
  const raw = strOrNull(input);
  return !raw && sameCard ? null : normalizeAadhaar(raw, stored);
}
function firstIp(req: NextRequest): string | null {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) { const f = xff.split(",")[0].trim(); if (f) return f; }
  return req.headers.get("x-real-ip") || null;
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireLogin(req);
    if (auth instanceof Response) return auth;
    const { token, claims } = auth;
    // EPC accounts only — admins use the 6-step flow with EPC selection.
    if (claims.business_type === "admin") return err("epc_flow_only", 403);
    if (!claims.business_id) return err("unauthorized", 401);

    const body = await req.json().catch(() => ({}));
    const b = body as Record<string, unknown>;
    const phase = String(b.phase ?? "");

    const supabase = dbAs(token);

    // ── Phase 1: register ─────────────────────────────────────
    if (phase === "register") {
      const borrower_name    = strOrNull(b.borrower_name);
      const borrower_mobile  = String(b.borrower_mobile ?? "").replace(/\D/g, "");
      const borrower_email   = strOrNull(b.borrower_email);
      const install_pincode  = strOrNull(b.install_pincode);
      const install_state    = strOrNull(b.install_state);
      const install_district = strOrNull(b.install_district);
      const install_city     = strOrNull(b.install_city);
      const system_type      = strOrNull(b.system_type);
      const plant_use_type   = strOrNull(b.plant_use_type);

      // Only the mobile is required up front — it drives the loan_display_id and
      // identifies the draft. The classic 3-page flow still sends every field
      // (its client enforces them); the chatbot registers with JUST the mobile
      // and fills the rest — plus consent — at submit, after documents are read.
      // Anything present is still format-validated.
      if (!MOBILE_RE.test(borrower_mobile)) return err("Enter a valid 10-digit mobile.", 400);
      if (borrower_email && !EMAIL_RE.test(borrower_email)) return err("Enter a valid email.", 400);
      if (install_pincode && !PINCODE_RE.test(install_pincode)) return err("Enter a valid 6-digit pincode.", 400);
      const choiceErr = choiceError(b);
      if (choiceErr) return err(choiceErr, 400);
      const consented = b.consented === true;
      if ((await customerCheck(supabase, borrower_mobile, null)).taken) return err(TAKEN_MSG, 409);

      // Duplicate warning (NON-blocking): other loan applications already on file
      // for this EPC with the SAME mobile (RLS scopes the query to the caller's
      // own apps). The client shows these so the EPC can avoid making the same
      // profile twice — but creation is never blocked.
      let duplicates: Array<{ id: string; loan_display_id: string | null; borrower_name: string | null; status: string | null }> = [];
      try {
        const { data: dups } = await supabase
          .from("epc_applications")
          .select("id, loan_display_id, borrower_name, aadhaar_name, status")
          .eq("borrower_mobile", borrower_mobile)
          .limit(5);
        duplicates = ((dups ?? []) as Array<Record<string, any>>).map((d) => ({
          id: d.id, loan_display_id: d.loan_display_id,
          borrower_name: d.borrower_name || d.aadhaar_name || null, status: d.status,
        }));
      } catch { /* non-blocking */ }

      // INSERT + field save in one statement. The 0017 gate trigger
      // rejects EPCs without lender approval; RLS scopes to own rows.
      const { data: inserted, error: insErr } = await supabase
        .from("epc_applications")
        .insert({
          epc_business_id: claims.business_id,   // auto-tag — never asked
          created_by: "epc",
          // Hierarchy (0066): the EPC is the creator; leave assigned_to null so
          // it surfaces as unassigned work for an admin to pick up/assign.
          created_by_user_id: claims.business_id,
          last_updated_by_user_id: claims.business_id,
          status: "draft",
          current_step: 2,
          borrower_name,
          borrower_mobile,
          borrower_email,
          install_pincode,
          install_state,
          install_district,
          install_city,
          system_type,
          plant_use_type,
          ...(consented ? {
            consent_at: new Date().toISOString(),
            consent_policies: [...CONSENT_POLICIES],
            consent_ip: firstIp(req),
            consent_user_agent: (req.headers.get("user-agent") ?? "").slice(0, 500),
          } : {}),
        })
        .select("id, loan_display_id")
        .single();
      if (insErr) {
        const msg = insErr.message.includes("loan_app_locked")
          ? "Loan applications unlock after a lender approves your EPC profile."
          : insErr.message;
        return err(msg, 403);
      }
      return NextResponse.json({ ok: true, id: inserted.id, loan_display_id: inserted.loan_display_id, duplicates });
    }

    // ── Phase 2: submit ───────────────────────────────────────
    if (phase === "submit") {
      const appId = String(b.id ?? "");
      if (!UUID_RE.test(appId)) return err("Invalid application id.", 400);

      // Ownership check (RLS also enforces, but explicit 403 beats a
      // silent 0-row update). Also pull the applicant's own contact so we
      // can reject a co-applicant that reuses it.
      const { data: app, error: loadErr } = await supabase
        .from("epc_applications")
        .select(SUBMIT_SELECT)
        .eq("id", appId)
        .maybeSingle<SubmitRow>();
      if (loadErr) return err(loadErr.message, 500);
      if (!app || app.epc_business_id !== claims.business_id) return err("forbidden", 403);
      // A submitted file is LOCKED. The Capital Craft team opens editing by
      // granting specific rows (edit_allow, set from the Message-to-EPC window);
      // a resubmit is allowed only while that grant is non-empty, and is cleared
      // below so the grant is single-use. (The first submit is never locked.)
      // Every filed loan, also one stored unlocked from before 0084 — the
      // Partner Portal offers no edit without a grant (15/12/2026).
      const grant = Array.isArray(app.edit_allow) ? app.edit_allow.filter((k) => typeof k === "string") : [];
      const firstSubmit = !app.submitted_at;
      if (!firstSubmit && grant.length === 0) {
        return err("This application is locked. The Capital Craft team will open it for edits when a change is needed.", 403);
      }
      // An EDIT (the edit chat, or any re-submit of a filed loan) keeps the stored
      // value of what it doesn't send and skips the first-submit gates. With a
      // grant it writes ONLY the granted rows' columns, decided from the STORED
      // grant, never the client (15/12/2026 — a re-submit rewrote the whole form:
      // Category wiped, unit / GPS reset, consent re-stamped). An unlocked draft
      // opened in the edit chat (no grant) keeps the full write. A value is
      // checked only when this submit writes it, so a stored value outside the
      // grant never blocks an edit.
      const isEdit = b.edit === true || !firstSubmit;
      const scoped = isEdit && grant.length > 0;
      const grantCols = editGrantColumns(grant);
      const writes = (col: string) => !scoped || grantCols.has(col);

      // Every document path written must be this loan's own file (applications/<id>/)
      // or the one already on file (15/12/2026 — only the PAN was checked, so any
      // stored object could be attached to this loan and sent to a lender).
      for (const col of LOAN_PATH_COLUMNS) {
        const p = strOrNull(b[col]);
        if (p && writes(col) && p !== app[col] && !isOwnLoanPath(appId, p)) return err("Invalid file.", 400);
      }

      // Page 2 — documents + OCR results (all optional-shaped; server
      // validates what's present).
      const borrower_pan = strOrNull(b.borrower_pan)?.toUpperCase() ?? null;
      if (writes("borrower_pan") && borrower_pan && !PAN_RE.test(borrower_pan)) return err("PAN format is invalid.", 400);
      const borrower_father_name = strOrNull(b.borrower_father_name);

      // Aadhaar numbers by the shared rule (15/12/2026 — a masked read reached here
      // as "1234" and failed the edit): 12 digits → full + masked copy; a masked
      // read keeps the stored number only when its last 4 match. An edit that
      // sends no number for the same card keeps the stored one.
      const aadhaar_front_path       = strOrNull(b.aadhaar_front_path);
      const coapp_aadhaar_front_path = strOrNull(b.coapp_aadhaar_front_path);
      const aadhaar = aadhaarWrite(b.aadhaar_number, app.aadhaar_number,
        isEdit && !changed(aadhaar_front_path, app.aadhaar_front_path));
      if (writes("aadhaar_number") && aadhaar && "error" in aadhaar) return err(AADHAAR_INVALID, 400);
      const coappAadhaar = aadhaarWrite(b.coapp_aadhaar_number, app.coapp_aadhaar_number,
        isEdit && !changed(coapp_aadhaar_front_path, app.coapp_aadhaar_front_path));
      if (writes("coapp_aadhaar_number") && coappAadhaar && "error" in coappAadhaar) {
        return err("Co-applicant Aadhaar number must be 12 digits.", 400);
      }
      const coapp_pan = strOrNull(b.coapp_pan)?.toUpperCase() ?? null;
      if (writes("coapp_pan") && coapp_pan && !PAN_RE.test(coapp_pan)) return err("Co-applicant PAN format is invalid.", 400);

      // Final applicant mobile — the chatbot picks the applicant after the draft
      // was registered under the customer's mobile. Written only when sent.
      const borrower_mobile = String(b.borrower_mobile ?? "").replace(/\D/g, "") || null;
      if (borrower_mobile && !MOBILE_RE.test(borrower_mobile)) return err("Enter a valid 10-digit mobile.", 400);
      // First submit only: the final applicant's mobile / PAN filed by another EPC → stop.
      const check = firstSubmit ? await customerCheck(supabase, borrower_mobile ?? app.borrower_mobile ?? null, borrower_pan) : null;
      if (check?.taken) return err(TAKEN_MSG, 409);

      // Co-applicant contact. Must NOT duplicate the applicant's own
      // email / phone (same rule the admin flow enforces client-side) —
      // as sent in this submit, else as stored. Format-checked like the
      // applicant's (15/12/2026 — stored unchecked).
      const has_coapp = b.has_coapp === true;
      const coapp_mobile = String(b.coapp_mobile ?? "").replace(/\D/g, "") || null;
      const coapp_email  = strOrNull(b.coapp_email);
      const coappMobileIn = writes("coapp_mobile") ? coapp_mobile : null;
      const coappEmailIn  = writes("coapp_email") ? coapp_email : null;
      if (coappMobileIn && !MOBILE_RE.test(coappMobileIn)) return err("Enter a valid 10-digit co-applicant mobile.", 400);
      if (coappEmailIn && !EMAIL_RE.test(coappEmailIn)) return err("Enter a valid co-applicant email.", 400);
      if (has_coapp) {
        const applicantMobile = borrower_mobile ?? String(app.borrower_mobile ?? "").trim();
        const applicantEmail  = String((b.borrower_email !== undefined ? b.borrower_email : app.borrower_email) ?? "").trim().toLowerCase();
        if (coappMobileIn && applicantMobile && coappMobileIn === applicantMobile) {
          return err("Co-applicant mobile cannot be the same as the applicant's.", 400);
        }
        if (coappEmailIn && applicantEmail && coappEmailIn.toLowerCase() === applicantEmail) {
          return err("Co-applicant email cannot be the same as the applicant's.", 400);
        }
      }
      // The register details the chat sends only here — the same checks as at
      // register (15/12/2026 — unchecked at submit).
      const borrower_email  = strOrNull(b.borrower_email);
      const install_pincode = strOrNull(b.install_pincode);
      if (writes("borrower_email") && borrower_email && !EMAIL_RE.test(borrower_email)) return err("Enter a valid email.", 400);
      if (writes("install_pincode") && install_pincode && !PINCODE_RE.test(install_pincode)) return err("Enter a valid 6-digit pincode.", 400);
      const choiceErr = choiceError(b, writes);
      if (choiceErr) return err(choiceErr, 400);

      // Quotation / proforma + geo-tagged rooftop photo.
      const proforma_invoice_path = strOrNull(b.proforma_invoice_path);
      const rooftop_photo_path    = strOrNull(b.rooftop_photo_path);
      // The rooftop GPS is written only when sent; a new photo without one clears
      // the old photo's (15/12/2026 — every Partner Portal submit nulled it).
      const rooftopGps = b.rooftop_photo_gps !== undefined
        ? { rooftop_photo_gps: b.rooftop_photo_gps && typeof b.rooftop_photo_gps === "object" ? b.rooftop_photo_gps : null }
        : changed(rooftop_photo_path, app.rooftop_photo_path) ? { rooftop_photo_gps: null } : {};

      // Lead owner — the EPC's team member who owns this lead (name + phone),
      // captured just before consent. Written best-effort: the columns ship in
      // migrations 0074 (name) / 0089 (phone), so a DB without them yet (42703)
      // simply drops these fields instead of failing the whole submit.
      const lead_owner_name  = strOrNull(b.lead_owner_name);
      const lead_owner_phone = String(b.lead_owner_phone ?? "").replace(/\D/g, "") || null;
      if (writes("lead_owner_phone") && lead_owner_phone && !MOBILE_RE.test(lead_owner_phone)) {
        return err("Enter a valid 10-digit lead owner phone number.", 400);
      }

      // Applicant / co-applicant roles — decided by the chatbot and sent at
      // submit; each written only when sent. The applicant PAN is uploaded with
      // no DB write: its storage path (this app's folder only) is filed as the
      // borrower_pan doc row (no column — on an edit, part of the "pan" grant).
      // DOB arrives as printed (OCR) and is stored only when it reads as a full date.
      const borrower_dob = toIsoDate(strOrNull(b.borrower_dob));
      const borrower_pan_path = !scoped || grant.includes("pan") ? strOrNull(b.borrower_pan_path) : null;
      if (borrower_pan_path && !isOwnLoanPath(appId, borrower_pan_path)) return err("Invalid PAN file.", 400);
      const coapp_relation    = strOrNull(b.coapp_relation);
      const coapp_role_reason = strOrNull(b.coapp_role_reason);
      if (writes("coapp_relation") && coapp_relation && coapp_relation.length > 40) return err("Co-applicant relation is too long.", 400);
      if (writes("coapp_role_reason") && coapp_role_reason && coapp_role_reason.length > 120) return err("Co-applicant reason is too long.", 400);
      for (const k of ["applicant_earning", "coapp_earning"]) {
        if (writes(k) && b[k] != null && typeof b[k] !== "boolean") return err("Earning must be Yes or No.", 400);
      }
      for (const k of ["monthly_income", "coapp_monthly_income"]) {
        const n = numOrNull(b[k]);
        if (writes(k) && b[k] != null && b[k] !== "" && (n == null || n < MIN_MONTHLY_INCOME)) return err("Monthly income must be ₹1,000 or more.", 400);
      }
      // The Credit Fair details (0165): format only (never required), each checked
      // when written; the work types, marital and house statuses are in CHOICES.
      for (const k of ["mobile_aadhaar_linked", "lives_at_install"]) {
        if (writes(k) && b[k] != null && typeof b[k] !== "boolean") return err("Choose Yes or No.", 400);
      }
      const aadhaar_linked_mobile = String(b.aadhaar_linked_mobile ?? "").replace(/\D/g, "") || null;
      if (writes("aadhaar_linked_mobile") && aadhaar_linked_mobile && !MOBILE_RE.test(aadhaar_linked_mobile)) {
        return err("Enter a valid 10-digit Aadhaar-linked mobile.", 400);
      }
      const cfAnswers: Record<string, unknown> = {
        mobile_aadhaar_linked:   b.mobile_aadhaar_linked ?? null,
        aadhaar_linked_mobile,
        marital_status:          strOrNull(b.marital_status),
        coapp_marital_status:    strOrNull(b.coapp_marital_status),
        employment_type:         strOrNull(b.employment_type),
        organization_name:       capText(b.organization_name, NAME_MAX),
        coapp_employment_type:   strOrNull(b.coapp_employment_type),
        coapp_organization_name: capText(b.coapp_organization_name, NAME_MAX),
        install_address_status:  strOrNull(b.install_address_status),
        lives_at_install:        b.lives_at_install ?? null,
        home_address_status:     strOrNull(b.home_address_status),
        panel_brand:             capText(b.panel_brand, BRAND_MAX),
        inverter_brand:          capText(b.inverter_brand, BRAND_MAX),
        bank_branch:             capText(b.bank_branch, BRAND_MAX),
      };
      // Written only when sent; an answer that makes another not apply (the
      // mobile linked to the Aadhaar, living at the site, a non-earning work type)
      // clears that one, and a new work type clears the team's profession.
      const cf: Record<string, unknown> = Object.fromEntries(Object.entries(cfAnswers).filter(([k]) => b[k] !== undefined && writes(k)));
      for (const c of cfClearCols(cf, { employment_type: app.employment_type })) cf[c] = null;
      // A single applicant: the co-applicant's Credit Fair details go too (update-fields COAPP_CLEAR).
      if (b.has_coapp === false) {
        for (const c of ["coapp_marital_status", "coapp_employment_type", "coapp_organization_name", "coapp_monthly_income"]) if (writes(c)) cf[c] = null;
      }
      if (cf.employment_type && cf.employment_type !== app.employment_type) { cf.profession = null; cf.profession_other = null; }

      // Project / loan / tenure on an edit: coalesced with the stored value (they
      // may be blank on legacy/seeded rows), and the first-submit gates are skipped.
      const prevSize = numOrNull(app.project_size);
      const prevCost = numOrNull(app.total_project_cost);
      const prevLoan = numOrNull(app.loan_amount_required);
      const prevTenure = numOrNull(app.selected_tenure_years);

      // Page 3 — project + loan + tenure (coalesced with stored on an edit).
      const project_size         = numOrNull(b.project_size)         ?? (isEdit ? prevSize : null);
      // kW or MW as read from the quotation (the EPC can switch it); none sent →
      // the stored unit on an edit, else kW (15/12/2026 — always saved "kw", so
      // an MW plant was filed 1000× too small).
      const sentUnit = strOrNull(b.project_size_unit)?.toLowerCase() ?? null;
      if (writes("project_size_unit") && sentUnit && !PROJECT_SIZE_UNITS.has(sentUnit)) return err("Choose kW or MW.", 400);
      const project_size_unit = sentUnit ?? (isEdit ? app.project_size_unit : null) ?? "kw";
      const total_project_cost   = numOrNull(b.total_project_cost)   ?? (isEdit ? prevCost : null);
      const loan_amount_required = numOrNull(b.loan_amount_required) ?? (isEdit ? prevLoan : null);
      // A 0/invalid tenure (the chatbot sends 0 when nothing was picked) must NOT
      // be written — the column has a CHECK (1..5). Treat it as absent → coalesce
      // to the stored value on an edit, else null (the fresh-submit gate catches it).
      const bodyTenure = numOrNull(b.selected_tenure_years);
      const selected_tenure_years = (bodyTenure != null && [1, 2, 3, 4, 5].includes(bodyTenure))
        ? bodyTenure
        : (isEdit ? prevTenure : null);
      // EMI figures only make sense with a tenure — null them out otherwise.
      const selected_monthly_emi  = selected_tenure_years != null ? numOrNull(b.selected_monthly_emi) : null;
      const selected_subsidy_emi  = selected_tenure_years != null ? numOrNull(b.selected_subsidy_emi) : null;
      const central_subsidy       = numOrNull(b.central_subsidy);

      if (!isEdit) {
        if (project_size === null || project_size <= 0) return err("Project size is required.", 400);
        if (total_project_cost === null || total_project_cost <= 0) return err("Total project cost is required.", 400);
        if (loan_amount_required === null || loan_amount_required <= 0) return err("Loan amount is required.", 400);
        if (selected_tenure_years === null || ![1, 2, 3, 4, 5].includes(selected_tenure_years)) {
          return err("Select a tenure between 1 and 5 years.", 400);
        }
      }
      // Enforce loan ≤ cost only when this submission actually CHANGES the loan
      // amount or project cost (so a doc-only edit re-sending the hydrated figures
      // unchanged is never blocked by a pre-existing inconsistency it can't edit) —
      // on the figures it leaves on the loan (an ungranted one stays as stored).
      const cost = writes("total_project_cost") ? total_project_cost : prevCost;
      const loan = writes("loan_amount_required") ? loan_amount_required : prevLoan;
      if ((cost !== prevCost || loan !== prevLoan) && loan != null && cost != null && loan > cost) {
        return err("Loan amount cannot exceed project cost.", 400);
      }
      // A blank profile can't be FIRST-submitted — the applicant's Aadhaar (front &
      // back) is the minimum. Accept it from this submit or already on the app; on
      // an edit it's coalesced (and the gate below only runs for a fresh submit).
      const aadhaarFront = aadhaar_front_path ?? app.aadhaar_front_path;
      const aadhaarBack  = strOrNull(b.aadhaar_back_path)  ?? app.aadhaar_back_path;
      if (!isEdit && (!aadhaarFront || !aadhaarBack)) {
        return err("Please upload the applicant's Aadhaar (front and back) before submitting.", 400);
      }

      const now = new Date().toISOString();
      // In the docs-first chatbot, plant_use_type (and other register fields)
      // arrive at submit rather than register — use the freshest value.
      const useType = (writes("plant_use_type") ? strOrNull(b.plant_use_type) : null) ?? app.plant_use_type;
      // A FRESH submit enters the pipeline as "submitted". An EDIT re-submit
      // must NOT move the file backward — an approved/disbursed/rfd app stays
      // where it is (only a still-draft app becomes "submitted").
      const toSubmitted = !isEdit || app.status === "draft";
      // A document's upload stamp moves only when its file changed (15/12/2026 —
      // every submit re-stamped them).
      const stampIfNew = (col: string, path: string | null, stored: string | null) =>
        (changed(path, stored) ? { [col]: path ? now : null } : {});
      const ebill_path = strOrNull(b.ebill_path);
      const bank_statement_path = strOrNull(b.bank_statement_path);
      const bank_account_no = String(b.bank_account_no ?? "").replace(/[\s-]/g, "");
      const bank_ifsc = String(b.bank_ifsc ?? "").trim().toUpperCase();
      // The PAN cards signed + the e-bill name tick (0166): true / false / null as
      // sent; not sent → not written.
      const idChecks: Record<string, boolean | string | null> = Object.fromEntries(ID_CHECK_COLUMNS.flatMap((c) => (typeof b[c] === "boolean" || b[c] === null ? [[c, b[c]]] : [])));
      // A tick sent here was given by the EPC; an untick clears who gave it.
      if ("ebill_name_confirmed" in idChecks) idChecks[BILL_TICK_BY] = idChecks.ebill_name_confirmed === true ? "epc" : null;
      const full: Record<string, unknown> = {
          // Page 2 — applicant docs
          borrower_pan,
          borrower_father_name,
          aadhaar_name:           strOrNull(b.aadhaar_name),
          // The DOB text columns: DD/MM/YYYY, a year-only DOB kept as printed (lib/dates, 15/12/2026).
          aadhaar_dob:            toDobText(strOrNull(b.aadhaar_dob)),
          aadhaar_gender:         strOrNull(b.aadhaar_gender),
          ...(aadhaar && !("error" in aadhaar) ? { aadhaar_number: aadhaar.number, aadhaar_number_masked: aadhaar.masked } : {}),
          aadhaar_care_of:        strOrNull(b.aadhaar_care_of),
          aadhaar_address:        strOrNull(b.aadhaar_address),
          aadhaar_front_path,
          aadhaar_back_path:      strOrNull(b.aadhaar_back_path),
          aadhaar_face_path:      strOrNull(b.aadhaar_face_path),
          ...stampIfNew("kyc_extracted_at", aadhaar_front_path, app.aadhaar_front_path),
          // Page 2 — e-bill
          ebill_path,
          ...stampIfNew("ebill_uploaded_at", ebill_path, app.ebill_path),
          monthly_bill_amount:    numOrNull(b.monthly_bill_amount),
          discom_name:            strOrNull(b.discom_name),
          ca_number:              strOrNull(b.ca_number),
          ebill_address_line:     strOrNull(b.ebill_address_line),
          ebill_name:             strOrNull(b.ebill_name),
          bill_on_applicant_name: typeof b.has_coapp === "boolean" ? !b.has_coapp : null,
          ...idChecks,
          // Page 2 — quotation / proforma + geo-tagged rooftop photo
          proforma_invoice_path,
          ...stampIfNew("proforma_uploaded_at", proforma_invoice_path, app.proforma_invoice_path),
          rooftop_photo_path,
          ...stampIfNew("rooftop_photo_uploaded_at", rooftop_photo_path, app.rooftop_photo_path),
          ...rooftopGps,
          // Lead owner (name + phone) — written only when the caller sends them,
          // so the classic flow never nulls an existing value.
          ...(b.lead_owner_name  !== undefined ? { lead_owner_name } : {}),
          ...(b.lead_owner_phone !== undefined ? { lead_owner_phone } : {}),
          // Applicant / co-applicant roles (chatbot) — written only when sent.
          ...(borrower_mobile ? { borrower_mobile } : {}),
          ...(borrower_dob ? { borrower_dob } : {}),
          ...(b.applicant_earning       !== undefined ? { applicant_earning:       b.applicant_earning } : {}),
          ...(b.monthly_income          !== undefined ? { monthly_income:          numOrNull(b.monthly_income) } : {}),
          ...(b.coapp_earning           !== undefined ? { coapp_earning:           b.coapp_earning } : {}),
          ...(b.coapp_monthly_income    !== undefined ? { coapp_monthly_income:    numOrNull(b.coapp_monthly_income) } : {}),
          ...(b.coapp_role_reason       !== undefined ? { coapp_role_reason } : {}),
          ...(b.coapp_relation          !== undefined ? { coapp_relation } : {}),
          ...(b.coapp_father_name       !== undefined ? { coapp_father_name:       strOrNull(b.coapp_father_name) } : {}),
          ...(b.coapp_aadhaar_face_path !== undefined ? { coapp_aadhaar_face_path: strOrNull(b.coapp_aadhaar_face_path) } : {}),
          // The Credit Fair details (after the incomes, so a clear wins).
          ...cf,
          // Page 2 — co-applicant (only when toggled on)
          coapp_pan,
          coapp_name:                  strOrNull(b.coapp_name),
          coapp_dob:                   toDobText(strOrNull(b.coapp_dob)),
          coapp_mobile,
          coapp_email,
          coapp_pan_path:              strOrNull(b.coapp_pan_path),
          coapp_aadhaar_name:          strOrNull(b.coapp_aadhaar_name),
          coapp_aadhaar_dob:           toDobText(strOrNull(b.coapp_aadhaar_dob)),
          coapp_aadhaar_gender:        strOrNull(b.coapp_aadhaar_gender),
          ...(coappAadhaar && !("error" in coappAadhaar)
            ? { coapp_aadhaar_number: coappAadhaar.number, coapp_aadhaar_number_masked: coappAadhaar.masked } : {}),
          coapp_aadhaar_care_of:       strOrNull(b.coapp_aadhaar_care_of),
          coapp_aadhaar_address:       strOrNull(b.coapp_aadhaar_address),
          coapp_aadhaar_front_path,
          coapp_aadhaar_back_path:     strOrNull(b.coapp_aadhaar_back_path),
          // Page 3 — project + loan + indicative offer
          project_size,
          project_size_unit,
          total_project_cost,
          loan_amount_required,
          // The indicative ROI and the state subsidy (0 for EPCs, owner's decision
          // 24/11) — an edit keeps what's stored (the team may have set them since;
          // 15/12/2026 — reset on every edit). In no grant, so a granted edit skips them.
          roi_percent:   (isEdit ? numOrNull(app.roi_percent) : null) ?? DEFAULT_INDICATIVE_ROI,
          state_subsidy: (isEdit ? numOrNull(app.state_subsidy) : null) ?? 0,
          // Subsidy is residential-only — commercial (C&I) is forced to 0.
          central_subsidy:  useType === "commercial" ? 0 : (central_subsidy ?? 0),
          selected_tenure_years,
          selected_monthly_emi,
          selected_subsidy_emi,
          // Register fields the docs-first chatbot collects AFTER documents.
          // Written ONLY when the caller sends them, so the classic 3-page
          // flow's register values are never overwritten with null.
          ...(b.borrower_name    !== undefined ? { borrower_name:    strOrNull(b.borrower_name) } : {}),
          ...(b.borrower_email   !== undefined ? { borrower_email } : {}),
          ...(b.install_pincode  !== undefined ? { install_pincode } : {}),
          ...(b.install_state    !== undefined ? { install_state:    strOrNull(b.install_state) } : {}),
          ...(b.install_district !== undefined ? { install_district: strOrNull(b.install_district) } : {}),
          ...(b.install_city     !== undefined ? { install_city:     strOrNull(b.install_city) } : {}),
          ...(b.system_type      !== undefined ? { system_type:      strOrNull(b.system_type) } : {}),
          ...(b.plant_use_type   !== undefined ? { plant_use_type:   strOrNull(b.plant_use_type) } : {}),
          // The category is written only when one is sent — never nulled (15/12/2026 —
          // an edit wiped it).
          ...(strOrNull(b.connection_category) ? { connection_category: strOrNull(b.connection_category) } : {}),
          // Bank statement + the details read from it as it was uploaded —
          // written only when present, never nulling what's on file. An IFSC /
          // account no. / mobile / email the reader got wrong is left out rather than
          // failing the submit (the EPC can't correct a read here; the team fills it).
          ...(bank_statement_path ? {
            bank_statement_path,
            bank_statement_method: b.bank_statement_method === "scanned_pdf" ? "scanned_pdf" : "manual_epdf",
            ...stampIfNew("bank_statement_uploaded_at", bank_statement_path, app.bank_statement_path),
          } : {}),
          ...(strOrNull(b.bank_account_holder) ? { bank_account_holder: strOrNull(b.bank_account_holder) } : {}),
          ...(strOrNull(b.bank_name)           ? { bank_name:           strOrNull(b.bank_name) } : {}),
          ...(ACCOUNT_RE.test(bank_account_no) ? { bank_account_no } : {}),
          ...(strOrNull(b.bank_account_type)   ? { bank_account_type:   strOrNull(b.bank_account_type) } : {}),
          ...(IFSC_RE.test(bank_ifsc) ? { bank_ifsc } : {}),
          ...(MOBILE_RE.test(String(b.bank_mobile ?? "")) ? { bank_mobile: String(b.bank_mobile) } : {}),
          ...(EMAIL_RE.test(String(b.bank_email ?? "")) ? { bank_email: String(b.bank_email) } : {}),
          // Consent is captured at the end of the chatbot (just before submit) and
          // recorded once: the first consent's time / IP stays (15/12/2026 — every
          // edit re-stamped it with the EPC's latest IP).
          ...(b.consented === true && !app.consent_at ? {
            consent_at: now, consent_policies: [...CONSENT_POLICIES],
            consent_ip: firstIp(req), consent_user_agent: (req.headers.get("user-agent") ?? "").slice(0, 500),
          } : {}),
          ...(toSubmitted ? { step3_completed_at: now, step5_completed_at: now } : {}),
          // A RESUBMIT (the app was already submitted once) marks the case
          // "Updated" on the EPC portal + floats it up by recency of change.
          ...(app.submitted_at ? { epc_updated_at: now } : {}),
          // Every EPC submit — the first one and each edit — shows the team a
          // message badge on this file (epc_last_activity_at, lib/use-epc-updates)
          // and an entry in My Day's "Submitted by EPC" + the bell (epc_submitted_at, 0147).
          epc_last_activity_at: now,
          epc_submitted_at: now,
          // The EPC re-submitting an edited application AUTO-RESOLVES any open
          // attention — editing IS the fix, so they never mark it resolved by hand.
          ...(app.attention_status === "open" ? {
            attention_status: "resolved", attention_resolved_at: now, attention_resolved_by: "epc",
          } : {}),
          // Into the pipeline (toSubmitted, above). Always LOCK and clear the
          // (single-use) grant.
          ...(toSubmitted ? { status: "submitted", submitted_at: now, current_step: 6 } : {}),
          edit_locked: true,
          edit_allow: [],
      };
      // An edit with a grant: only the granted rows' columns + the lock / status stamps.
      const payload = scoped
        ? Object.fromEntries(Object.entries(full).filter(([k]) => grantCols.has(k) || SUBMIT_STAMP_COLS.has(k)))
        : full;

      // Applicant PAN → its borrower_pan doc row (the profile reads it from
      // there): the new row first, then the older ones go (lib/loan-docs-server).
      // Filed BEFORE the update, so a failure answers an error while the grant
      // is still open for a retry (15/12/2026 — it deleted first and answered ok
      // when the insert failed, leaving the loan with no PAN).
      if (borrower_pan_path) {
        const saved = await replaceDocRow(supabase, {
          application_id: appId, category: "borrower_pan", storage_path: borrower_pan_path,
          file_name: strOrNull(b.borrower_pan_file_name), mime_type: strOrNull(b.borrower_pan_mime), uploaded_by: "epc",
        });
        if (!saved.ok) return err(`Couldn't save the applicant's PAN: ${saved.error}`, 500);
      }

      let patch: Record<string, unknown> = payload;
      let { error: updErr } = await supabase
        .from("epc_applications")
        .update(patch)
        .eq("id", appId);
      // Self-heal: if a migration's columns aren't on this DB yet, drop
      // the group the DB names and retry so submit still succeeds — a DB with
      // 0089 but not 0091 keeps the lead owner.
      for (let i = 0; i < OPTIONAL_COL_GROUPS.length && missingColumn(updErr); i++) {
        const missing = OPTIONAL_COL_GROUPS.find((g) => g.some((c) => c in patch && missingColumn(updErr, c)));
        if (!missing) break;
        patch = omitKeys(patch, missing);
        ({ error: updErr } = await supabase
          .from("epc_applications")
          .update(patch)
          .eq("id", appId));
      }
      if (updErr) return err(`Submit failed: ${updErr.message}`, 500);

      // Partner Portal v2: a filed loan is a project (0129) — made on its first submit.
      if (check?.v2) {
        const { error: pErr } = await supabase.rpc("epc_projects_from_loans", { p_business: claims.business_id });
        if (pErr) console.warn("[epc/loan-apply] project for the loan:", pErr.message);
      }

      return NextResponse.json({ ok: true, id: appId });
    }

    return err("Unknown phase.", 400);
  } catch (e) {
    const msg = errText(e);
    console.error("[epc/loan-apply] error:", msg);
    return err(msg, 500);
  }
}
