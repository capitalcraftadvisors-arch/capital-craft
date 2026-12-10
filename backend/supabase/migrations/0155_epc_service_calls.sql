-- 0155 · EPC service calls (the user, 10/12/2026): every month the Capital Craft
-- team calls every live EPC partner and each of its people (the owner + every
-- active team member) — not urgent work: to ask about any issue with our team and
-- why their business with us isn't growing. Lives in My Day → EPC Calls; about 7
-- new people a day each, plus the follow-ups of calls nobody picked up.
--
-- Each EPC has ONE caller (a Manager or an RM), the same month after month; a newly
-- approved EPC goes to whoever has the fewest. Kept separate, here in the database
-- ("Malvika would never know what Manish is doing", the user, 10/12/2026), by the
-- signed-in member's role on epc_business:
--   RM (OPERATIONS_USER)   only her own EPCs and her own calls
--   MANAGER                his own + his RMs' (parent_user_id = him)
--   MAIN_ADMIN / owner     everyone
--
--   epc_call_owner          EPC → its caller. RLS on, no policies: only the functions below.
--   epc_service_calls       one row per call (append-only): who was called (member_id;
--                           null = the EPC's owner; name / mobile / role kept as they
--                           were), who called, the outcome, any issue with our team,
--                           why business isn't growing, a note, the follow-up date.
--   team_call_scope()       the callers the signed-in member may see (null = everyone).
--   epc_call_mine(epc)      may the signed-in member log a call on this EPC.
--   team_epc_call_board()   the EPC Calls tab's one read: deals any new EPC to a caller,
--                           then returns the callers, EPCs (people + loan figures, all
--                           loans — epc_applications is tier-scoped, hence definer) and
--                           this month's calls (+ earlier ones whose follow-up falls in
--                           this month) that the member may see.
-- rollback: drop table if exists epc_service_calls, epc_call_owner;
--           drop function if exists team_epc_call_board(), epc_call_mine(uuid), team_call_scope();

create table if not exists public.epc_call_owner (
  business_id uuid primary key references public.epc_business(id) on delete cascade,
  caller_id   uuid not null references public.epc_business(id) on delete cascade,
  assigned_at timestamptz not null default now()
);
alter table public.epc_call_owner enable row level security;
revoke all on public.epc_call_owner from anon, authenticated;

create table if not exists public.epc_service_calls (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.epc_business(id) on delete cascade,
  member_id     uuid references public.epc_members(id) on delete set null,
  person_name   text not null check (length(btrim(person_name)) between 1 and 120),
  person_mobile text,
  person_role   text not null default 'OWNER' check (person_role in ('OWNER', 'ADMIN', 'SALES', 'VIEWER', 'SITE')),
  called_by     uuid not null,
  called_at     timestamptz not null default now(),
  outcome       text not null check (outcome in ('connected', 'no_answer', 'busy', 'switched_off', 'call_back', 'wrong_number')),
  issues        text[] not null default '{}' check (cardinality(issues) <= 12),
  reasons       text[] not null default '{}' check (cardinality(reasons) <= 12),
  note          text check (note is null or length(note) <= 2000),
  follow_up_on  date
);
create index if not exists epc_service_calls_at_idx on public.epc_service_calls (called_at desc);
create index if not exists epc_service_calls_follow_idx on public.epc_service_calls (follow_up_on) where follow_up_on is not null;

-- The callers the signed-in member may see: an RM herself; a Manager himself + his
-- RMs; anyone else on the team (Main Admin, owner) null = everyone. Not on the team = none.
create or replace function public.team_call_scope() returns uuid[]
language sql stable security definer set search_path = public as $$
  with me as (
    select b.id, b.role from public.epc_business b
     where b.id = nullif(auth.jwt() ->> 'business_id', '')::uuid
       and (auth.jwt() ->> 'business_type') = 'admin' and b.business_type = 'admin'
  )
  select case
    when not exists (select 1 from me) then '{}'::uuid[]
    when (select role from me) = 'OPERATIONS_USER' then array(select id from me)
    when (select role from me) = 'MANAGER' then
      array(select id from me) || array(select b.id from public.epc_business b, me
                                          where b.parent_user_id = me.id and b.business_type = 'admin')
  end
$$;
revoke execute on function public.team_call_scope() from public, anon;
grant execute on function public.team_call_scope() to authenticated;

create or replace function public.epc_call_mine(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select x.s is null
      or exists (select 1 from public.epc_call_owner o where o.business_id = p_business and o.caller_id = any(x.s))
    from (select public.team_call_scope() s) x
$$;
revoke execute on function public.epc_call_mine(uuid) from public, anon;
grant execute on function public.epc_call_mine(uuid) to authenticated;

alter table public.epc_service_calls enable row level security;
revoke all on public.epc_service_calls from anon;
drop policy if exists epc_service_calls_read on public.epc_service_calls;
create policy epc_service_calls_read on public.epc_service_calls for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and (public.team_call_scope() is null or called_by = any(public.team_call_scope())));
drop policy if exists epc_service_calls_add on public.epc_service_calls;
create policy epc_service_calls_add on public.epc_service_calls for insert to authenticated
  with check ((auth.jwt() ->> 'business_type') = 'admin'
              and called_by = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and public.epc_call_mine(business_id));

