-- 0167 · Credit Fair: send steps, events linked to loans, safe facts applied (Stages 3-5,
-- 24/12/2026; build contract D:/capital craft/creditfair-api/stage3-5-spec.md section 5).
-- Additive and safe to re-run: every column and table is "if not exists", every named
-- constraint and policy is dropped first, every function is "create or replace".
--
--   A. creditfair_applications: the send steps of each loan (steps: one record per call,
--      so a Send carries on from the first step not done) and the safe facts Credit Fair
--      tells us (links, UTR, ready-for-disbursement time, NACH / VKYC / agreement status,
--      merchant comment, documents verified, last Refresh).
--   B. creditfair_webhook_events: the Credit Fair row each event belongs to (cf_app_id,
--      by applicationNo, else uniqueIdNumber = our uniqueCustomerId) and what applying it
--      did (apply_note).
--   C. creditfair_settings: automatic applying per env, OFF by default (auto_apply false,
--      require_signature true). Changed only in the SQL editor (deploy step 2).
--   D. Helpers: the status / NACH / VKYC ranks (a status never goes backwards), the link
--      cleaner, the Credit-Fair-Signature check (a STUB that answers "not checked" until
--      Credit Fair says how the header is made), the row an event is about, the My Day tick.
--      Copies in admin/src/lib/creditfair-events.ts; creditfair-0167.test.ts keeps them equal.
--   E. Applying one event (safe facts only) and the team's step functions. The webhook
--      function of 0165 is replaced with the same 9 parameters (the deployed route is
--      unchanged): it stores the event as before, then links it and, when switched on,
--      applies it. An error there never loses the event.
--   F. A guard on creditfair_applications: the team's login changes it only through the
--      step functions of E, so a direct write (PostgREST) can't undo a once-only step
--      (Create, DA) or Credit Fair's number. The webhook's functions are unaffected.
--
-- An event belongs to a row by Credit Fair's applicationNo, or by our uniqueCustomerId only
-- when it names no other application than the row's (a row still without a number takes
-- one only while its own Create is in flight or got no clear answer). A step claimed
-- ('sending') is taken back after 7 minutes, longer than the longest single call
-- (lib/creditfair CF_LONGEST_CALL_MS); the same 7 minutes in lib/creditfair-steps.
--
-- Nothing here changes a loan's status, its decision or any Pendings (maker-checker) column:
-- no statement updates epc_applications or loan_application_lenders. Credit Fair's decisions
-- (approved, cf approved, rejected, aborted, disbursed, waiting for documents, NTC, DA, table
-- of offers, add co-applicant) change only the status shown on creditfair_applications, are
-- noted 'decision', and the team confirms them on the loan profile through the existing forms.
-- rfd_at here is Credit Fair's "ready for disbursement" time, on creditfair_applications only
-- (never our status 'rfd'). Applying also ticks the My Day reminders (loan_doc_by_hand: NACH,
-- VKYC, loan agreement), adds Credit Fair's merchant comment as a loan comment and one activity
-- line per new event; a repeat adds none of them again.
--
-- DEPLOY ORDER:
--   1) 0165, 0166 (if not yet), then this, on TEST; then PROD, before the app (the profile
--      reads these columns when the Credit Fair box opens).
--   2) TEST only, when the user wants UAT events applied before Credit Fair says how the
--      signature is made:
--        update creditfair_settings set auto_apply = true, require_signature = false where env = 'uat';
--      (the URL token is then the only key). Live stays off until the signature check below
--      is filled in.
--   3) the app.
--
-- rollback (the app first):
--   drop trigger if exists trg_creditfair_applications_guard on public.creditfair_applications;
--   drop function if exists public.creditfair_applications_guard();
--   drop function if exists public.creditfair_open(uuid, text, text), public.creditfair_claim_step(bigint, text, boolean, boolean),
--     public.creditfair_save_step(bigint, text, jsonb, jsonb), public.creditfair_clear_step(bigint, text),
--     public.creditfair_save_refresh(bigint, text, jsonb), public.creditfair_apply_pending(bigint),
--     public.creditfair_apply_event(bigint), public.creditfair_tick(uuid, text), public.creditfair_find_app(text, text, text),
--     public.creditfair_auto_apply_on(text, text, text), public.creditfair_signature_ok(text, text, text),
--     public.creditfair_clean_links(jsonb), public.creditfair_vkyc_rank(text), public.creditfair_nach_rank(text),
--     public.creditfair_status_rank(text);
--   then re-run 0165's creditfair_save_webhook block (puts back the store-only version; drop the
--   new one first, the helpers it calls are gone);
--   drop table if exists public.creditfair_settings;
--   alter table public.creditfair_webhook_events drop column if exists cf_app_id, drop column if exists apply_note;
--   alter table public.creditfair_applications drop column if exists steps, drop column if exists links,
--     drop column if exists utr, drop column if exists rfd_at, drop column if exists nach_status,
--     drop column if exists vkyc_status, drop column if exists agreement_status, drop column if exists merchant_comment,
--     drop column if exists merchant_comment_at, drop column if exists docs_verified, drop column if exists last_refreshed_at;
--   (the constraints in A and the indexes in B go with their columns.)

