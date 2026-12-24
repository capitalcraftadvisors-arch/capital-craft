-- 0157 · An EPC can't change the Capital Craft team's columns of its own loan, nor a
-- submitted loan's details outside the rows the team opened (audit, 15/12/2026:
-- epc-can-patch-decision-columns, edit-lock-not-enforced).
--
-- Why: own_applications_update (0120) lets an EPC OWNER / ADMIN (SALES: its own
-- files) UPDATE any column of its loans straight through the API. The older guards
-- cover a few columns only (0044, 0111, 0121, 0138) and wave through any token whose
-- business_type is null. edit_locked / edit_allow (0084 / 0085) were checked only
-- by /api/epc/loan-apply, never by the database.
--
-- Who is checked: decided by the token's role, as in 0135, never by a null business_type.
--   free        direct database work (no API role: migrations, pg_cron, SQL editor),
--               the service role, and a Capital Craft team login (business_type
--               'admin'). The team's own rules stay in 0092 / 0121.
--   restricted  every other caller: EPC logins (any business_type, null included),
--               anon, and a SECURITY DEFINER function called by any of them.
--   A trusted SECURITY DEFINER function (e.g. a future lender webhook) must name
--   the guarded columns it changes, for its own transaction only:
--     perform set_config('cc.loan_guard_allow', 'status,approved_lender,approved_at', true);
--
-- Rules for a restricted caller (an INSERT is compared with an empty new row):
--   1. The team's columns never change (team_cols below): approval, rejection,
--      sanction, disbursement and charges, the Pendings reviews, hold, abort, docs
--      sent, RFD, credit, NBFC, status_history, the case's assignment, and is_demo.
--   2. status only draft → submitted; submitted_at only while the loan is a draft.
--   3. edit_locked only → true. edit_allow and tranche2_allow only → '{}' (an EPC
--      can clear a grant, never add one). tranche2_submitted_at never goes back to
--      null and gets the server's clock, as in 0138, which skips a null business_type.
--   4. consent_* only while consent_at is null: the first consent is kept.
--   5. A submitted loan (status not draft, or submitted_at set): an applicant /
--      co-applicant / project / loan / bank column changes only when the team's
--      grant opens it. The grant is edit_allow as it was before this update, with
--      the same key → columns map as EDIT_GRANT_COLUMNS in admin/src/lib/messages.ts.
--      Keep the two in step.
--   Everything else stays free: attention_*, msg_*_seen_at, epc_*_at,
--   tranche2_docs / tranche2_epc_at, current_step, step*_completed_at, …
--
-- EPC writes to epc_applications, as read 15/12/2026 (all pass these rules once the
-- app is deployed, see the deploy order below):
--   * /api/epc/loan-apply register: INSERT with the EPC's token. status 'draft',
--     current_step, created_by, created_by_user_id, last_updated_by_user_id,
--     borrower_* / install_* / system_type / plant_use_type, and consent_* when given.
--   * /api/epc/loan-apply submit: UPDATE with the EPC's token. On a draft, the form's
--     columns, consent_*, status draft → submitted, submitted_at, current_step.
--     On an edit, only the granted keys' columns. Every submit also writes
--     edit_locked = true, edit_allow = '{}', epc_updated_at, epc_last_activity_at,
--     epc_submitted_at, step3_completed_at, step5_completed_at, and resolves
--     attention_status / attention_resolved_at / attention_resolved_by.
--   * /api/messages with the EPC's token:
--       seen     msg_epc_seen_at
--       send     epc_last_activity_at
--       resolve  attention_*, epc_last_activity_at, edit_allow = '{}', tranche2_allow = '{}'
--       reopen   attention_*
--   * Partner Portal browser, app/dashboard/[id]/disbursement/page.tsx (2nd-tranche
--     Send): tranche2_submitted_at, tranche2_allow = '{}', epc_last_activity_at, attention_*.
--   * stamp_tranche2_docs (0125): a SECURITY DEFINER trigger. It runs under the EPC's
--     token when the EPC adds or removes a 2nd-tranche document, and writes
--     tranche2_docs and tranche2_epc_at.
--   * /api/admin/loan-app/[id]/bundle-docs also takes an EPC token for the EPC's own
--     loan (no Partner Portal page calls it). It writes *_path and the details read
--     from the documents, which rule 5 locks after submit like any other detail.
--   These write no loan row: /api/upload, the extract-* routes the Partner Portal chat
--   calls, the other /api/epc/** routes, the RPCs (epc_projects_from_loans, …) and the
--   edge functions.
--
-- Not changed: existing rows; an EPC deleting its own loan (own_applications_delete).
--
-- Deploy order: the app first, then this migration. On an edit, /api/epc/loan-apply
-- must write only the granted keys' columns and must write consent only while
-- consent_at is null. The route deployed today rewrites every column on an edit, so
-- every EPC edit re-submit would fail with loan_locked.
--
-- rollback:
--   drop trigger if exists trg_epc_loan_column_guard on epc_applications;
--   drop function if exists guard_epc_loan_columns();

create or replace function guard_epc_loan_columns()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_role text := auth.jwt() ->> 'role';
  -- Rule 1. Columns are looked up by name, so a column a database doesn't have yet is skipped.
  team_cols constant text[] := array[
    'approved_lender', 'approved_at', 'rejected_lender', 'rejected_at', 'rejection_reason',
    'approval_details', 'approval_details_filled', 'approval_details_locked',
    'sanction_details_locked', 'disbursement_details_locked', 'sanction_letter_unavailable', 'sanctioned_amount',
    'first_disbursement_amount', 'first_disbursement_date',
    'first_processing_fee', 'first_legal_charges', 'first_cersai_charges',
    'second_disbursement_amount', 'second_disbursement_date',
    'completion_docs_status', 'completion_reviewed_at', 'completion_reviewed_by',
    'approval_review_status', 'approval_review_note', 'approval_reviewed_at', 'approval_reviewed_by',
    'disb1_review_status', 'disb1_review_note', 'disb1_reviewed_at', 'disb1_reviewed_by',
    'disb2_review_status', 'disb2_review_note', 'disb2_reviewed_at', 'disb2_reviewed_by',
    'aborted_at', 'abort_reason', 'hold_at', 'status_before_hold', 'status_history',
    'reviewed_by', 'reviewed_at', 'review_notes', 'docs_sent_at', 'rfd_at', 'credit_score', 'credit_ntc',
    'nbfc_name', 'nbfc_submitted_at', 'nbfc_decision', 'nbfc_decision_at', 'tranche2_emailed_at',
    'assigned_to', 'assigned_to_user_id', 'is_demo'];
  -- Rule 5: lib/messages.ts EDIT_GRANT_COLUMNS. A front or back key opens the pair
  -- (aadhaar_front → aadhaar). The document-row keys (selfie, other_docs,
  -- extra_bills, extra_rooftops) and unknown keys open no column.
  -- pan_signed / coapp_pan_signed / ebill_name_confirmed(_by): migration 0166 (a re-read
  -- PAN carries its signature; a new ID or bill may change the e-bill name tick).
  grant_map constant jsonb := '{
    "aadhaar": ["aadhaar_name", "aadhaar_dob", "aadhaar_gender", "aadhaar_number", "aadhaar_number_masked",
                "aadhaar_care_of", "aadhaar_address", "aadhaar_front_path", "aadhaar_back_path", "aadhaar_face_path",
                "kyc_extracted_at", "ebill_name_confirmed", "ebill_name_confirmed_by"],
    "pan": ["borrower_pan", "borrower_father_name", "borrower_dob", "pan_signed", "ebill_name_confirmed",
            "ebill_name_confirmed_by"],
    "ebill": ["ebill_path", "ebill_uploaded_at", "monthly_bill_amount", "discom_name", "ca_number",
              "ebill_address_line", "ebill_name", "ebill_name_confirmed", "ebill_name_confirmed_by"],
    "rooftop": ["rooftop_photo_path", "rooftop_photo_uploaded_at", "rooftop_photo_gps"],
    "bank": ["bank_statement_path", "bank_statement_method", "bank_statement_uploaded_at", "bank_account_holder",
             "bank_name", "bank_account_no", "bank_account_type", "bank_ifsc", "bank_mobile", "bank_email",
             "bank_branch"],
    "coapp_aadhaar": ["coapp_aadhaar_name", "coapp_aadhaar_dob", "coapp_aadhaar_gender", "coapp_aadhaar_number",
                      "coapp_aadhaar_number_masked", "coapp_aadhaar_care_of", "coapp_aadhaar_address",
                      "coapp_aadhaar_front_path", "coapp_aadhaar_back_path", "coapp_aadhaar_face_path",
                      "coapp_name", "bill_on_applicant_name", "ebill_name_confirmed", "ebill_name_confirmed_by"],
    "coapp_pan": ["coapp_pan", "coapp_pan_path", "coapp_father_name", "coapp_dob", "coapp_name", "bill_on_applicant_name",
                  "coapp_pan_signed", "ebill_name_confirmed", "ebill_name_confirmed_by"],
    "coapp_mobile": ["coapp_mobile"],
    "coapp_email": ["coapp_email"],
    "borrower_email": ["borrower_email"],
    "install_pincode": ["install_pincode", "install_state", "install_district", "install_city"],
    "system_type": ["system_type"],
    "plant_use_type": ["plant_use_type", "central_subsidy", "selected_subsidy_emi"],
    "connection_category": ["connection_category"],
    "quotation": ["proforma_invoice_path", "proforma_uploaded_at", "project_size", "project_size_unit", "total_project_cost",
                  "panel_brand", "inverter_brand"],
    "brands": ["panel_brand", "inverter_brand"],
    "loan_amount": ["loan_amount_required", "selected_monthly_emi", "selected_subsidy_emi"],
    "loan_config": ["selected_tenure_years", "selected_monthly_emi", "selected_subsidy_emi", "central_subsidy"],
    "lead_owner_name": ["lead_owner_name"],
    "lead_owner_phone": ["lead_owner_phone"],
    "aadhaar_mobile": ["mobile_aadhaar_linked", "aadhaar_linked_mobile"],
    "marital_status": ["marital_status", "coapp_marital_status"],
    "work": ["employment_type", "profession", "profession_other", "organization_name", "monthly_income",
             "coapp_employment_type", "coapp_organization_name", "coapp_monthly_income"],
    "home": ["install_address_status", "lives_at_install", "home_address_status"]
  }';
  -- Rule 5: a submitted loan's details that no grant opens (the applicant's name and
  -- mobile, ROI, state subsidy, the roles' earnings, the legacy 0001 / step-4 columns).
  ungranted_cols constant text[] := array[
    'borrower_name', 'borrower_mobile', 'borrower_address', 'borrower_pincode', 'borrower_city', 'borrower_state',
    'loan_amount', 'tenure_months', 'system_capacity_kw', 'system_cost', 'down_payment', 'install_address',
    'annual_income', 'extra', 'customer_photo_path', 'roi_percent', 'state_subsidy',
    'applicant_earning', 'coapp_earning', 'coapp_relation', 'coapp_role_reason'];
  consent_cols constant text[] := array['consent_at', 'consent_policies', 'consent_ip', 'consent_user_agent'];
  n jsonb;
  r jsonb;
  allowed text[];
  opened text[];
  team_bad text[];
  locked_bad text[];
  k text;
begin
  if v_role is null or v_role = 'service_role' or auth.jwt() ->> 'business_type' = 'admin' then
    return new;
  end if;

  allowed := coalesce(regexp_split_to_array(btrim(nullif(current_setting('cc.loan_guard_allow', true), '')), '\s*,\s*'), '{}');
  n := to_jsonb(new);
  if tg_op = 'UPDATE' then
    r := to_jsonb(old);
  else
    -- A new row against itself with every value unset: the defaults (false, empty)
    -- count as unset, as does the intake RM that trg_auto_assign_apps (0071) has set.
    select jsonb_object_agg(key, case when value in ('false', '[]', '{}') then value else 'null' end)
      into r from jsonb_each(n);
    r := r || jsonb_build_object('status', 'draft',
                                 'assigned_to', n -> 'assigned_to', 'assigned_to_user_id', n -> 'assigned_to_user_id');
  end if;

  -- 1. The team's columns.
  select array_agg(t.col) into team_bad
    from unnest(team_cols) t(col)
   where n ? t.col and (n -> t.col) is distinct from coalesce(r -> t.col, 'null');

  -- 2. status draft → submitted only; submitted_at only on a draft.
  if (n ->> 'status') is distinct from (r ->> 'status')
     and not (r ->> 'status' = 'draft' and n ->> 'status' = 'submitted') then
    team_bad := array_append(team_bad, 'status');
  end if;
  if (n -> 'submitted_at') is distinct from coalesce(r -> 'submitted_at', 'null')
     and (r ->> 'status') is distinct from 'draft' then
    team_bad := array_append(team_bad, 'submitted_at');
  end if;

  -- 3. The lock and the grants: lock only, clear only.
  if n ? 'edit_locked' and (n -> 'edit_locked') is distinct from coalesce(r -> 'edit_locked', 'null')
     and (n -> 'edit_locked') is distinct from 'true' then
    team_bad := array_append(team_bad, 'edit_locked');
  end if;
  foreach k in array array['edit_allow', 'tranche2_allow'] loop
    if n ? k and (n -> k) is distinct from coalesce(r -> k, 'null') and jsonb_array_length(n -> k) > 0 then
      team_bad := array_append(team_bad, k);
    end if;
  end loop;
  if n ? 'tranche2_submitted_at' and (r ->> 'tranche2_submitted_at') is not null
     and (n ->> 'tranche2_submitted_at') is null then
    team_bad := array_append(team_bad, 'tranche2_submitted_at');
  end if;

  -- 4. The first consent is kept.
  if (r ->> 'consent_at') is not null then
    team_bad := team_bad || array(
      select t.col from unnest(consent_cols) t(col)
       where n ? t.col and (n -> t.col) is distinct from coalesce(r -> t.col, 'null'));
  end if;

  team_bad := array(select t.col from unnest(team_bad) t(col) where not (t.col = any (allowed)));
  if cardinality(team_bad) > 0 then
    raise exception 'loan_team_only' using errcode = 'check_violation', detail = array_to_string(team_bad, ', ');
  end if;

  -- 5. A submitted loan: its details change only where the team's grant opens them.
  if (r ->> 'status') is distinct from 'draft' or (r ->> 'submitted_at') is not null then
    select coalesce(array_agg(distinct x.col), '{}') into opened
      from jsonb_array_elements_text(coalesce(r -> 'edit_allow', '[]')) g(grant_key)
      cross join lateral jsonb_array_elements_text(grant_map -> regexp_replace(g.grant_key, '_(front|back)$', '')) x(col);
    select array_agg(d.col) into locked_bad
      from (select unnest(ungranted_cols) as col
            union
            select v.col from jsonb_each(grant_map) e cross join lateral jsonb_array_elements_text(e.value) v(col)) d
     where n ? d.col and (n -> d.col) is distinct from coalesce(r -> d.col, 'null')
       and not (d.col = any (opened)) and not (d.col = any (allowed));
    if cardinality(locked_bad) > 0 then
      raise exception 'loan_locked' using errcode = 'check_violation', detail = array_to_string(locked_bad, ', ');
    end if;
  end if;

  -- The Send time is the server's clock (0138 does this only for a typed EPC).
  if n ? 'tranche2_submitted_at' and (n -> 'tranche2_submitted_at') is distinct from coalesce(r -> 'tranche2_submitted_at', 'null') then
    new.tranche2_submitted_at := now();
  end if;
  return new;
end $$;

drop trigger if exists trg_epc_loan_column_guard on epc_applications;
create trigger trg_epc_loan_column_guard
  before insert or update on epc_applications
  for each row execute function guard_epc_loan_columns();
