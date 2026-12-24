-- 0169 · Flow v3 notes: Enter saves a note, and every note is kept with its date, time and
-- who wrote it (the user, 24/12/2026). Flow v3 (Sustera Ventures) only, in its Leads and
-- Projects; every other EPC keeps its one note as today.
--
--   notes_log   epc_leads, epc_projects: every note of the row, oldest first, as
--               [{at, by, name, text}]: at = the database's time; by = the staff login's
--               member id (null = the company's owner); name = who wrote it, as the portal
--               shows them (epc_caller_name), kept as it was then. Written by the database
--               alone (epc_notes_log): a portal write never sets or changes it. Null = none yet.
--   note_add    epc_leads, epc_projects: how the portal adds a note. The text written here
--               is added to notes_log and becomes the row's notes; note_add itself is never
--               kept, so the same words twice are two notes.
--   notes       stays the row's latest note (Contacted needs a note; the app before this
--               one). A note that app writes over notes is added too, when it changed and is
--               not in the history yet: a tab opened before a newer note sends its older one
--               back on every Save, which adds nothing and keeps the latest. The first note
--               added to a row that already had one keeps that one first, with no date and no
--               name. No data script.
--   epc_caller_name()   the signed-in person's name: a staff login's own, else the company's
--               contact name (Owner when blank); none for CC and for system writes.
--
-- DEPLOY ORDER: 1) 0165 to 0168 as their headers say, then this migration and its read-only
--   checks at the foot; 2) the app. The app reads notes_log with every company's leads and
--   writes note_add, so it must never go live first. The app before this one keeps working on
--   top of this migration (it writes notes; a changed note new to the history is added).
--
-- SIZE: the Leads list reads notes_log with every lead, so a lead opens with its notes and no
--   read of its own. Flow v3's list grows with its notes (bytes, not requests), with no cap, as
--   no note is ever deleted. Accepted on purpose.
--
-- rollback (the app first, back to the one before; each row's latest note stays in notes):
--   drop trigger if exists trg_epc_leads_notes_log on epc_leads;
--   drop trigger if exists trg_epc_projects_notes_log on epc_projects;
--   drop function if exists epc_notes_log();
--   drop function if exists epc_caller_name();
--   alter table epc_leads drop column if exists note_add, drop column if exists notes_log;
--   alter table epc_projects drop column if exists note_add, drop column if exists notes_log;

-- ── 1. Columns ───────────────────────────────────────────────────────────────────────
alter table public.epc_leads
  add column if not exists notes_log jsonb,   -- flow v3: every note, oldest first (epc_notes_log)
  add column if not exists note_add  text;    -- a note to add; empty once saved
alter table public.epc_projects
  add column if not exists notes_log jsonb,
  add column if not exists note_add  text;

-- ── 2. Who is writing ────────────────────────────────────────────────────────────────
-- Definer: a Sales or Site staff login may not read the team list or the company row, yet
-- its own name must be right. Only the caller's own name, from its own token.
create or replace function epc_caller_name() returns text
language sql stable security definer set search_path = public as $$
  select case
    when nullif(auth.jwt() ->> 'member_id', '') is not null then
      (select nullif(btrim(m.name), '') from epc_members m
        where m.id = nullif(auth.jwt() ->> 'member_id', '')::uuid
          and m.business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid)
    when coalesce(auth.jwt() ->> 'business_type', '') <> 'admin' then
      (select coalesce(nullif(btrim(b.contact_name), ''), 'Owner') from epc_business b
        where b.id = nullif(auth.jwt() ->> 'business_id', '')::uuid)
  end
$$;
revoke all on function epc_caller_name() from public, anon;
grant execute on function epc_caller_name() to authenticated, service_role;

-- ── 3. A note is added, never written over ───────────────────────────────────────────
-- Before a lead's or a project's insert, or an update naming notes, note_add or notes_log.
-- A portal write keeps the row's own history. The note is note_add, else notes on a new row
-- or when it changed and is not in the history yet (the app before this one); a blank one is
-- none. Flow v3 only: its time is the database's and its writer the signed-in person.
create or replace function epc_notes_log() returns trigger
language plpgsql set search_path = public as $$
declare
  v_text text := nullif(btrim(new.note_add), '');
  v_was  text := case when tg_op = 'UPDATE' then nullif(btrim(old.notes), '') end;
  v_over boolean := false; -- the note came over notes on an update (the app before this one)
begin
  new.note_add := null;
  if current_user in ('authenticated', 'anon') then
    new.notes_log := case when tg_op = 'UPDATE' then old.notes_log end;
  end if;
  if v_text is not null then
    new.notes := v_text;
  elsif tg_op = 'INSERT' then
    v_text := nullif(btrim(new.notes), '');
  elsif new.notes is distinct from old.notes then
    v_text := nullif(btrim(new.notes), '');
    v_over := true;
  end if;
  if v_text is null or not epc_flow_v3(new.business_id) then
    return new;
  end if;
  if jsonb_typeof(new.notes_log) is distinct from 'array' then
    new.notes_log := '[]'::jsonb;
  end if;
  -- Over notes, a note already in the history is an older one sent back (a tab opened before a
  -- newer note): nothing is added and the latest stays.
  if v_over and new.notes_log @> jsonb_build_array(jsonb_build_object('text', v_text)) then
    new.notes := old.notes;
    return new;
  end if;
  -- The note it had before its history began comes first (no date, no name).
  if jsonb_array_length(new.notes_log) = 0 and v_was is not null then
    new.notes_log := jsonb_build_array(jsonb_build_object('at', null, 'by', null, 'name', null, 'text', v_was));
  end if;
  new.notes_log := new.notes_log || jsonb_build_array(jsonb_build_object(
    'at', now(), 'by', epc_member_id(), 'name', epc_caller_name(), 'text', v_text));
  return new;
end $$;

drop trigger if exists trg_epc_leads_notes_log on public.epc_leads;
create trigger trg_epc_leads_notes_log before insert or update of notes, note_add, notes_log on public.epc_leads
  for each row execute function epc_notes_log();
drop trigger if exists trg_epc_projects_notes_log on public.epc_projects;
create trigger trg_epc_projects_notes_log before insert or update of notes, note_add, notes_log on public.epc_projects
  for each row execute function epc_notes_log();

-- ── Check after running (SQL editor, read only) ──────────────────────────────────────
-- 1. The four columns:
--    select table_name, column_name, data_type from information_schema.columns
--     where table_name in ('epc_leads', 'epc_projects') and column_name in ('notes_log', 'note_add') order by 1, 2;
-- 2. The functions and the triggers:
--    select oid::regprocedure, prosecdef from pg_proc where proname in ('epc_caller_name', 'epc_notes_log');
--    select tgrelid::regclass, tgname from pg_trigger where tgname in ('trg_epc_leads_notes_log', 'trg_epc_projects_notes_log');
-- 3. Nothing stored yet, and no other company ever gets a history:
--    select 'leads', count(*) filter (where notes_log is not null), count(*) filter (where note_add is not null) from epc_leads
--    union all
--    select 'projects', count(*) filter (where notes_log is not null), count(*) filter (where note_add is not null) from epc_projects;
--    (0 and 0 on both rows now; later the first number counts flow v3 rows only and the second stays 0)