-- ── A. creditfair_applications: the send steps and the safe facts Credit Fair tells us ──
alter table public.creditfair_applications
  add column if not exists steps               jsonb not null default '{}'::jsonb,
  add column if not exists links               jsonb not null default '{}'::jsonb,
  add column if not exists utr                 text,
  add column if not exists rfd_at              timestamptz,
  add column if not exists nach_status         text,
  add column if not exists vkyc_status         text,
  add column if not exists agreement_status    text,
  add column if not exists merchant_comment    text,
  add column if not exists merchant_comment_at timestamptz,
  add column if not exists docs_verified       jsonb not null default '{}'::jsonb,
  add column if not exists last_refreshed_at   timestamptz;
alter table public.creditfair_applications
  drop constraint if exists creditfair_applications_steps_obj_chk,
  drop constraint if exists creditfair_applications_links_obj_chk,
  drop constraint if exists creditfair_applications_docs_verified_obj_chk;
alter table public.creditfair_applications
  add constraint creditfair_applications_steps_obj_chk check (jsonb_typeof(steps) = 'object'),
  add constraint creditfair_applications_links_obj_chk check (jsonb_typeof(links) = 'object'),
  add constraint creditfair_applications_docs_verified_obj_chk check (jsonb_typeof(docs_verified) = 'object');
-- comments: steps = {"create": {"state": "done", "at": ..., "code": ..., "text": ..., "http": ..., "by": ...}, "doc:<ref>": ...}
--   states sending | done | failed | unknown | skipped; rfd_at = Credit Fair's "ready for disbursement" time
--   (never our status 'rfd'); approved_amount / disbursed_amount (0165) are not written by events (shown from
--   the events; decisions stay with the team); create_lock_at (0165) is superseded by steps.create 'sending'.

-- ── B. Events: the Credit Fair row each belongs to, and what applying it did ──
alter table public.creditfair_webhook_events
  add column if not exists cf_app_id  bigint references public.creditfair_applications(id) on delete set null,
  add column if not exists apply_note text;   -- applied | decision | older | unreadable | no_application | error: ...
create index if not exists creditfair_webhook_events_cf_app_idx  on public.creditfair_webhook_events (cf_app_id, id);
create index if not exists creditfair_webhook_events_env_uid_idx on public.creditfair_webhook_events (env, unique_id_number);
create index if not exists creditfair_webhook_events_env_app_idx on public.creditfair_webhook_events (env, application_no);

-- ── C. Settings: automatic applying is OFF until the user turns it on ──
create table if not exists public.creditfair_settings (
  env               text primary key check (env in ('uat', 'live')),
  auto_apply        boolean not null default false,
  require_signature boolean not null default true,
  updated_at        timestamptz not null default now()
);
insert into public.creditfair_settings (env) values ('uat'), ('live') on conflict (env) do nothing;
alter table public.creditfair_settings enable row level security;
revoke all on public.creditfair_settings from anon;
revoke insert, update, delete, truncate on public.creditfair_settings from authenticated;
drop policy if exists creditfair_settings_admin_read on public.creditfair_settings;
create policy creditfair_settings_admin_read on public.creditfair_settings for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin');
-- Changed only in the SQL editor (deploy step 2).

-- ── D. Helpers (TS copies in lib/creditfair-events.ts; creditfair-0167.test.ts keeps them equal) ──
create or replace function public.creditfair_status_rank(p_status text)
returns smallint language sql immutable set search_path = public as $$
  select (case lower(btrim(coalesce(p_status, '')))
    when 'form completed' then 10
    when 'in-process' then 20
    when 'in process' then 20
    when 'waiting for documents' then 30
    when 'waiting for decision' then 40
    when 'pre approved' then 50
    when 'cf approved' then 60
    when 'approved' then 70
    when 'nach registered' then 75
    when 'ready for disbursement' then 80
    when 'disbursed' then 90
    when 'rejected' then 100
    when 'aborted' then 100
  end)::smallint
