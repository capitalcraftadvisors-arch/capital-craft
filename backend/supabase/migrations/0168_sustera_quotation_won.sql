-- 0168 · Sustera: Quotation won, and a follow-up date on Quotations (the user, 24/12/2026).
-- Flow v3 (Sustera Ventures) only; every other EPC keeps today's rules.
--
--   epc_leads.won_at        flow v3's "Quotation won" (status 'won', named so by the portal):
--                           when it took effect, i.e. the status set while the lead has its
--                           quotation (a customer_quotations row with its lead_id), or that
--                           quotation saved while the lead is Quotation won. The database's
--                           alone (epc_leads_defaults, epc_lead_quoted); null for any other
--                           status and for every other company. The portal takes the lead out
--                           of Leads 5 minutes after it (lib/leads inLeads); until then the
--                           status can change back, which clears it.
--   epc_lead_quoted         flow v3: a lead keeps its follow-up date when its quotation is made
--                           (it stays in Leads now); a Quotation won lead waiting for its
--                           quotation gets its won_at then.
--   customer_quotations.follow_up_at   the quotation's own follow-up date; one made from a
--                           lead starts with the lead's (customer_quotation_follow_up).
--   Re-created from their latest copy, changed only as said: epc_leads_defaults (0162),
--   epc_lead_quoted (0164).
--
-- DEPLOY ORDER: 1) this migration, then its read-only checks at the foot; 2) the app. The app
--   reads won_at and follow_up_at for EVERY company, so it must never go live first. No data
--   script: Sustera has no 'won' lead (0164's data script moved them to 'quoted'), and its
--   quoted leads show in Leads again by the app alone.
--
-- rollback:
--   drop trigger if exists trg_customer_quotation_follow_up on customer_quotations;
--   drop function if exists customer_quotation_follow_up();
--   re-run epc_leads_defaults from 0162 and epc_lead_quoted from 0164;
--   drop function if exists epc_lead_has_quotation(uuid, uuid);
--   drop index if exists customer_quotations_lead_idx;
--   alter table customer_quotations drop column if exists follow_up_at;
--   alter table epc_leads drop column if exists won_at;

-- ── 1. Columns ───────────────────────────────────────────────────────────────────────
alter table public.epc_leads
  add column if not exists won_at timestamptz;          -- flow v3: when Quotation won took effect
alter table public.customer_quotations
  add column if not exists follow_up_at date;           -- the quotation's next follow-up
-- A lead's quotation is looked up by its lead (won_at, and the lead's on delete set null).
create index if not exists customer_quotations_lead_idx
  on public.customer_quotations (lead_id) where lead_id is not null;

-- ── 2. Has the lead its quotation? ───────────────────────────────────────────────────
-- Definer: a person on Leads may not have the Quotations feature (its RLS), yet the answer
-- must be right. Yes / no about a lead of the caller's own company only (a portal write on
-- epc_leads is always the caller's company, 0162); any other company → no.
create or replace function epc_lead_has_quotation(p_lead uuid, p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_business = nullif(auth.jwt() ->> 'business_id', '')::uuid, false)
     and exists (select 1 from customer_quotations q where q.lead_id = p_lead and q.epc_business_id = p_business)
$$;
revoke all on function epc_lead_has_quotation(uuid, uuid) from public, anon;
grant execute on function epc_lead_has_quotation(uuid, uuid) to authenticated, service_role;

-- ── 3. Leads: the Quotation won time ─────────────────────────────────────────────────
-- 0162's, plus won_at. Any status but won clears it, on every write (a lead off won is
-- never left out of the Leads read). On a portal write (the database's own writes, e.g.
-- epc_lead_quoted, set it themselves): Quotation won with its quotation made → now, kept
-- while the lead stays won (its 5 minutes run from the first time); waiting for its
-- quotation, or another company → none.
create or replace function epc_leads_defaults() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.owner_member_id is null and epc_member_id() is not null
     and (epc_member_role() = 'SALES' or not epc_sees_all()) then
    new.owner_member_id := epc_member_id();
  end if;
  if new.status <> 'won' then
    new.won_at := null;
  elsif current_user in ('authenticated', 'anon') then
    if tg_op = 'UPDATE' and old.status = 'won' and old.won_at is not null then
      new.won_at := old.won_at;
    elsif epc_flow_v3(new.business_id) and epc_lead_has_quotation(new.id, new.business_id) then
      new.won_at := now();
    else
      new.won_at := null;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ── 4. A quotation made from a lead ──────────────────────────────────────────────────
-- 0164's, except flow v3: the lead becomes Quotation sent and keeps its follow-up date (it
-- stays in Leads), and a Quotation won lead waiting for this quotation starts its 5 minutes.
-- Other companies: as 0164 (they never link a lead).
create or replace function epc_lead_quoted() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_biz uuid;
begin
  if new.lead_id is null or (tg_op = 'UPDATE' and old.lead_id is not null) then return null; end if;
  if tg_table_name = 'customer_quotations' then v_biz := new.epc_business_id; else v_biz := new.business_id; end if;
  if epc_flow_v3(v_biz) then
    update epc_leads set won_at = now()
     where id = new.lead_id and business_id = v_biz and status = 'won' and won_at is null;
    update epc_leads set status = 'quoted'
     where id = new.lead_id and business_id = v_biz and status not in ('won', 'quoted');
  else
    update epc_leads set status = 'quoted', follow_up_at = null
     where id = new.lead_id and business_id = v_biz and status <> 'won'
       and (status <> 'quoted' or follow_up_at is not null);
  end if;
  return null;
end $$;
-- (its two triggers, trg_epc_lead_quoted on customer_quotations and on epc_quotes, stay as 0164 made them)

-- ── 5. The quotation's follow-up date starts from the lead's ─────────────────────────
-- On the row's insert (the Custom form, or a Simple quotation's row made by
-- epc_quote_to_customer_row) or when its lead is first linked; a date given with it stays.
-- Definer: the lead is read whatever the maker's Leads access.
create or replace function customer_quotation_follow_up() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.follow_up_at is null and new.lead_id is not null
     and (tg_op = 'INSERT' or old.lead_id is null) then
    new.follow_up_at := (select l.follow_up_at from epc_leads l
                          where l.id = new.lead_id and l.business_id = new.epc_business_id);
  end if;
  return new;
end $$;
drop trigger if exists trg_customer_quotation_follow_up on public.customer_quotations;
create trigger trg_customer_quotation_follow_up before insert or update of lead_id on public.customer_quotations
  for each row execute function customer_quotation_follow_up();

-- ── Check after running (SQL editor, read only) ──────────────────────────────────────
-- 1. The columns:
--    select table_name, column_name, data_type from information_schema.columns
--     where (table_name, column_name) in (('epc_leads', 'won_at'), ('customer_quotations', 'follow_up_at'));
-- 2. The helper and the trigger:
--    select oid::regprocedure from pg_proc where proname = 'epc_lead_has_quotation';
--    select tgrelid::regclass, tgname from pg_trigger where tgname = 'trg_customer_quotation_follow_up';
-- 3. No company has a stamped lead yet, and no other company ever gets one:
--    select business_id, epc_flow_v3(business_id), count(*) from epc_leads where won_at is not null group by 1;
