-- 0151 · Plan upgrade requests (the user, 07/12/2026): an EPC asks for Max or Ultra
-- from the Partner Portal (a plan card's Upgrade, or a locked feature's pop-up), and
-- the request waits in the main admin's Pendings — as a custom template request does.
--
--   epc_plan_requests                one row per request; at most ONE pending per EPC
--                                    (asking again replaces its plan and date)
--   epc_request_plan(plan)           the EPC's owner or an Admin login → the request id
--                                    errors: not_allowed | bad_plan | already_on_plan
--   admin_plan_request_decide(id, approve)
--                                    main admin only. Approve = the EPC's plan is set
--                                    (epc_subscriptions.plan, 0150) with WhatsApp +
--                                    Invoices on — as SubscriptionCard does; Decline =
--                                    the request closes, nothing else changes
--   a trigger on epc_subscriptions   any plan change (Pendings, or the EPC profile's
--                                    Plan select) closes a pending request it covers
--   admin_pending_count()            counts the pending requests too (0122's + this)
--
-- RLS: the EPC reads its own rows, the team reads all; nobody writes directly — only
-- the two functions (and the trigger).
--
-- rollback: drop trigger epc_subscriptions_settle_plan_requests on epc_subscriptions;
--   drop function epc_plan_requests_settle(), admin_plan_request_decide(uuid, boolean),
--   epc_request_plan(text); drop table epc_plan_requests; re-create 0122's admin_pending_count.

create table if not exists public.epc_plan_requests (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.epc_business(id) on delete cascade,
  plan         text not null check (plan in ('max', 'ultra')),
  from_plan    text not null default 'pro' check (from_plan in ('pro', 'max', 'ultra')),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_by text,                 -- the person's name (a staff login's own, else the company contact)
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid                  -- the team login that decided
);
create unique index if not exists epc_plan_requests_one_pending on public.epc_plan_requests (business_id) where status = 'pending';
create index if not exists epc_plan_requests_pending on public.epc_plan_requests (created_at desc) where status = 'pending';

alter table public.epc_plan_requests enable row level security;
drop policy if exists epc_plan_requests_read on public.epc_plan_requests;
create policy epc_plan_requests_read on public.epc_plan_requests for select to public
  using ((auth.jwt() ->> 'business_type') = 'admin'
      or (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_member_role()) is not null));

-- Plan order: pro < max < ultra.
create or replace function public.epc_plan_rank(p text) returns int
language sql immutable as $$ select case p when 'max' then 1 when 'ultra' then 2 else 0 end $$;

-- The EPC asks for a plan above its own.
create or replace function public.epc_request_plan(p_plan text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_biz  uuid := nullif(auth.jwt() ->> 'business_id', '')::uuid;
  v_cur  text;
  v_name text;
  v_id   uuid;
begin
  if v_biz is null or coalesce(auth.jwt() ->> 'business_type', '') = 'admin'
     or coalesce(epc_member_role(), '') not in ('OWNER', 'ADMIN') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_plan is null or p_plan not in ('max', 'ultra') then
    raise exception 'bad_plan' using errcode = '22023';
  end if;
  select coalesce((select s.plan from epc_subscriptions s where s.business_id = v_biz), 'pro') into v_cur;
  if epc_plan_rank(p_plan) <= epc_plan_rank(v_cur) then
    raise exception 'already_on_plan' using errcode = '22023';
  end if;
  select coalesce(
           (select m.name from epc_members m where m.id = nullif(auth.jwt() ->> 'member_id', '')::uuid and m.business_id = v_biz),
           (select b.contact_name from epc_business b where b.id = v_biz))
    into v_name;

  update epc_plan_requests
     set plan = p_plan, from_plan = v_cur, requested_by = v_name, created_at = now()
   where business_id = v_biz and status = 'pending'
  returning id into v_id;
  if v_id is null then
    insert into epc_plan_requests (business_id, plan, from_plan, requested_by)
    values (v_biz, p_plan, v_cur, v_name)
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function public.epc_request_plan(text) from public, anon;
grant execute on function public.epc_request_plan(text) to authenticated;

-- The main admin decides (Pendings).
create or replace function public.admin_plan_request_decide(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  r epc_plan_requests%rowtype;
begin
  if not is_main_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into r from epc_plan_requests where id = p_id and status = 'pending' for update;
  if not found then
    raise exception 'not_pending' using errcode = '22023';
  end if;
  if p_approve then
    -- The plan with its paid switches (the trigger below closes the request).
    insert into epc_subscriptions (business_id, plan, whatsapp, invoices, updated_at)
    values (r.business_id, r.plan, true, true, now())
    on conflict (business_id) do update
      set plan = excluded.plan, whatsapp = true, invoices = true, updated_at = now();
  end if;
  update epc_plan_requests
     set status = case when p_approve then 'approved' else 'declined' end,
         decided_at = now(), decided_by = nullif(auth.jwt() ->> 'business_id', '')::uuid
   where id = p_id and status = 'pending';
end $$;
revoke execute on function public.admin_plan_request_decide(uuid, boolean) from public, anon;
grant execute on function public.admin_plan_request_decide(uuid, boolean) to authenticated;

-- A plan set by any route closes the pending request it covers.
create or replace function public.epc_plan_requests_settle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update epc_plan_requests
     set status = 'approved', decided_at = now(), decided_by = nullif(auth.jwt() ->> 'business_id', '')::uuid
   where business_id = new.business_id and status = 'pending'
     and epc_plan_rank(plan) <= epc_plan_rank(new.plan);
  return new;
end $$;
revoke execute on function public.epc_plan_requests_settle() from public, anon, authenticated;
drop trigger if exists epc_subscriptions_settle_plan_requests on public.epc_subscriptions;
create trigger epc_subscriptions_settle_plan_requests
  after insert or update of plan on public.epc_subscriptions
  for each row execute function public.epc_plan_requests_settle();

-- Pendings' count (the sidebar badge): 0122's + the pending plan requests.
create or replace function admin_pending_count() returns int
language sql stable as $$
  select (select count(*) from epc_applications
           where approval_review_status = 'pending' or disb1_review_status = 'pending' or disb2_review_status = 'pending')::int
       + (select count(*) from epc_business where admin_review_status = 'pending')::int
       + (select count(distinct d.business_id) from epc_documents d
           where d.category::text = 'custom_quote_sample'
             and not exists (select 1 from epc_quotation_templates t
                              where t.epc_business_id = d.business_id and t.ready_at is not null))::int
       + (select count(*) from epc_plan_requests where status = 'pending')::int;
$$;
revoke execute on function admin_pending_count() from public, anon;
grant execute on function admin_pending_count() to authenticated;