$$;
create or replace function public.creditfair_nach_rank(p_status text)
returns smallint language sql immutable set search_path = public as $$
  select (case lower(btrim(coalesce(p_status, '')))
    when 'pending' then 1
    when 'submitted' then 1
    when 'acknowledged' then 2
    when 'accepted' then 3
    when 'active' then 4
    when 'inactive' then 5
    when 'rejected' then 5
    when 'failed' then 5
    when 'expired' then 5
  end)::smallint
$$;
create or replace function public.creditfair_vkyc_rank(p_status text)
returns smallint language sql immutable set search_path = public as $$
  select (case lower(btrim(coalesce(p_status, '')))
    when 'completed' then 1
    when 'approved' then 2
    when 'rejected' then 2
  end)::smallint
$$;
-- Links kept: http(s) only, the five known keys.
create or replace function public.creditfair_clean_links(p jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(t.k, btrim(t.v)), '{}'::jsonb)
    from jsonb_each_text(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) as t(k, v)
   where t.k in ('esign', 'enach', 'vkyc', 'bank_statement', 'account_aggregator')
     and btrim(t.v) ~* '^https?://\S+$' and length(btrim(t.v)) <= 2000
$$;

-- ╔═ STUB, to fill once Credit Fair says how Credit-Fair-Signature is made (message of 24/12/2026, q. 6).
-- ║ Answers null ("not checked") today, so with require_signature = true nothing is applied automatically.
-- ║ Likely shape: HMAC-SHA256 of the raw body with a shared secret kept as a hash-free secret column in a
-- ║ key-only table (like creditfair_webhook_keys), compared case-insensitively:
-- ║   lower(p_signature) = encode(extensions.hmac(convert_to(p_raw_body, 'UTF8'), convert_to(<secret>, 'UTF8'), 'sha256'), 'hex')
-- ╚═
create or replace function public.creditfair_signature_ok(p_env text, p_raw_body text, p_signature text)
returns boolean language sql immutable set search_path = public as $$ select null::boolean $$;