create or replace function public.team_epc_call_board() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_month   date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date;
  v_from    timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_scope   uuid[];
  v_callers uuid[];
  r record;
begin
  if coalesce(auth.jwt() ->> 'business_type', '') <> 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  v_scope := public.team_call_scope();

  -- The callers: the Managers and RMs (owners left out, as in team_accounts).
  select coalesce(array_agg(b.id order by b.id), '{}') into v_callers
    from public.epc_business b
   where b.business_type = 'admin' and b.role in ('MANAGER', 'OPERATIONS_USER')
     and not exists (select 1 from public.owner_accounts o where o.business_id = b.id);

  -- Deal: an EPC whose caller left the team, or a newly approved one, goes to the
  -- caller with the fewest approved EPCs (oldest EPC first).
  perform pg_advisory_xact_lock(hashtext('epc_call_owner'));
  delete from public.epc_call_owner o where not (o.caller_id = any(v_callers));
  if cardinality(v_callers) > 0 then
    for r in
      select b.id from public.epc_business b
       where b.status = 'approved' and coalesce(b.business_type::text, '') <> 'admin' and not coalesce(b.is_demo, false)
         and not exists (select 1 from public.epc_call_owner o where o.business_id = b.id)
       order by b.created_at, b.id
    loop
      insert into public.epc_call_owner (business_id, caller_id)
      select r.id, c.id
        from unnest(v_callers) c(id)
       order by (select count(*) from public.epc_call_owner o join public.epc_business e on e.id = o.business_id
                  where o.caller_id = c.id and e.status = 'approved' and not coalesce(e.is_demo, false)), c.id
       limit 1
      on conflict (business_id) do nothing;
    end loop;
  end if;

  return jsonb_build_object(
    'month', v_month,
    'callers', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'name', coalesce(nullif(btrim(b.contact_name), ''), 'Team'))
                       order by b.contact_name)
        from public.epc_business b
       where b.id = any(v_callers) and (v_scope is null or b.id = any(v_scope))
    ), '[]'::jsonb),
    'epcs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id,
               'name', coalesce(nullif(btrim(b.trade_name), ''), nullif(btrim(b.legal_name), ''),
                                nullif(btrim(b.contact_name), ''), 'EPC'),
               'city', nullif(btrim(b.business_city), ''),
               'callerId', w.caller_id,
               'loans90d', coalesce(l.n90, 0),
               'loansTotal', coalesce(l.n, 0),
               'lastLoanAt', l.last_at,
               'people', coalesce(p.people, '[]'::jsonb)))
        from public.epc_business b
        join public.epc_call_owner w on w.business_id = b.id
        left join lateral (
          select count(*)::int n,
                 (count(*) filter (where coalesce(a.submitted_at, a.created_at) >= now() - interval '90 days'))::int n90,
                 max(coalesce(a.submitted_at, a.created_at)) last_at
            from public.epc_applications a
           where a.epc_business_id = b.id and a.status::text <> 'draft'
        ) l on true
        left join lateral (
          select jsonb_agg(jsonb_build_object('memberId', x.member_id, 'name', x.name, 'mobile', x.mobile, 'role', x.role)
                           order by x.ord, x.name) people
            from (
              select 0 ord, null::uuid member_id, coalesce(nullif(btrim(b.contact_name), ''), 'Owner') name,
                     b.contact_mobile mobile, 'OWNER'::text role
              union all
              select case m.member_role::text when 'ADMIN' then 1 when 'SALES' then 2 when 'VIEWER' then 3 else 4 end,
                     m.id, m.name, m.mobile, m.member_role::text
                from public.epc_members m
               where m.business_id = b.id and m.active
            ) x
        ) p on true
       where b.status = 'approved' and coalesce(b.business_type::text, '') <> 'admin' and not coalesce(b.is_demo, false)
         and (v_scope is null or w.caller_id = any(v_scope))
    ), '[]'::jsonb),
    'calls', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'businessId', c.business_id, 'memberId', c.member_id,
               'personName', c.person_name, 'personRole', c.person_role,
               'outcome', c.outcome, 'calledBy', c.called_by, 'calledAt', c.called_at,
               'followUpOn', c.follow_up_on, 'issues', c.issues, 'reasons', c.reasons, 'note', c.note)
               order by c.called_at)
        from public.epc_service_calls c
       where (c.called_at >= v_from or c.follow_up_on >= v_month)
         and (v_scope is null or c.called_by = any(v_scope))
    ), '[]'::jsonb));
end $$;
revoke execute on function public.team_epc_call_board() from public, anon;
grant execute on function public.team_epc_call_board() to authenticated;
