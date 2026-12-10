-- 0153 · Help & Support messages (the user, 10/12/2026): an EPC writes to the
-- Capital Craft team from My Account → Help & Support — its problem, with up to 4
-- pictures of it — and the message waits in the main admin's Pendings ("Support
-- requests") until it is marked Resolved.
--
--   epc_support_requests                  one row per message
--   epc_support_send(message, photos)     any login of the EPC → the request id. The
--                                         pictures are stored first by /api/epc/support
--                                         under support/<business_id>/; only those
--                                         paths are accepted.
--                                         errors: not_allowed | bad_message | bad_photos | too_many
--   admin_support_resolve(id)             main admin only → Resolved (leaves Pendings)
--                                         errors: not_allowed | not_open
--   admin_pending_count()                 counts the open messages too (0151's + this)
--
-- RLS: the EPC reads its own rows, the team reads all; nobody writes directly — only
-- the two functions.
--
-- rollback: drop function admin_support_resolve(uuid), epc_support_send(text, text[]);
--   drop table epc_support_requests; re-create 0151's admin_pending_count.

create table if not exists public.epc_support_requests (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.epc_business(id) on delete cascade,
  message     text not null check (length(trim(message)) between 1 and 2000),
  photos      text[] not null default '{}' check (cardinality(photos) <= 4),
  status      text not null default 'open' check (status in ('open', 'resolved')),
  sent_by     text,                  -- the person's name (a staff login's own, else the company contact)
  sent_mobile text,                  -- their mobile, to call back
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid                   -- the team login that resolved it
);
create index if not exists epc_support_requests_open on public.epc_support_requests (created_at desc) where status = 'open';
create index if not exists epc_support_requests_business on public.epc_support_requests (business_id);

alter table public.epc_support_requests enable row level security;
drop policy if exists epc_support_requests_read on public.epc_support_requests;
create policy epc_support_requests_read on public.epc_support_requests for select to public
  using ((auth.jwt() ->> 'business_type') = 'admin'
      or (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_member_role()) is not null));

-- The EPC sends a message (any of its logins).
create or replace function public.epc_support_send(p_message text, p_photos text[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_biz    uuid := nullif(auth.jwt() ->> 'business_id', '')::uuid;
  v_msg    text := trim(coalesce(p_message, ''));
  v_photos text[] := coalesce(p_photos, '{}');
  v_name   text;
  v_mobile text;
  v_id     uuid;
begin
  if v_biz is null or coalesce(auth.jwt() ->> 'business_type', '') = 'admin' or epc_member_role() is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if length(v_msg) not between 1 and 2000 then
    raise exception 'bad_message' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 4 or exists (
       select 1 from unnest(v_photos) p
        where p is null or p not like 'support/' || v_biz || '/%' or p like '%..%') then
    raise exception 'bad_photos' using errcode = '22023';
  end if;
  -- A guard against a runaway sender: at most 20 open messages per EPC.
  if (select count(*) from epc_support_requests where business_id = v_biz and status = 'open') >= 20 then
    raise exception 'too_many' using errcode = '54000';
  end if;

  select m.name, m.mobile into v_name, v_mobile
    from epc_members m
   where m.id = nullif(auth.jwt() ->> 'member_id', '')::uuid and m.business_id = v_biz;
  if v_name is null then
    select b.contact_name, b.contact_mobile into v_name, v_mobile from epc_business b where b.id = v_biz;
  end if;

  insert into epc_support_requests (business_id, message, photos, sent_by, sent_mobile)
  values (v_biz, v_msg, v_photos, v_name, v_mobile)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.epc_support_send(text, text[]) from public, anon;
grant execute on function public.epc_support_send(text, text[]) to authenticated;

-- The main admin marks it Resolved (Pendings).
create or replace function public.admin_support_resolve(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_main_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update epc_support_requests
     set status = 'resolved', resolved_at = now(), resolved_by = nullif(auth.jwt() ->> 'business_id', '')::uuid
   where id = p_id and status = 'open';
  if not found then
    raise exception 'not_open' using errcode = '22023';
  end if;
end $$;
revoke execute on function public.admin_support_resolve(uuid) from public, anon;
grant execute on function public.admin_support_resolve(uuid) to authenticated;

-- Pendings' count (the sidebar badge): 0151's + the open support messages.
create or replace function admin_pending_count() returns int
language sql stable as $$
  select (select count(*) from epc_applications
           where approval_review_status = 'pending' or disb1_review_status = 'pending' or disb2_review_status = 'pending')::int
       + (select count(*) from epc_business where admin_review_status = 'pending')::int
       + (select count(distinct d.business_id) from epc_documents d
           where d.category::text = 'custom_quote_sample'
             and not exists (select 1 from epc_quotation_templates t
                              where t.epc_business_id = d.business_id and t.ready_at is not null))::int
       + (select count(*) from epc_plan_requests where status = 'pending')::int
       + (select count(*) from epc_support_requests where status = 'open')::int;
$$;
revoke execute on function admin_pending_count() from public, anon;
grant execute on function admin_pending_count() to authenticated;