create or replace function public.creditfair_auto_apply_on(p_env text, p_raw_body text, p_signature text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare s public.creditfair_settings%rowtype;
begin
  select * into s from creditfair_settings where env = p_env;
  if not found or not s.auto_apply then return false; end if;
  if not s.require_signature then return true; end if;
  return coalesce(creditfair_signature_ok(p_env, p_raw_body, p_signature), false);
end $$;

-- The Credit Fair row an event is about: env + applicationNo, else env + uniqueIdNumber (our
-- uniqueCustomerId) when the event names no application, or the row has no number yet and its
-- Create is in flight or got no clear answer. An event naming another application than the
-- row's is never the row's (an earlier application of the same customer, or a UAT id used again).
create or replace function public.creditfair_find_app(p_env text, p_application_no text, p_unique_id text)
returns bigint language sql stable security definer set search_path = public as $$
  select c.id from creditfair_applications c
   where c.env = p_env
     and (   (nullif(btrim(p_application_no), '') is not null and upper(btrim(c.application_no)) = upper(btrim(p_application_no)))
          or (nullif(btrim(p_unique_id), '') is not null and upper(btrim(c.unique_customer_id)) = upper(btrim(p_unique_id))
              and (nullif(btrim(p_application_no), '') is null
                   or (c.application_no is null and coalesce(c.steps -> 'create' ->> 'state', '') in ('sending', 'unknown')))))
   order by (upper(btrim(coalesce(c.application_no, ''))) = upper(btrim(coalesce(p_application_no, '')))) desc, c.id desc
   limit 1
$$;

-- A My Day reminder done by Credit Fair (0156 loan_doc_by_hand; marked_by = the fixed "Credit Fair" id,
-- read by nobody as a person). Never removes a tick.
create or replace function public.creditfair_tick(p_application_id uuid, p_key text)
returns void language sql security definer set search_path = public as $$
  insert into loan_doc_by_hand (application_id, doc_key, marked_by)
  values (p_application_id, p_key, '00000000-0000-0000-0000-0000000000cf'::uuid)
  on conflict (application_id, doc_key) do nothing
$$;

-- ── E. Applying one event: safe facts only ──
-- Writes creditfair_applications (status, never backwards; links; UTR; ready-for-disbursement time; NACH /
-- VKYC / agreement status; merchant comment; documents verified), ticks the My Day reminders, adds the
-- merchant comment as a loan comment and one activity line per new event. Never touches epc_applications or
-- loan_application_lenders. Decision events (approved, cf approved, rejected, aborted, disbursed, waiting for
-- documents, ntc, DA, table of offers, add co-applicant) change only the status shown, and are noted
-- 'decision': the team confirms them on the profile. Idempotent: a repeat re-asserts the same facts and adds
-- no comment, tick or line again.
create or replace function public.creditfair_apply_event(p_event_id bigint)
returns text language plpgsql security definer set search_path = public as $$
declare
  e        public.creditfair_webhook_events%rowtype;
  c        public.creditfair_applications%rowtype;
  v_app    bigint;
  d        jsonb;
  v_type   text;
  v_status text;
  v_first  boolean;
  v_rank   smallint;
  v_moves  boolean;
  v_note   text := 'applied';
  v_cmt    text;
  v_eno    text;
begin
  select * into e from creditfair_webhook_events where id = p_event_id for update;
  if not found then return 'not_found'; end if;
  v_eno := upper(nullif(btrim(e.application_no), ''));
  if e.cf_app_id is not null then
    select * into c from creditfair_applications where id = e.cf_app_id for update;
    -- Linked by our uniqueCustomerId, but it names another application than the row's.
    if c.id is not null and v_eno is not null and c.application_no is not null and upper(btrim(c.application_no)) <> v_eno then
      c := null;
    end if;
  end if;
  if c.id is null then
    v_app := creditfair_find_app(e.env, e.application_no, e.unique_id_number);
    if v_app is not null then select * into c from creditfair_applications where id = v_app for update; end if;
  end if;
  -- Found by our uniqueCustomerId while the Create reply was lost: Credit Fair's number, taken only
  -- while the row's Create is in flight or got no clear answer, and only when no update with our id
  -- names another application. Otherwise the event isn't this row's.
  if c.id is not null and v_eno is not null and c.application_no is null then
    if coalesce(c.steps -> 'create' ->> 'state', '') in ('sending', 'unknown') and not exists (
         select 1 from creditfair_webhook_events o
          where o.env = e.env and upper(btrim(o.unique_id_number)) = upper(btrim(e.unique_id_number))
            and nullif(btrim(o.application_no), '') is not null and upper(btrim(o.application_no)) <> v_eno) then
      update creditfair_applications
         set application_no = left(btrim(e.application_no), 64),
             steps = steps || jsonb_build_object('create', jsonb_build_object('state', 'done', 'at', now(), 'text', 'From a Credit Fair update'))
       where id = c.id
      returning * into c;
    else
      c := null;
    end if;
  end if;
  if c.id is null then
    update creditfair_webhook_events set cf_app_id = null, apply_note = 'no_application' where id = e.id;   -- stays unprocessed
    return 'no_application';
  end if;
  if e.payload is null or jsonb_typeof(e.payload) <> 'object' then
    update creditfair_webhook_events set cf_app_id = c.id, processed_at = now(), apply_note = 'unreadable' where id = e.id;
    return 'unreadable';
  end if;

  v_first  := e.processed_at is null;
  d        := case when jsonb_typeof(e.payload -> 'data') = 'object' then e.payload -> 'data' else '{}'::jsonb end;
  v_type   := lower(btrim(coalesce(e.type, '')));
  v_status := lower(btrim(coalesce(e.status, '')));
  v_rank   := case when v_type in ('application-webhook', '') then creditfair_status_rank(v_status) end;
  v_moves  := v_rank is not null and v_rank >= coalesce(creditfair_status_rank(c.last_status), 0);
  if v_rank is not null and not v_moves then v_note := 'older'; end if;
  v_cmt    := case when v_status = 'merchant-comment' then left(nullif(btrim(d ->> 'merchant_comment'), ''), 1000) end;

  update creditfair_applications set
    last_status      = case when v_moves then left(v_status, 64) else last_status end,
    last_type        = case when v_moves then left(e.type, 64) else last_type end,
    last_status_at   = case when v_moves then e.last_received_at else last_status_at end,
    links            = links || creditfair_clean_links(jsonb_build_object(
                         'esign', d ->> 'esign', 'enach', d ->> 'enach',
                         'vkyc', coalesce(d ->> 'vkyc', d ->> 'vkyc_link', d ->> 'vkycLink'),
                         'bank_statement', d ->> 'bank_statement_link',
                         'account_aggregator', d ->> 'account_aggregator_link')),
    rfd_at           = case when v_status = 'ready for disbursement' then coalesce(rfd_at, e.received_at) else rfd_at end,
    utr              = case when v_status = 'utr' and nullif(btrim(d ->> 'utr'), '') is not null then left(btrim(d ->> 'utr'), 64) else utr end,
    merchant_comment    = coalesce(v_cmt, merchant_comment),
    merchant_comment_at = case when v_cmt is not null then e.last_received_at else merchant_comment_at end,
    docs_verified    = case when v_status = 'document-verified' and nullif(btrim(d ->> 'doc_type'), '') is not null
                         then docs_verified || jsonb_build_object(left(btrim(d ->> 'doc_type'), 64), jsonb_build_object(
                                'status', left(d ->> 'doc_status', 40), 'reason', left(nullif(d ->> 'reason', ''), 300), 'at', e.last_received_at))
                         else docs_verified end,
    nach_status      = case when v_type = 'nach-webhook' and v_status <> ''
                             and coalesce(creditfair_nach_rank(v_status), 0) >= coalesce(creditfair_nach_rank(nach_status), 0)
                           then left(v_status, 40) else nach_status end,
    vkyc_status      = case when v_type = 'vkyc-webhook' and v_status <> ''
                             and coalesce(creditfair_vkyc_rank(v_status), 0) >= coalesce(creditfair_vkyc_rank(vkyc_status), 0)
                           then left(v_status, 40) else vkyc_status end,
    agreement_status = case when v_type = 'loan-agreement-signing-webhook' and v_status <> '' then left(v_status, 40) else agreement_status end
  where id = c.id;

  if v_first and c.application_id is not null then
    if (v_type = 'nach-webhook' and v_status in ('active', 'accepted')) or (v_rank is not null and v_status = 'nach registered') then
      perform creditfair_tick(c.application_id, 'nach');
    end if;
    if v_type = 'vkyc-webhook' and v_status in ('completed', 'approved') and coalesce(nullif(d ->> 'applicantType', ''), '1') = '1' then
      perform creditfair_tick(c.application_id, 'vkyc');
    end if;
    if v_type = 'loan-agreement-signing-webhook' and v_status = 'completed' then
      perform creditfair_tick(c.application_id, 'loan_agreement');
    end if;
    if v_cmt is not null then
      insert into loan_comments (application_id, author_id, author_name, comment_text)
      values (c.application_id, null, 'Credit Fair', v_cmt);
    end if;
    insert into loan_activity_log (application_id, actor, actor_id, actor_name, action, detail)
    values (c.application_id, 'lender', null, 'Credit Fair', 'status_change',
            left('Credit Fair: ' || coalesce(nullif(btrim(e.status), ''), nullif(btrim(e.type), ''), 'update'), 120));
  end if;

  if v_note <> 'older' and (v_status in ('approved', 'cf approved', 'rejected', 'aborted', 'disbursed', 'waiting for documents',
                                         'add-co-applicant', 'table-of-offers-webhook', 'ntc')
                            or v_type in ('da-confirmation-webhook', 'decision-webhook')) then
    v_note := 'decision';
  end if;
  update creditfair_webhook_events set cf_app_id = c.id, processed_at = now(), apply_note = v_note where id = e.id;
  return v_note;
end $$;

-- The team: link this row's events (those that came before its number was known) and apply what is still
-- to apply, under the same switch as the webhook. Called by the create and refresh routes.
create or replace function public.creditfair_apply_pending(p_cf_app_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c         public.creditfair_applications%rowtype;
  r         record;
  v_linked  integer := 0;
  v_applied integer := 0;
begin
  if (auth.jwt() ->> 'business_type') is distinct from 'admin' then
    return jsonb_build_object('ok', false, 'error', 'admin_only');
  end if;
  select * into c from creditfair_applications where id = p_cf_app_id;
  if not found or (c.application_id is not null and not exists (
       select 1 from epc_applications a where a.id = c.application_id and not coalesce(a.is_demo, false))) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  -- The same rule as creditfair_find_app: by our uniqueCustomerId only when the event names no
  -- application, or the row has no number yet and its Create is in flight or got no clear answer.
  update creditfair_webhook_events e set cf_app_id = c.id
   where e.cf_app_id is null and e.env = c.env
     and (   (c.application_no is not null and upper(btrim(e.application_no)) = upper(btrim(c.application_no)))
          or (c.unique_customer_id is not null and upper(btrim(e.unique_id_number)) = upper(btrim(c.unique_customer_id))
              and (nullif(btrim(e.application_no), '') is null
                   or (c.application_no is null and coalesce(c.steps -> 'create' ->> 'state', '') in ('sending', 'unknown')))));
  get diagnostics v_linked = row_count;
  for r in select id, env, raw_body, signature from creditfair_webhook_events
            where cf_app_id = c.id and (processed_at is null or last_received_at > processed_at) order by id loop
    if creditfair_auto_apply_on(r.env, r.raw_body, r.signature) then
      begin
        perform creditfair_apply_event(r.id);
        v_applied := v_applied + 1;
      exception when others then
        update creditfair_webhook_events set apply_note = left('error: ' || sqlerrm, 200) where id = r.id;
      end;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'linked', v_linked, 'applied', v_applied);
end $$;

-- Store one event (0165, word for word), then link it to its Credit Fair row and apply it when switched on.
-- Answers {ok, id, duplicate} or {ok:false, error: invalid_key | too_large}. Same 9 parameters: the deployed
-- route is unchanged. `create or replace`, so its grants stay (re-stated below anyway).
create or replace function public.creditfair_save_webhook(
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
  v_app_no  text;
  v_uid     text;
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
  returning id, times_received, application_no, unique_id_number into v_id, v_times, v_app_no, v_uid;

  -- Link the event to its Credit Fair row, and apply it when switched on. Never loses the event: an
  -- error here undoes only this block and is noted on the row.
  begin
    update creditfair_webhook_events set cf_app_id = creditfair_find_app(p_env, v_app_no, v_uid)
     where id = v_id and cf_app_id is null;
    if creditfair_auto_apply_on(p_env, p_raw_body, p_signature) then
      perform creditfair_apply_event(v_id);
    end if;
  exception when others then
    update creditfair_webhook_events set apply_note = left('error: ' || sqlerrm, 200) where id = v_id;
  end;

  return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', v_times > 1);
end $$;

-- ── The team's step functions (SECURITY INVOKER: RLS of 0165 decides; no service key) ──
-- Each says so first (creditfair.team_fn, for this transaction only), so the guard in F lets
-- its write through; a client can't set it in a direct PostgREST write.

-- The loan's row for this env, made when missing. Answers {ok, row}.
create or replace function public.creditfair_open(p_application_id uuid, p_env text, p_unique_customer_id text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare c public.creditfair_applications%rowtype;
begin
  perform set_config('creditfair.team_fn', 'on', true);
  if p_env not in ('uat', 'live') then return jsonb_build_object('ok', false, 'error', 'bad_env'); end if;
  insert into creditfair_applications (application_id, env, unique_customer_id, created_by)
  values (p_application_id, p_env, nullif(left(btrim(p_unique_customer_id), 64), ''), nullif(auth.jwt() ->> 'business_id', '')::uuid)
  on conflict (application_id, env) do nothing;
  select * into c from creditfair_applications where application_id = p_application_id and env = p_env;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'row', to_jsonb(c));
end $$;

-- Take a step before its call (no double send). Answers {ok, row} or {ok:false, error: busy | done | unknown |
-- bad_step | not_found}. A step already done is never sent again (a Send window opened before another
-- finished), unless p_again: the after-approval actions sent as often as asked (co-applicant again, change
-- offer, references). p_once (create, da): a step still 'sending' after 7 minutes may have gone through,
-- so it becomes 'unknown' and is never sent again on its own.
create or replace function public.creditfair_claim_step(p_id bigint, p_step text, p_once boolean default false, p_again boolean default false)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c   public.creditfair_applications%rowtype;
  cur jsonb;
  st  text;
begin
  perform set_config('creditfair.team_fn', 'on', true);
  if coalesce(p_step, '') !~ '^(create|coapp|bank|ebill|consent|refs|da|offer|doc:[A-Za-z0-9_.:-]{1,120})$' then
    return jsonb_build_object('ok', false, 'error', 'bad_step');
  end if;
  select * into c from creditfair_applications where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_step = 'create' and c.application_no is not null then
    return jsonb_build_object('ok', false, 'error', 'done', 'row', to_jsonb(c));
  end if;
  cur := c.steps -> p_step;
  st  := coalesce(cur ->> 'state', '');
  if st = 'sending' and coalesce((cur ->> 'at')::timestamptz, 'epoch'::timestamptz) > now() - interval '7 minutes' then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  if st = 'sending' and p_once then
    update creditfair_applications set steps = steps || jsonb_build_object(p_step, cur || jsonb_build_object('state', 'unknown'))
     where id = p_id;
    return jsonb_build_object('ok', false, 'error', 'unknown');
  end if;
  if st = 'unknown' then return jsonb_build_object('ok', false, 'error', 'unknown'); end if;
  if st = 'done' and (p_once or not coalesce(p_again, false)) then
    return jsonb_build_object('ok', false, 'error', 'done', 'row', to_jsonb(c));
  end if;
  update creditfair_applications
     set steps = steps || jsonb_build_object(p_step, jsonb_build_object('state', 'sending', 'at', now(), 'by', auth.jwt() ->> 'business_id'))
   where id = p_id returning * into c;
  return jsonb_build_object('ok', true, 'row', to_jsonb(c));
end $$;

-- A step's result, and what Credit Fair gave back (number, CIF, co-applicant file, offer): Credit Fair's
-- number, CIF and our unique id are never overwritten once set. A once-only step (create, da) takes a
-- result only from its own call (claimed: 'sending', or 'unknown' when a late claim took it back); and
-- Create 'done' also once Credit Fair's number is on the row (a Credit Fair update named it). So a done
-- one is never put back, and neither is marked done without a call. Answers {ok, row}.
create or replace function public.creditfair_save_step(p_id bigint, p_step text, p_result jsonb, p_fields jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c   public.creditfair_applications%rowtype;
  f   jsonb := coalesce(p_fields, '{}'::jsonb);
  st  text  := p_result ->> 'state';
begin
  perform set_config('creditfair.team_fn', 'on', true);
  if coalesce(p_step, '') !~ '^(create|coapp|bank|ebill|consent|refs|da|offer|doc:[A-Za-z0-9_.:-]{1,120})$' then
    return jsonb_build_object('ok', false, 'error', 'bad_step');
  end if;
  if coalesce(st, '') not in ('done', 'failed', 'unknown', 'skipped') then
    return jsonb_build_object('ok', false, 'error', 'bad_state');
  end if;
  select * into c from creditfair_applications where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_step in ('create', 'da')
     and coalesce(c.steps -> p_step ->> 'state', '') not in ('sending', 'unknown')
     and not (p_step = 'create' and st = 'done' and c.application_no is not null) then
    return jsonb_build_object('ok', false, 'error', 'not_claimed');
  end if;
  update creditfair_applications set
    steps = steps || jsonb_build_object(p_step, jsonb_strip_nulls(jsonb_build_object(
      'state', st, 'at', now(),
      'code', left(p_result ->> 'code', 20),
      'text', left(p_result ->> 'text', 300),
      'http', case when (p_result ->> 'http') ~ '^\d{3}$' then (p_result ->> 'http')::int end,
      'n',    case when (p_result ->> 'n') ~ '^\d{1,3}$' then (p_result ->> 'n')::int end,
      'by',   auth.jwt() ->> 'business_id'))),
    application_no     = coalesce(application_no, nullif(left(btrim(f ->> 'application_no'), 64), '')),
    cif                = coalesce(cif, case when (f ->> 'cif') ~ '^\d{1,18}$' then (f ->> 'cif')::bigint end),
    coif               = case when (f ->> 'coif') ~ '^\d{1,18}$' and (f ->> 'coif')::bigint > 0 then (f ->> 'coif')::bigint else coif end,
    offer_id           = coalesce(nullif(left(btrim(f ->> 'offer_id'), 64), ''), offer_id),
    unique_customer_id = coalesce(unique_customer_id, nullif(left(btrim(f ->> 'unique_customer_id'), 64), ''))
  where id = p_id returning * into c;
  return jsonb_build_object('ok', true, 'row', to_jsonb(c));
end $$;

-- The main admin clears a Create / DA that got no clear answer, after checking with Credit Fair. One
-- still 'sending' only once its claim is older than 7 minutes (as claim takes it back): a call still
-- running is never cleared, so it can't be sent a second time.
create or replace function public.creditfair_clear_step(p_id bigint, p_step text)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c   public.creditfair_applications%rowtype;
  cur jsonb;
  st  text;
begin
  perform set_config('creditfair.team_fn', 'on', true);
  if (auth.jwt() ->> 'business_type') is distinct from 'admin'
     or coalesce(auth.jwt() ->> 'hierarchy_role', '') not in ('MAIN_ADMIN', '') then
    return jsonb_build_object('ok', false, 'error', 'main_admin_only');
  end if;
  if coalesce(p_step, '') not in ('create', 'da') then return jsonb_build_object('ok', false, 'error', 'bad_step'); end if;
  select * into c from creditfair_applications where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  cur := c.steps -> p_step;
  st  := coalesce(cur ->> 'state', '');
  if st not in ('unknown', 'failed', 'sending')
     or (st = 'sending' and coalesce((cur ->> 'at')::timestamptz, now()) > now() - interval '7 minutes')
     or (p_step = 'create' and c.application_no is not null) then
    return jsonb_build_object('ok', false, 'error', 'not_clearable');
  end if;
  update creditfair_applications set steps = steps - p_step where id = p_id returning * into c;
  return jsonb_build_object('ok', true, 'row', to_jsonb(c));
end $$;

-- A Refresh (fetch-loan-status, on a click): the status (never backwards) and the links.
create or replace function public.creditfair_save_refresh(p_id bigint, p_status text, p_links jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c       public.creditfair_applications%rowtype;
  v_rank  smallint := creditfair_status_rank(p_status);
  v_moves boolean;
begin
  perform set_config('creditfair.team_fn', 'on', true);
  select * into c from creditfair_applications where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_moves := v_rank is not null and v_rank >= coalesce(creditfair_status_rank(c.last_status), 0);
  update creditfair_applications set
    last_status       = case when v_moves then lower(btrim(p_status)) else last_status end,
    last_status_at    = case when v_moves and lower(btrim(p_status)) is distinct from c.last_status then now() else last_status_at end,
    links             = links || creditfair_clean_links(p_links),
    last_refreshed_at = now()
  where id = p_id returning * into c;
  return jsonb_build_object('ok', true, 'row', to_jsonb(c));
end $$;

-- ── F. The guard: the team's login writes creditfair_applications only through the functions above ──
-- 0165's policies still decide which rows a team member may touch (RLS); this decides how. A direct
-- insert / update with the team's login (PostgREST) is refused, so steps (a done Create or DA),
-- Credit Fair's number, CIF and offer can't be changed around the once-only rules. The webhook's
-- functions run as their owner and pass.
create or replace function public.creditfair_applications_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and coalesce(current_setting('creditfair.team_fn', true), '') <> 'on' then
    raise exception 'creditfair_applications is changed only through its functions' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_creditfair_applications_guard on public.creditfair_applications;
create trigger trg_creditfair_applications_guard
  before insert or update on public.creditfair_applications
  for each row execute function public.creditfair_applications_guard();

-- ── Grants (Supabase gives new functions to anon / authenticated by default: say it every time) ──
revoke all on function public.creditfair_applications_guard()               from public, anon, authenticated;
revoke all on function public.creditfair_find_app(text, text, text)         from public, anon, authenticated;
revoke all on function public.creditfair_tick(uuid, text)                   from public, anon, authenticated;
revoke all on function public.creditfair_apply_event(bigint)                from public, anon, authenticated;
revoke all on function public.creditfair_auto_apply_on(text, text, text)    from public, anon, authenticated;
revoke all on function public.creditfair_signature_ok(text, text, text)     from public, anon, authenticated;
revoke all on function public.creditfair_status_rank(text)                  from public, anon;
revoke all on function public.creditfair_nach_rank(text)                    from public, anon;
revoke all on function public.creditfair_vkyc_rank(text)                    from public, anon;
revoke all on function public.creditfair_clean_links(jsonb)                 from public, anon;
grant execute on function public.creditfair_status_rank(text), public.creditfair_nach_rank(text),
  public.creditfair_vkyc_rank(text), public.creditfair_clean_links(jsonb) to authenticated;
revoke all on function public.creditfair_open(uuid, text, text)             from public, anon;
revoke all on function public.creditfair_claim_step(bigint, text, boolean, boolean) from public, anon;
revoke all on function public.creditfair_save_step(bigint, text, jsonb, jsonb) from public, anon;
revoke all on function public.creditfair_clear_step(bigint, text)           from public, anon;
revoke all on function public.creditfair_save_refresh(bigint, text, jsonb)  from public, anon;
revoke all on function public.creditfair_apply_pending(bigint)              from public, anon;
grant execute on function public.creditfair_open(uuid, text, text), public.creditfair_claim_step(bigint, text, boolean, boolean),
  public.creditfair_save_step(bigint, text, jsonb, jsonb), public.creditfair_clear_step(bigint, text),
  public.creditfair_save_refresh(bigint, text, jsonb), public.creditfair_apply_pending(bigint) to authenticated;
-- The webhook (0165's grants, re-stated): the route calls it with the anon key; the token is the key.
revoke all on function public.creditfair_save_webhook(text, text, text, jsonb, text, text, text, text, text) from public;
grant execute on function public.creditfair_save_webhook(text, text, text, jsonb, text, text, text, text, text) to anon, authenticated;
