-- 0156 · My Day → Robo + Tracking (the user, 12/12/2026).
--
-- Every morning each Manager / RM gets a fixed list for the day: the loan files
-- stuck with documents pending — a few per stage, 2nd disbursement > 1st
-- disbursement > Approval > Sent to lender > Document pending — and the new EPCs to
-- call for the monthly service call. Two people never get the same file on the same
-- day ("both should get different profiles", the user): whoever opens My Day first
-- takes theirs, the next one gets the rest.
--
--   ops_track_picks          one row per file / EPC on a member's day, fixed for the
--                            day; done_at / done_how when the work happened
--                            (documents all in, EPC called, EPC messaged, the file
--                            moved on or closed). Readable like the EPC calls (0155):
--                            an RM her own, a Manager his + his RMs', the boss all.
--   track_taken_today(ids)   which of these files another member already has today
--                            (ids only).
--   track_start_day(...)     makes the signed-in member's day once (the first device
--                            wins), skipping files someone else has today, at most
--                            5 per stage; returns the day.
--   loan_doc_by_hand         a document the team received by hand (WhatsApp / in
--                            person) — a reminder to upload it; never opens a gate.
--                            Seen and set wherever the loan itself is visible.
--   loan_doc_category        + loan_agreement, vkyc, nach: the optional 1st-tranche
--                            documents that went under "Other documents" until now.
--
-- rollback: drop function if exists public.track_start_day(jsonb, jsonb, jsonb), public.track_taken_today(uuid[]);
--           drop table if exists public.ops_track_picks, public.loan_doc_by_hand;
--           (enum values can't be dropped; unused they do nothing)

alter type loan_doc_category add value if not exists 'loan_agreement';
alter type loan_doc_category add value if not exists 'vkyc';
alter type loan_doc_category add value if not exists 'nach';

create table if not exists public.ops_track_picks (
  id        bigint generated always as identity primary key,
  member_id uuid not null references public.epc_business(id) on delete cascade,
  day       date not null,                                                   -- India date
  case_id   uuid references public.epc_applications(id) on delete cascade,  -- a loan file
  epc_id    uuid references public.epc_business(id) on delete cascade,      -- an EPC service call
  stage     text check (stage in ('second', 'first', 'approval', 'lender', 'login')),
  col       text,                                                            -- the file's board column when picked
  rank      smallint not null,
  carried   boolean not null default false,                                  -- left undone yesterday
  done_at   timestamptz,
  done_how  text check (done_how in ('docs', 'by_call', 'by_message', 'moved', 'closed')),
  check (num_nonnulls(case_id, epc_id) = 1),
  check ((case_id is null) = (stage is null))
);
create unique index if not exists ops_track_picks_one on public.ops_track_picks (member_id, day, coalesce(case_id, epc_id));
create index if not exists ops_track_picks_day on public.ops_track_picks (day, case_id);

alter table public.ops_track_picks enable row level security;
revoke all on public.ops_track_picks from anon;
revoke update, delete on public.ops_track_picks from authenticated;
grant update (done_at, done_how) on public.ops_track_picks to authenticated;
drop policy if exists ops_track_picks_read on public.ops_track_picks;
create policy ops_track_picks_read on public.ops_track_picks for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and (public.team_call_scope() is null or member_id = any(public.team_call_scope())));
drop policy if exists ops_track_picks_add on public.ops_track_picks;
create policy ops_track_picks_add on public.ops_track_picks for insert to authenticated
  with check ((auth.jwt() ->> 'business_type') = 'admin'
              and member_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and day = (now() at time zone 'Asia/Kolkata')::date
              and (case_id is null or exists (select 1 from public.epc_applications a where a.id = case_id))
              and (epc_id is null or public.epc_call_mine(epc_id)));
drop policy if exists ops_track_picks_done on public.ops_track_picks;
create policy ops_track_picks_done on public.ops_track_picks for update to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin' and member_id = nullif(auth.jwt() ->> 'business_id', '')::uuid)
  with check (member_id = nullif(auth.jwt() ->> 'business_id', '')::uuid);

-- Which of these files another member already has today. Ids only — the caller
-- passes ids it can already see.
create or replace function public.track_taken_today(p_ids uuid[]) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct p.case_id from public.ops_track_picks p
   where (auth.jwt() ->> 'business_type') = 'admin'
     and p.day = (now() at time zone 'Asia/Kolkata')::date
     and p.case_id = any(p_ids)
     and p.member_id <> nullif(auth.jwt() ->> 'business_id', '')::uuid
$$;
revoke execute on function public.track_taken_today(uuid[]) from public, anon;
grant execute on function public.track_taken_today(uuid[]) to authenticated;

