-- 0165 · Credit Fair foundation (Stage 1 + Stage 2, 23/12/2026; build contract
-- D:/capital craft/creditfair-api/stage2-spec.md). Additive and safe to re-run: every
-- column and table is "if not exists", every named constraint, policy, trigger and
-- function is dropped first. No existing row changes and no loan is changed by Credit Fair.
--
--   A. epc_applications: the 12 new columns Credit Fair needs, all nullable, no default.
--        mobile_aadhaar_linked, aadhaar_linked_mobile   the applicant's mobile is linked to
--                                                       their Aadhaar, else the linked number
--        marital_status, coapp_marital_status          married | single
--        coapp_employment_type, coapp_organization_name   the co-applicant's work
--        install_address_status, lives_at_install,     owned | parents | rented, and whether
--        home_address_status                           the applicant lives at the site
--        panel_brand, inverter_brand                   read from the quotation and corrected in the loan
--                                                      chats; left empty with Add later, a quotation
--                                                      uploaded later fills an empty brand
--        bank_branch                                   read from the statement or the IFSC
--      (Where the consent was given, Credit Fair's Save Consent latitude / longitude, is on
--      hold until the user decides; no column for it yet.)
--      Reused as they are: employment_type (now salaried, self_employed, professional,
--      pensioner, housewife, unemployed; the app checks it, no DB CHECK, because old rows
--      hold free text), organization_name, monthly_income, coapp_monthly_income, coapp_email.
--      The EPC edit grants for all of them: 0157 grant_map = lib/messages.ts EDIT_GRANT_COLUMNS.
--   B. Credit Fair's webhooks. POST /api/webhooks/creditfair/<env>/<token> checks the token
--      (Cloud Run env vars CREDITFAIR_WEBHOOK_TOKEN_UAT / _LIVE), then calls
--      creditfair_save_webhook() with the anon key. Each event is one row in
--      creditfair_webhook_events (same env and same body = one row), which only the Capital
--      Craft team reads. Credit Fair's bodies carry no time or event id, so the same body
--      coming again is either Credit Fair's retry or the same state again (a co-applicant
--      asked for a second time, NACH active again): the row then counts it
--      (times_received + 1, last_received_at = now). The later step that applies events to
--      loans treats a row as new while processed_at is null or last_received_at > processed_at,
--      and reads the event from raw_body (the payload column is a convenience copy). That
--      step comes once Credit Fair confirms how the Credit-Fair-Signature header is made.
--   C. Stage 1 tables that nothing writes yet: creditfair_applications (our loan and Credit
--      Fair's application, one row per env; kept, unlinked, if the loan is ever deleted) and
--      lender_api_calls (append-only log of API calls: no request or response bodies, no
--      personal data).
--
-- Key choice (a): the RPC checks the URL token against a stored sha256 hash per env, in
--   creditfair_webhook_keys (hashes only, readable by no one: the cron_keys pattern, 0131).
--   Why: Credit Fair already holds the URL token, so no second secret is needed. A direct
--   anon call to the RPC still needs the real token. A UAT token can't write 'live' rows.
--   Each database holds only its own env's key (below).
--
-- Where each env's events land (decided 23/12/2026): both links are on app.capitalcraft.in,
--   the PROD Cloud Run (the fixed IP Credit Fair knows).
--     live  stored in the PROD database, the app's own.
--     uat   stored in the TEST database: the PROD server calls creditfair_save_webhook on
--           the TEST project, with the server-only settings CREDITFAIR_UAT_SUPABASE_URL and
--           CREDITFAIR_UAT_SUPABASE_ANON_KEY (lib/creditfair-webhook webhookDb). So
--           localhost, which is on TEST, sees the events of the UAT applications it made.
--           Without those settings (localhost) a UAT event goes into the app's own
--           database, which there is TEST already. Only one of the two set, or neither
--           on a server whose own database is PROD: nothing is stored, the route answers
--           500 (logged) and Credit Fair sends it again. A UAT event never lands in PROD.
--   Each database holds only its own env's key (one seed file each): TEST the UAT token's
--   hash, PROD the live token's hash. The function answers invalid_key for an env with no
--   key, so a UAT event is never stored in PROD, nor a live one in TEST.
--   A laptop's UAT calls also leave from the PROD server's IP: /api/creditfair/uat-relay
--   (lib/creditfair-relay, UAT only), key CREDITFAIR_RELAY_KEY.
--
-- DEPLOY ORDER:
--   1) this migration on TEST, then PROD (TEST stores the UAT events, PROD the live ones).
--   2) seed the keys (outside the repo, D:/capital craft/creditfair-api; how to make each
--      hash: seed-webhook-keys.sql): fill a private copy of seed-webhook-key-uat-TEST.sql
--      (the UAT token's hash) and run it on TEST only; fill a private copy of
--      seed-webhook-key-live-PROD.sql (the live token's hash) and run it on PROD only. Never
--      commit them. Until a seed runs, that env's events are invalid_key, the route answers
--      500 and Credit Fair retries.
--   3) once, on Cloud Run (later deploys keep them). First add two secrets in Secret
--      Manager, each readable by the compute service account: CREDITFAIR_UAT_SUPABASE_ANON_KEY
--      (the TEST project's anon key) and CREDITFAIR_RELAY_KEY (a long random key; the same
--      value goes in the laptop's .env.local with
--      CREDITFAIR_RELAY_URL=https://app.capitalcraft.in/api/creditfair/uat-relay). Then
--      (PowerShell: keep each quoted value in its double quotes):
--      gcloud run services update capitalcraft-app --region=asia-southeast1 "--update-secrets=CREDITFAIR_WEBHOOK_TOKEN_UAT=CREDITFAIR_WEBHOOK_TOKEN_UAT:latest,CREDITFAIR_WEBHOOK_TOKEN_LIVE=CREDITFAIR_WEBHOOK_TOKEN_LIVE:latest,CREDITFAIR_UAT_SUPABASE_ANON_KEY=CREDITFAIR_UAT_SUPABASE_ANON_KEY:latest,CREDITFAIR_RELAY_KEY=CREDITFAIR_RELAY_KEY:latest" "--update-env-vars=CREDITFAIR_UAT_SUPABASE_URL=<the TEST project's URL>"
--   4) the app. It writes the new columns, so this migration must already be on PROD.
--   5) 0157 keeps its own order (app first, then TEST, then PROD). 0157 skips columns a
--      database doesn't have yet, so 0157 and 0165 can be applied in either order.
--   6) once: Cloud Run's request log keeps each request's full address, which holds the
--      token. Leave these requests out of the logs:
--      gcloud logging sinks update _Default --add-exclusion=name=creditfair-webhook-links,filter='resource.type="cloud_run_revision" AND httpRequest.requestUrl:"/api/webhooks/creditfair/"'
--      (the app's own error lines name only the env, so they stay). If request logs with
--      these links were ever exported or shared, make new tokens and send Credit Fair the
--      new links. Until the Credit-Fair-Signature check exists, the token is the only key.
--
-- rollback (the app first, since it writes these columns; dropping them loses their answers):
--   drop function if exists creditfair_save_webhook(text, text, text, jsonb, text, text, text, text, text);
--   drop table if exists creditfair_webhook_events, creditfair_webhook_keys,
--     lender_api_calls, creditfair_applications;
--   alter table epc_applications drop column if exists mobile_aadhaar_linked,
--     drop column if exists aadhaar_linked_mobile, drop column if exists marital_status,
--     drop column if exists coapp_marital_status, drop column if exists coapp_employment_type,
--     drop column if exists coapp_organization_name, drop column if exists install_address_status,
--     drop column if exists lives_at_install, drop column if exists home_address_status,
--     drop column if exists panel_brand, drop column if exists inverter_brand,
--     drop column if exists bank_branch;
--   (the constraints in A go with their columns; 0025's employment_type CHECK is not put back.)

-- ── A. The new loan columns ─────────────────────────────────────────────────────────
alter table public.epc_applications
  add column if not exists mobile_aadhaar_linked   boolean,
  add column if not exists aadhaar_linked_mobile   text,
  add column if not exists marital_status          text,
  add column if not exists coapp_marital_status    text,
  add column if not exists coapp_employment_type   text,
  add column if not exists coapp_organization_name text,
  add column if not exists install_address_status  text,
  add column if not exists lives_at_install        boolean,
  add column if not exists home_address_status     text,
  add column if not exists panel_brand             text,
  add column if not exists inverter_brand          text,
  add column if not exists bank_branch             text;

-- 0025 wrote a CHECK (salaried / self_employed only) inside `add column if not exists
-- employment_type`; where the column came from 0001 it never took effect. employment_type
-- now takes 6 values and the app checks it, so a database that has that CHECK drops it.
alter table public.epc_applications
  drop constraint if exists epc_applications_employment_type_check,
  drop constraint if exists epc_app_aadhaar_linked_mobile_chk,
  drop constraint if exists epc_app_marital_status_chk,
  drop constraint if exists epc_app_coapp_marital_status_chk,
  drop constraint if exists epc_app_coapp_employment_type_chk,
  drop constraint if exists epc_app_install_address_status_chk,
  drop constraint if exists epc_app_home_address_status_chk;

alter table public.epc_applications
  add constraint epc_app_aadhaar_linked_mobile_chk
    check (aadhaar_linked_mobile is null or aadhaar_linked_mobile ~ '^[6-9][0-9]{9}$'),
  add constraint epc_app_marital_status_chk
    check (marital_status is null or marital_status in ('married', 'single')),
  add constraint epc_app_coapp_marital_status_chk
    check (coapp_marital_status is null or coapp_marital_status in ('married', 'single')),
  add constraint epc_app_coapp_employment_type_chk
    check (coapp_employment_type is null or coapp_employment_type in
           ('salaried', 'self_employed', 'professional', 'pensioner', 'housewife', 'unemployed')),
  add constraint epc_app_install_address_status_chk
    check (install_address_status is null or install_address_status in ('owned', 'parents', 'rented')),
  add constraint epc_app_home_address_status_chk
    check (home_address_status is null or home_address_status in ('owned', 'parents', 'rented'));

comment on column public.epc_applications.mobile_aadhaar_linked is
  'The applicant''s mobile is linked to their Aadhaar (Credit Fair isCommunicationMobileNumberAadharLinked).';
comment on column public.epc_applications.aadhaar_linked_mobile is
  'The applicant''s Aadhaar-linked mobile, kept only when mobile_aadhaar_linked is false (Credit Fair aadharLinkedMobileNumber).';
comment on column public.epc_applications.marital_status is
  'Applicant: married | single (Credit Fair maritalStatus M / S). Both married when the co-applicant is the spouse.';
comment on column public.epc_applications.coapp_marital_status is
  'Co-applicant: married | single (Credit Fair coApplicant.maritalStatus).';
comment on column public.epc_applications.coapp_employment_type is
  'Co-applicant''s work: salaried | self_employed | professional | pensioner | housewife | unemployed (Credit Fair employmentStatus).';
comment on column public.epc_applications.coapp_organization_name is
  'Co-applicant''s employer, business, clinic or firm, or pension payer (Credit Fair co-applicant companyName).';
comment on column public.epc_applications.install_address_status is
  'Installation property: owned | parents | rented (Credit Fair INSTALLATION addressStatus).';
comment on column public.epc_applications.lives_at_install is
  'The applicant lives at the installation address: the CURRES / PERMA status is then install_address_status.';
comment on column public.epc_applications.home_address_status is
  'The applicant''s home: owned | parents | rented, kept only when lives_at_install is false (Credit Fair CURRES / PERMA addressStatus).';
comment on column public.epc_applications.panel_brand is
  'Solar panel make, read from the quotation and corrected in the loan chats; left empty with Add later, a quotation uploaded later fills an empty brand (Credit Fair panelToBeInstalled).';
comment on column public.epc_applications.inverter_brand is
  'Inverter make, read from the quotation and corrected in the loan chats; left empty with Add later, a quotation uploaded later fills an empty brand (Credit Fair inverterToBeInstalled).';
comment on column public.epc_applications.bank_branch is
  'Bank branch, read from the statement or looked up from the IFSC (Credit Fair bankBranch).';

-- ── B. Webhook storage ──────────────────────────────────────────────────────────────
-- The URL token of each env, as a hex sha256 only. Filled by the one-off seed SQL kept
-- outside the repo (deploy step 2); an unfilled placeholder fails the hex check.
create table if not exists public.creditfair_webhook_keys (
  env        text primary key check (env in ('uat', 'live')),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.creditfair_webhook_keys enable row level security; -- no policies: the definer function only
revoke all on public.creditfair_webhook_keys from anon, authenticated;
comment on table public.creditfair_webhook_keys is
  'Credit Fair webhook URL token per env, as hex sha256 only. Read by creditfair_save_webhook() alone.';

-- Every event Credit Fair sends: one row per env and body, each repeat counted.
-- raw_body is the text as received and the only trusted copy; payload is it parsed (null
-- when it could not be read as JSON); signature is the Credit-Fair-Signature header of the
-- first one. received_at = the first time, last_received_at = the latest. processed_at
-- stays null until events are applied to loans (later); a repeat after that
-- (last_received_at > processed_at) is applied again.
create table if not exists public.creditfair_webhook_events (
  id               bigint generated always as identity primary key,
  env              text not null check (env in ('uat', 'live')),
  received_at      timestamptz not null default now(),
  last_received_at timestamptz not null default now(),
  times_received   integer not null default 1 check (times_received >= 1),
  body_sha256      text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  raw_body         text not null,
  payload          jsonb,
  signature        text,
  application_no   text,
  type             text,
  status           text,
  unique_id_number text,
  processed_at     timestamptz,
  constraint creditfair_webhook_events_env_body_key unique (env, body_sha256)
);
create index if not exists creditfair_webhook_events_app_no_idx
  on public.creditfair_webhook_events (application_no);
create index if not exists creditfair_webhook_events_received_idx
  on public.creditfair_webhook_events (received_at desc);
-- What is still to apply: never applied, or come again since.
create index if not exists creditfair_webhook_events_unprocessed_idx
  on public.creditfair_webhook_events (last_received_at)
  where processed_at is null or last_received_at > processed_at;

alter table public.creditfair_webhook_events enable row level security;
-- Rows are written only by creditfair_save_webhook() below; the team reads them.
revoke all on public.creditfair_webhook_events from anon;
revoke insert, update, delete, truncate on public.creditfair_webhook_events from authenticated;
drop policy if exists creditfair_webhook_events_admin_read on public.creditfair_webhook_events;
create policy creditfair_webhook_events_admin_read on public.creditfair_webhook_events
  for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin');
comment on table public.creditfair_webhook_events is
  'Every Credit Fair webhook event: one row per env and body, repeats counted (times_received, last_received_at). Written only by creditfair_save_webhook(); read by the Capital Craft team.';
comment on column public.creditfair_webhook_events.raw_body is
  'The body exactly as received: the record of the event. Applying an event reads it from here.';
comment on column public.creditfair_webhook_events.payload is
  'raw_body parsed (by the database when it is plain JSON, else the route''s lenient parse for "returnCode": 000000). A convenience copy.';

-- Store one event. Answers {ok, id, duplicate} or {ok:false, error: invalid_key | too_large}.
-- duplicate = this body came before (the row's times_received went up). The body's hash is
-- made here, and a body that is plain JSON is parsed here too (the caller's parsed copy and
-- fields are used only when it isn't, the copy only up to what the body could make).
-- Changes no loan.
drop function if exists public.creditfair_save_webhook(text, text, text, jsonb, text, text, text, text, text);
create function public.creditfair_save_webhook(
  p_env              text,
  p_token            text,
  p_raw_body         text,
  p_payload          jsonb,
  p_signature        text,
  p_application_no   text,
  p_type             text,
  p_status           text,
  p_unique_id_number text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash    text;
  v_payload jsonb;
  v_obj     boolean;
  v_id      bigint;
  v_times   integer;
begin
  -- The key: the env's own URL token (a UAT token can't write 'live' rows).
  if coalesce(p_env, '') not in ('uat', 'live') or coalesce(p_token, '') = '' or not exists (
    select 1 from creditfair_webhook_keys k
     where k.env = p_env
       and k.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ) then
    return jsonb_build_object('ok', false, 'error', 'invalid_key');
  end if;
  if p_raw_body is null or octet_length(p_raw_body) > 1048576 then
    return jsonb_build_object('ok', false, 'error', 'too_large');
  end if;

  v_hash := encode(sha256(convert_to(p_raw_body, 'UTF8')), 'hex');

  -- The parsed copy follows the body: a body that is plain JSON is read here. Credit
  -- Fair's "returnCode": 000000 isn't, so then the route's copy is kept, when it is no
  -- bigger than the body could make it (quoting the zeros adds a little), else none.
  begin
    v_payload := p_raw_body::jsonb;
  exception when others then
    v_payload := case
      when p_payload is not null and octet_length(p_payload::text) <= 2 * octet_length(p_raw_body) + 1024
      then p_payload end;
  end;
  -- The four look-up fields come from that copy when it has them, else from the route
  -- (it reads them from a body that isn't JSON at all).
  v_obj := coalesce(jsonb_typeof(v_payload) = 'object', false);

  insert into creditfair_webhook_events (
    env, body_sha256, raw_body, payload, signature,
    application_no, type, status, unique_id_number
  ) values (
    p_env, v_hash, p_raw_body, v_payload, left(p_signature, 1000),
    left(nullif(btrim(coalesce(case when v_obj then v_payload ->> 'applicationNo' end, p_application_no)), ''), 64),
    left(nullif(btrim(coalesce(case when v_obj then v_payload ->> 'type' end, p_type)), ''), 64),
    left(nullif(btrim(coalesce(case when v_obj then v_payload ->> 'status' end, p_status)), ''), 64),
    left(nullif(btrim(coalesce(case when v_obj then v_payload ->> 'uniqueIdNumber' end, p_unique_id_number)), ''), 64)
  )
  -- The same body again: Credit Fair's retry, or the same state a second time. Counted,
  -- so a state that comes back is applied again (see the table's comment).
  on conflict (env, body_sha256) do update
    set last_received_at = now(),
        times_received   = creditfair_webhook_events.times_received + 1
  returning id, times_received into v_id, v_times;

  return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', v_times > 1);
end $$;

-- Called by the webhook route with the anon key (Cloud Run has no service key).
revoke all on function public.creditfair_save_webhook(text, text, text, jsonb, text, text, text, text, text) from public;
grant execute on function public.creditfair_save_webhook(text, text, text, jsonb, text, text, text, text, text) to anon, authenticated;

-- ── C. Stage 1 tables (nothing writes them yet) ─────────────────────────────────────
-- A loan's Credit Fair application, one row per loan and env. The team's rows follow the
-- loans the team can see (demo loans stay hidden, 0081). A deleted loan leaves its row
-- (application_id null): Credit Fair's applicationNo, cif and coif are never lost, and its
-- later events can still be matched by applicationNo.
create table if not exists public.creditfair_applications (
  id                 bigint generated always as identity primary key,
  application_id     uuid references public.epc_applications(id) on delete set null,
  env                text not null check (env in ('uat', 'live')),
  application_no     text,                   -- Credit Fair's applicationNo
  cif                bigint,                 -- the applicant's Customer Information File
  coif               bigint,                 -- the co-applicant's (0 = none)
  offer_id           text,                   -- the approved / chosen offer (Table of Offers sends "1_a")
  unique_customer_id text,
  last_type          text,                   -- the latest webhook's type / status
  last_status        text,
  last_status_at     timestamptz,
  approved_amount    numeric(14,2),
  disbursed_amount   numeric(14,2),
  create_lock_at     timestamptz,            -- a Create Application call in flight (no double send)
  created_by         uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint creditfair_applications_loan_env_key unique (application_id, env),
  constraint creditfair_applications_env_app_no_key unique (env, application_no)
);

drop trigger if exists trg_creditfair_applications_updated on public.creditfair_applications;
create trigger trg_creditfair_applications_updated
  before update on public.creditfair_applications
  for each row execute function public.set_updated_at();

alter table public.creditfair_applications enable row level security;
revoke all on public.creditfair_applications from anon;
revoke delete, truncate on public.creditfair_applications from authenticated;
-- Read and changed: a row of a loan the team can see, or one whose loan was deleted.
-- Added: only for a loan the team can see.
drop policy if exists creditfair_applications_admin_read on public.creditfair_applications;
create policy creditfair_applications_admin_read on public.creditfair_applications
  for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and (creditfair_applications.application_id is null
              or exists (select 1 from public.epc_applications a where a.id = creditfair_applications.application_id)));
drop policy if exists creditfair_applications_admin_add on public.creditfair_applications;
create policy creditfair_applications_admin_add on public.creditfair_applications
  for insert to authenticated
  with check ((auth.jwt() ->> 'business_type') = 'admin'
              and exists (select 1 from public.epc_applications a where a.id = creditfair_applications.application_id));
drop policy if exists creditfair_applications_admin_change on public.creditfair_applications;
create policy creditfair_applications_admin_change on public.creditfair_applications
  for update to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and (creditfair_applications.application_id is null
              or exists (select 1 from public.epc_applications a where a.id = creditfair_applications.application_id)))
  with check ((auth.jwt() ->> 'business_type') = 'admin'
              and (creditfair_applications.application_id is null
                   or exists (select 1 from public.epc_applications a where a.id = creditfair_applications.application_id)));
comment on table public.creditfair_applications is
  'A loan''s Credit Fair application, one row per loan and env (uat / live); kept with application_id null when the loan is deleted. The Capital Craft team only.';

-- Every call to or from a lender's API: what was called and how it went. Never a request
-- or response body, a token or personal data. Append-only.
create table if not exists public.lender_api_calls (
  id             bigint generated always as identity primary key,
  at             timestamptz not null default now(),
  env            text check (env in ('uat', 'live')),
  lender_key     text not null default 'creditfair',
  application_id uuid references public.epc_applications(id) on delete set null,
  direction      text check (direction in ('out', 'in')),
  action         text not null,
  http_status    integer,
  return_code    text,
  return_text    text,
  request_id     text,
  ok             boolean not null default false,
  duration_ms    integer,
  actor_id       uuid,
  error          text
);
create index if not exists lender_api_calls_app_idx on public.lender_api_calls (application_id, at desc);
create index if not exists lender_api_calls_at_idx  on public.lender_api_calls (at desc);

alter table public.lender_api_calls enable row level security;
revoke all on public.lender_api_calls from anon;
revoke update, delete, truncate on public.lender_api_calls from authenticated;
drop policy if exists lender_api_calls_admin_read on public.lender_api_calls;
create policy lender_api_calls_admin_read on public.lender_api_calls
  for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and (lender_api_calls.application_id is null
              or exists (select 1 from public.epc_applications a where a.id = lender_api_calls.application_id)));
drop policy if exists lender_api_calls_admin_add on public.lender_api_calls;
create policy lender_api_calls_admin_add on public.lender_api_calls
  for insert to authenticated
  with check ((auth.jwt() ->> 'business_type') = 'admin'
              and (lender_api_calls.application_id is null
                   or exists (select 1 from public.epc_applications a where a.id = lender_api_calls.application_id)));
comment on table public.lender_api_calls is
  'Append-only log of lender API calls (no bodies, tokens or personal data). The Capital Craft team only.';
