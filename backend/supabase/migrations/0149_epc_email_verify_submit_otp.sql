-- EPC onboarding: verified email + one-time password on submit (the user, 04/12/2026).
--
-- 1. Step 1 verifies the contact email: the portal emails a 6-digit code, the EPC
--    types it, and the address is stored as verified.
--      epc_business.contact_email_verified   the address that passed (lower-case)
--      epc_email_codes                       one waiting code per EPC: its hash (an
--                                            HMAC the server makes with its secret),
--                                            10 minutes, 5 tries, 30 s between sends,
--                                            5 sends an hour. RLS on, NO policies —
--                                            only the two functions below touch it.
--      epc_email_code_start(email, hash)     the server, before it emails the code
--                                            → 'ok' | 'wait' | 'limit' | 'not_draft'
--      epc_email_code_check(email, hash)     → 'ok' (address saved as verified) |
--                                            'bad' | 'expired' | 'tries' | 'none'
--    Both run as the EPC owner's own login (a draft) and act only on its own row.
--
-- 2. Submit for verification (Review) goes through epc_submit_onboarding(password):
--    the server emails a one-time password to the verified address first, then
--    this saves it (must_change, so the first login asks for the EPC's own
--    password — 0103; a readable copy as 0142 keeps for every EPC login) and moves
--    the draft to under_review. The EPC then logs in again with its mobile + the
--    one-time password and sets its own (set_own_password keeps that copy too).
--
-- 3. The Bank step is back (old step 4) and Office is step 5 again. A draft that
--    finished the 4-step form (current_step 5 = Review) goes back to Bank (4).
--
-- rollback: drop function epc_submit_onboarding(text), epc_email_code_check(text, text),
--   epc_email_code_start(text, text); drop table epc_email_codes;
--   alter table epc_business drop column contact_email_verified;

alter table public.epc_business add column if not exists contact_email_verified text;

create table if not exists public.epc_email_codes (
  business_id  uuid primary key references public.epc_business(id) on delete cascade,
  email        text not null,
  code_hash    text not null,
  expires_at   timestamptz not null,
  attempts     int not null default 0,
  sent_at      timestamptz not null default now(),
  window_start timestamptz not null default now(),
  window_count int not null default 1
);
alter table public.epc_email_codes enable row level security;

-- The calling EPC owner (a draft's own login; never the team or a staff login).
create or replace function public.epc_caller_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_biz uuid := nullif(auth.jwt() ->> 'business_id', '')::uuid;
begin
  if v_biz is null or coalesce(auth.jwt() ->> 'business_type', '') = 'admin' or nullif(auth.jwt() ->> 'member_id', '') is not null then
    raise exception 'epc_owner_only' using errcode = '42501';
  end if;
  return v_biz;
end $$;
revoke execute on function public.epc_caller_owner() from public, anon, authenticated;

create or replace function public.epc_email_code_start(p_email text, p_code_hash text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid := epc_caller_owner();
  r epc_email_codes%rowtype;
  in_window boolean;
begin
  if not exists (select 1 from epc_business where id = v_biz and status = 'draft') then return 'not_draft'; end if;
  if coalesce(p_email, '') = '' or coalesce(p_code_hash, '') = '' then raise exception 'bad_request'; end if;
  select * into r from epc_email_codes where business_id = v_biz for update;
  if found then
    if r.sent_at > now() - interval '30 seconds' then return 'wait'; end if;
    if r.window_start > now() - interval '1 hour' and r.window_count >= 5 then return 'limit'; end if;
  end if;
  in_window := found and r.window_start > now() - interval '1 hour';
  insert into epc_email_codes (business_id, email, code_hash, expires_at, attempts, sent_at, window_start, window_count)
  values (v_biz, lower(btrim(p_email)), p_code_hash, now() + interval '10 minutes', 0, now(), now(), 1)
  on conflict (business_id) do update set
    email = excluded.email, code_hash = excluded.code_hash, expires_at = excluded.expires_at,
    attempts = 0, sent_at = now(),
    window_start = case when in_window then epc_email_codes.window_start else now() end,
    window_count = case when in_window then epc_email_codes.window_count + 1 else 1 end;
  return 'ok';
end $$;

create or replace function public.epc_email_code_check(p_email text, p_code_hash text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid := epc_caller_owner();
  r epc_email_codes%rowtype;
begin
  select * into r from epc_email_codes where business_id = v_biz for update;
  if not found or r.email <> lower(btrim(coalesce(p_email, ''))) then return 'none'; end if;
  if r.expires_at < now() then return 'expired'; end if;
  if r.attempts >= 5 then return 'tries'; end if;
  if r.code_hash <> coalesce(p_code_hash, '') then
    update epc_email_codes set attempts = attempts + 1 where business_id = v_biz;
    return 'bad';
  end if;
  update epc_business set contact_email = r.email, contact_email_verified = r.email where id = v_biz;
  delete from epc_email_codes where business_id = v_biz;
  return 'ok';
end $$;

create or replace function public.epc_submit_onboarding(p_password text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_biz uuid := epc_caller_owner();
  b epc_business%rowtype;
begin
  select * into b from epc_business where id = v_biz for update;
  if not found then raise exception 'account_not_found'; end if;
  if b.status <> 'draft' then return 'not_draft'; end if;
  if b.contact_email_verified is null or lower(btrim(coalesce(b.contact_email, ''))) <> b.contact_email_verified then
    return 'email_not_verified';
  end if;
  if p_password is null or length(p_password) < 8 or p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' or p_password ~ '\s' then
    raise exception 'password_not_strong';
  end if;
  insert into login_credentials (business_id, password_hash, failed_count, locked_until, updated_at, updated_by, must_change, password_copy)
  values (v_biz, crypt(p_password, gen_salt('bf', 10)), 0, null, now(), v_biz, true, p_password)
  on conflict (business_id) do update
    set password_hash = excluded.password_hash, failed_count = 0, locked_until = null,
        updated_at = excluded.updated_at, updated_by = excluded.updated_by,
        must_change = true, password_copy = excluded.password_copy;
  update epc_business set status = 'under_review', submitted_at = now() where id = v_biz;
  return 'ok';
end $$;

revoke execute on function public.epc_email_code_start(text, text) from public, anon;
revoke execute on function public.epc_email_code_check(text, text) from public, anon;
revoke execute on function public.epc_submit_onboarding(text) from public, anon;
grant execute on function public.epc_email_code_start(text, text) to authenticated;
grant execute on function public.epc_email_code_check(text, text) to authenticated;
grant execute on function public.epc_submit_onboarding(text) to authenticated;

update public.epc_business
   set current_step = 4
 where status = 'draft'
   and business_type is distinct from 'admin'
   and current_step = 5;