-- The signed-in member's day, made once. p_loans: candidate files in the member's
-- order [{case_id, stage, col, carried}], more than needed; p_quota: files per
-- stage {"second": 4, ...} (at most 5); p_epcs: today's new EPCs to call [uuid].
-- Runs as the member (security invoker), so a file they can't see is skipped and
-- an EPC that isn't theirs is refused by the policies above. One day is made at a
-- time across the team, so two people never take the same file.
create or replace function public.track_start_day(p_loans jsonb, p_quota jsonb, p_epcs jsonb)
returns setof public.ops_track_picks
language plpgsql security invoker set search_path = public as $$
declare
  v_me    uuid := nullif(auth.jwt() ->> 'business_id', '')::uuid;
  v_day   date := (now() at time zone 'Asia/Kolkata')::date;
  v_taken uuid[];
  v_count jsonb := '{}'::jsonb;
  v_rank  int := 0;
  v_n     int;
  x       jsonb;
  v_id    uuid;
  v_stage text;
begin
  if v_me is null or (auth.jwt() ->> 'business_type') <> 'admin' then
    raise exception 'Please log in again.';
  end if;
  perform pg_advisory_xact_lock(hashtext('ops_track_picks:' || v_day::text));
  if not exists (select 1 from public.ops_track_picks where member_id = v_me and day = v_day) then
    select coalesce(array_agg(t.id), '{}') into v_taken
      from public.track_taken_today(array(
        select (j.e ->> 'case_id')::uuid from jsonb_array_elements(coalesce(p_loans, '[]'::jsonb)) as j(e))) as t(id);
    for x in select j.e from jsonb_array_elements(coalesce(p_loans, '[]'::jsonb)) as j(e) loop
      v_id := (x ->> 'case_id')::uuid;
      v_stage := x ->> 'stage';
      v_n := coalesce((v_count ->> v_stage)::int, 0);
      continue when v_id is null or v_id = any(v_taken) or v_stage is null;
      continue when v_n >= least(coalesce((p_quota ->> v_stage)::int, 0), 5);
      continue when not exists (select 1 from public.epc_applications a where a.id = v_id);
      continue when exists (select 1 from public.ops_track_picks p where p.member_id = v_me and p.day = v_day and p.case_id = v_id);
      insert into public.ops_track_picks (member_id, day, case_id, stage, col, rank, carried)
        values (v_me, v_day, v_id, v_stage, x ->> 'col', v_rank, coalesce((x ->> 'carried')::boolean, false));
      v_rank := v_rank + 1;
      v_count := jsonb_set(v_count, array[v_stage], to_jsonb(v_n + 1));
    end loop;
    insert into public.ops_track_picks (member_id, day, epc_id, rank)
      select v_me, v_day, e::uuid, v_rank + (row_number() over ())::int
        from (select distinct j.e from jsonb_array_elements_text(coalesce(p_epcs, '[]'::jsonb)) as j(e) limit 6) s
       where public.epc_call_mine(e::uuid);
  end if;
  return query select * from public.ops_track_picks where member_id = v_me and day = v_day order by rank;
end $$;
revoke execute on function public.track_start_day(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.track_start_day(jsonb, jsonb, jsonb) to authenticated;

create table if not exists public.loan_doc_by_hand (
  application_id uuid not null references public.epc_applications(id) on delete cascade,
  doc_key   text not null check (doc_key in (
    'pan', 'photo', 'aadhaar_front', 'aadhaar_back', 'quotation', 'ebill', 'rooftop', 'bank',
    'coapp_pan', 'coapp_aadhaar_front', 'coapp_aadhaar_back',
    'sanction_letter', 'disbursement_advice', 'feasibility_report', 'mmr_advance_receipt',
    'loan_agreement', 'vkyc', 'nach',
    'completion_invoice', 'completion_panel_photo', 'completion_inverter_photo', 'completion_meter_photo',
    'completion_report', 'lender_query')),
  marked_by uuid not null,
  marked_at timestamptz not null default now(),
  primary key (application_id, doc_key)
);
alter table public.loan_doc_by_hand enable row level security;
revoke all on public.loan_doc_by_hand from anon;
revoke update on public.loan_doc_by_hand from authenticated;
drop policy if exists loan_doc_by_hand_read on public.loan_doc_by_hand;
create policy loan_doc_by_hand_read on public.loan_doc_by_hand for select to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and exists (select 1 from public.epc_applications a where a.id = application_id));
drop policy if exists loan_doc_by_hand_add on public.loan_doc_by_hand;
create policy loan_doc_by_hand_add on public.loan_doc_by_hand for insert to authenticated
  with check ((auth.jwt() ->> 'business_type') = 'admin'
              and marked_by = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and exists (select 1 from public.epc_applications a where a.id = application_id));
drop policy if exists loan_doc_by_hand_remove on public.loan_doc_by_hand;
create policy loan_doc_by_hand_remove on public.loan_doc_by_hand for delete to authenticated
  using ((auth.jwt() ->> 'business_type') = 'admin'
         and exists (select 1 from public.epc_applications a where a.id = application_id));
