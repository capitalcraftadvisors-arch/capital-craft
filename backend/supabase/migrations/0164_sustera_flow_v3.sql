-- 0164 · Sustera flow v3 (the user, 19/12/2026). Sustera Ventures' Partner Portal becomes
-- one connected flow: Leads → Quotations (quotation + PCR + customer agreement in one row)
-- → Projects (a fixed ladder of 7 stages, each left with its uploads) → Invoices (at any
-- stage). Only flow v3 companies change; every other EPC keeps today's rules.
--
--   epc_flow_v3(business)   the company is on flow v3 = it holds the gozerobils builder
--                           ('bundled:sarvatra' template, 0099), the portal's own test.
--   epc_leads               status 'follow_up' (Follow up); source 'meta' (the gozerobils.com
--                           enquiries, mirrored in by gozerobils_lead_to_epc); contacted_on;
--                           gzb_lead_id; meta {pincode, state, monthly_bill, looking_for, timeline}.
--   lead_id                 on customer_quotations and epc_quotes: the lead a quotation was
--                           made from. Making it moves the lead to 'quoted' (epc_lead_quoted).
--   customer_quotations.epc_quote_id   a Simple quotation's (epc_quotes) row in Quotations,
--                           made and kept in step by epc_quote_to_customer_row. This link and
--                           a project's customer_quotation_id are set by the database only.
--   epc_projects            stage 'design', design_url, customer_quotation_id; each photo may
--                           carry a kind (site / inverter / panel / meter; none = site).
--                           Flow v3 ladder: site_survey → quote_won → design → material_dispatched
--                           → installation_done → net_metering_applied → commissioned.
--                           All 3 documents made → the customer's project (epc_customer_quotation_project).
--   epc_invoices            a flow v3 project's tax invoice at any stage.
--   Re-created from their latest copy, changed only as said at each: customer_quotation_serial
--   (0102), epc_projects_rules (0161), epc_invoices_issue (0145), epc_projects_from_loans,
--   epc_dashboard and epc_insights (0162).
--
-- DEPLOY ORDER: 1) this migration; 2) the one-off flow v3 data script (Sustera's Meta leads,
--   lead statuses, project stages, and the quotations that already have all 3 documents),
--   kept outside the repo because it touches customers' rows, run only after the user says
--   yes; 3) the app.
--
-- rollback (the data script's rows stay as they are; map them back by hand first if needed):
--   drop trigger if exists trg_gozerobils_lead_to_epc on gozerobils_leads;
--   drop trigger if exists trg_epc_customer_quotation_project on customer_quotations;
--   drop trigger if exists trg_epc_quote_to_customer_row on epc_quotes;
--   drop trigger if exists trg_epc_lead_quoted on customer_quotations;
--   drop trigger if exists trg_epc_lead_quoted on epc_quotes;
--   drop trigger if exists trg_customer_quotation_links on customer_quotations;
--   drop function if exists gozerobils_lead_to_epc(), epc_customer_quotation_project(),
--     epc_quote_to_customer_row(), epc_lead_quoted(), customer_quotation_links();
--   drop function if exists epc_project_add_photo(uuid, text, text); then 0128's
--     epc_project_add_photo(uuid, text) and its grant;
--   re-run from their latest migration: customer_quotation_serial (0102), epc_projects_rules
--     (0161), epc_invoices_issue (0145), epc_projects_from_loans, epc_dashboard, epc_insights (0162);
--   then drop function if exists epc_project_has_photo(jsonb, text), epc_flow_v3(uuid);
--   rows on the new values first (epc_leads status 'follow_up', source 'meta'; epc_projects
--     stage 'design'), then put back the checks epc_leads_status_check (0127),
--     epc_leads_source_check (0141) and epc_projects_stage_check (0128);
--   delete from customer_quotations where epc_quote_id is not null;  (the Simple quotations' rows)
--   alter table customer_quotations drop column if exists epc_quote_id, drop column if exists lead_id;
--   alter table epc_quotes drop column if exists lead_id;
--   alter table epc_projects drop column if exists customer_quotation_id, drop column if exists design_url;
--   alter table epc_leads drop column if exists gzb_lead_id, drop column if exists meta,
--     drop column if exists contacted_on;

-- ── 1. Who is on flow v3 ─────────────────────────────────────────────────────────────
-- Any company, by id (the same test as gozerobils_company(), 0141, for the caller's).
create or replace function epc_flow_v3(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from epc_quotation_templates t
                  where t.epc_business_id = p_business and t.storage_path = 'bundled:sarvatra')
$$;
revoke all on function epc_flow_v3(uuid) from public, anon;
grant execute on function epc_flow_v3(uuid) to authenticated, service_role;

-- ── 2. Leads ─────────────────────────────────────────────────────────────────────────
-- 'follow_up' and 'meta' join the lists (the portal decides who uses them); when the lead
-- was contacted; the gozerobils.com enquiry it mirrors and that enquiry's extra details.
alter table public.epc_leads drop constraint if exists epc_leads_status_check;
alter table public.epc_leads add constraint epc_leads_status_check
  check (status in ('new', 'contacted', 'follow_up', 'quoted', 'won', 'lost'));
alter table public.epc_leads drop constraint if exists epc_leads_source_check;
alter table public.epc_leads add constraint epc_leads_source_check
  check (source in ('cold_call', 'reference', 'meta'));
alter table public.epc_leads
  add column if not exists contacted_on date,
  add column if not exists gzb_lead_id  uuid unique references public.gozerobils_leads(id) on delete set null,
  add column if not exists meta         jsonb;   -- {pincode, state, monthly_bill, looking_for, timeline}

-- ── 3. The lead a quotation was made from ────────────────────────────────────────────
alter table public.customer_quotations
  add column if not exists lead_id uuid references public.epc_leads(id) on delete set null;
alter table public.epc_quotes
  add column if not exists lead_id uuid references public.epc_leads(id) on delete set null;

-- ── 4. A Simple quotation's row in Quotations ───────────────────────────────────────
alter table public.customer_quotations
  add column if not exists epc_quote_id uuid references public.epc_quotes(id) on delete cascade;
create unique index if not exists customer_quotations_epc_quote_uidx
  on public.customer_quotations (epc_quote_id) where epc_quote_id is not null;

-- The link is the database's alone (epc_quote_to_customer_row): a write from the portal
-- keeps what the row has (a new row: none), so no row can take another quotation's place.
create or replace function customer_quotation_links() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.epc_quote_id := case when tg_op = 'UPDATE' then old.epc_quote_id end;
  end if;
  return new;
end $$;
drop trigger if exists trg_customer_quotation_links on public.customer_quotations;
create trigger trg_customer_quotation_links before insert or update of epc_quote_id on public.customer_quotations
  for each row execute function customer_quotation_links();

-- 0102's, except a Simple quotation's row: its number is the epc_quotes series (0118),
-- so it never moves the gozerobils serial.
create or replace function customer_quotation_serial() returns trigger
language plpgsql security definer set search_path = public as $$
declare used text := substring(new.data ->> 'quote_no' from '(\d+)\D*$');
begin
  if new.epc_quote_id is not null then return new; end if;
  if used is not null and length(used) <= 6 then
    update epc_quotation_templates
       set serial_next = greatest(coalesce(serial_next, 1), used::int + 1), updated_at = now()
     where epc_business_id = new.epc_business_id;
  end if;
  return new;
end $$;

-- ── 5. A quotation made from a lead moves the lead ──────────────────────────────────
-- The lead (of the quotation's own company) becomes 'quoted' with no follow-up, so it
-- leaves every follow-up list. In the same statement as the save, and for anyone who may
-- make the quotation (Leads tick or not). A won lead stays won (the other EPCs' ladder).
create or replace function epc_lead_quoted() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_biz uuid;
begin
  if new.lead_id is null or (tg_op = 'UPDATE' and old.lead_id is not null) then return null; end if;
  if tg_table_name = 'customer_quotations' then v_biz := new.epc_business_id; else v_biz := new.business_id; end if;
  update epc_leads set status = 'quoted', follow_up_at = null
   where id = new.lead_id and business_id = v_biz and status <> 'won'
     and (status <> 'quoted' or follow_up_at is not null);
  return null;
end $$;
drop trigger if exists trg_epc_lead_quoted on public.customer_quotations;
create trigger trg_epc_lead_quoted after insert or update of lead_id on public.customer_quotations
  for each row execute function epc_lead_quoted();
drop trigger if exists trg_epc_lead_quoted on public.epc_quotes;
create trigger trg_epc_lead_quoted after insert or update of lead_id on public.epc_quotes
  for each row execute function epc_lead_quoted();

-- ── 6. A flow v3 Simple quotation shows in Quotations ───────────────────────────────
-- Its customer_quotations row (epc_quote_id) carries what the quotation has, in the
-- gozerobils form's keys, so its PCR and agreement start from it; a later save of the
-- quotation updates those keys and leaves the rest of the row alone. Keys the quotation
-- has no value for are left out. A quotation with no row yet (made before 0164) gets it
-- on its next save, dated when the quotation was made (the data script saves them all).
create or replace function epc_quote_to_customer_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c jsonb := coalesce(new.payload -> 'customer', '{}'::jsonb);   -- QuoteDoc.customer (lib/quote-calc.ts)
  v_data jsonb;
  v_row uuid;
begin
  v_data := jsonb_strip_nulls(jsonb_build_object(
    'customer_name',  nullif(btrim(new.customer_name), ''),
    'contact',        nullif(right(regexp_replace(coalesce(new.customer_mobile, ''), '\D', '', 'g'), 10), ''),
    'email',          nullif(btrim(c ->> 'email'), ''),
    'city',           nullif(btrim(c ->> 'city'), ''),
    'address',        nullif(btrim(c ->> 'billing'), ''),
    'pincode',        nullif(btrim(c ->> 'pincode'), ''),
    'state',          nullif(btrim(c ->> 'state'), ''),
    'k_number',       nullif(btrim(c ->> 'k_number'), ''),
    'kw',             trim_scale(nullif(new.kw, 0))::text,
    'price',          nullif(round(new.total), 0)::text,      -- the GST-included total, digits only
    'quote_no',       nullif(new.quote_no, ''),
    'quote_template', 'simple'));
  if tg_op = 'UPDATE' then
    update customer_quotations
       set data = data || v_data, lead_id = coalesce(lead_id, new.lead_id)
     where epc_quote_id = new.id and epc_business_id = new.business_id;
    if found then return null; end if;
  end if;
  insert into customer_quotations (epc_business_id, epc_quote_id, lead_id, created_by_member, data, created_at)
  values (new.business_id, new.id, new.lead_id, new.created_by_member, v_data, new.created_at)
  returning id into v_row;
  -- stamp_epc_member keeps a given maker only for a caller who sees everyone's work
  update customer_quotations set created_by_member = new.created_by_member
   where id = v_row and created_by_member is distinct from new.created_by_member;
  return null;
end $$;
drop trigger if exists trg_epc_quote_to_customer_row on public.epc_quotes;
create trigger trg_epc_quote_to_customer_row
  after insert or update of customer_name, customer_mobile, kw, total, quote_no, payload, lead_id on public.epc_quotes
  for each row when (new.kind = 'standard' and epc_flow_v3(new.business_id))
  execute function epc_quote_to_customer_row();

-- ── 7. Projects: the Design stage, its link, the quotation, photo kinds ─────────────
alter table public.epc_projects drop constraint if exists epc_projects_stage_check;
alter table public.epc_projects add constraint epc_projects_stage_check
  check (stage in ('quote_won', 'site_survey', 'loan_in_process', 'design', 'material_dispatched',
                   'installation_done', 'net_metering_applied', 'commissioned', 'closed'));
alter table public.epc_projects
  add column if not exists design_url            text,
  add column if not exists customer_quotation_id uuid references public.customer_quotations(id) on delete set null;
create unique index if not exists epc_projects_customer_quotation_uidx
  on public.epc_projects (customer_quotation_id) where customer_quotation_id is not null;

-- 0128's photo append, with the photo's kind (none = a site photo). Invoker rights, as before.
drop function if exists epc_project_add_photo(uuid, text);
create or replace function epc_project_add_photo(p_project uuid, p_path text, p_kind text default null) returns jsonb
language sql security invoker set search_path = public as $$
  update epc_projects
     set photos = photos || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('path', p_path, 'at', now(), 'kind', p_kind)))
   where id = p_project returning photos;
$$;
grant execute on function epc_project_add_photo(uuid, text, text) to authenticated;

-- Has a project's photos one of this kind? (A photo saved without a kind is a site photo.)
create or replace function epc_project_has_photo(p_photos jsonb, p_kind text) returns boolean
language sql immutable set search_path = public as $$
  select exists (select 1 from jsonb_array_elements(coalesce(p_photos, '[]'::jsonb)) x
                  where coalesce(x ->> 'kind', 'site') = p_kind)
$$;

-- ── 8. The project rules ─────────────────────────────────────────────────────────────
-- 0161's, and the quotation link (customer_quotation_id) is the database's alone
-- (epc_customer_quotation_project): a write from the portal keeps what the row has (a new
-- project: none), for every company. Flow v3, for writes from the portal: a new project starts at Site survey;
-- a move goes to the next stage only (a row at an old stage, Loan in process or Closed,
-- moves into the ladder); a stage is left only with its uploads:
--   site_survey           a site photo                                  needs_site_photo
--   design                the design PDF (category 'design') + link     needs_design
--   installation_done     the inverter and the panel photos             needs_install_photos
--   net_metering_applied  the commissioning document + the meter photo  needs_commissioning
-- System writes (definer functions: loans, proposals, the 3 documents; migrations; the SQL
-- editor) are free of the ladder. Other companies: as before, and never 'design'.
create or replace function epc_projects_rules() returns trigger
language plpgsql set search_path = public as $$
declare
  ord text[] := array['quote_won', 'site_survey', 'loan_in_process', 'material_dispatched',
                      'installation_done', 'net_metering_applied', 'commissioned', 'closed'];
  v3_ord text[] := array['site_survey', 'quote_won', 'design', 'material_dispatched',
                         'installation_done', 'net_metering_applied', 'commissioned'];
  v_from integer;
  v_to integer;
begin
  if current_user in ('authenticated', 'anon') then
    new.customer_quotation_id := case when tg_op = 'UPDATE' then old.customer_quotation_id end;
  end if;
  if tg_op = 'UPDATE' and epc_member_role() = 'SITE'
     and (new.business_id, new.lead_id, new.application_id, new.customer_name, new.mobile, new.city, new.kw,
          new.payment_mode, new.insurance_application_id, new.site_member_id, new.created_by_member, new.k_number, new.discom)
         is distinct from
         (old.business_id, old.lead_id, old.application_id, old.customer_name, old.mobile, old.city, old.kw,
          old.payment_mode, old.insurance_application_id, old.site_member_id, old.created_by_member, old.k_number, old.discom) then
    raise exception 'site_staff_limit' using errcode = '42501';
  end if;
  if epc_flow_v3(new.business_id) then
    if current_user in ('authenticated', 'anon') then
      if tg_op = 'INSERT' then
        new.stage := 'site_survey';
      elsif new.stage is distinct from old.stage then
        v_from := array_position(v3_ord, old.stage);
        v_to := array_position(v3_ord, new.stage);
        if v_to is null or v_to <> coalesce(v_from + 1, v_to) then
          raise exception 'stage_order';
        end if;
        if old.stage = 'site_survey' and not epc_project_has_photo(new.photos, 'site') then
          raise exception 'needs_site_photo';
        elsif old.stage = 'design'
              and (coalesce(btrim(new.design_url), '') = ''
                   or not exists (select 1 from epc_project_documents d where d.project_id = new.id and d.category = 'design')) then
          raise exception 'needs_design';
        elsif old.stage = 'installation_done'
              and not (epc_project_has_photo(new.photos, 'inverter') and epc_project_has_photo(new.photos, 'panel')) then
          raise exception 'needs_install_photos';
        elsif old.stage = 'net_metering_applied'
              and not (epc_project_has_photo(new.photos, 'meter')
                       and exists (select 1 from epc_project_documents d where d.project_id = new.id and d.category = 'commissioning')) then
          raise exception 'needs_commissioning';
        end if;
      end if;
    end if;
  else
    if new.stage = 'loan_in_process' and new.payment_mode = 'cash' then
      raise exception 'loan_stage_cash';
    end if;
    if tg_op = 'INSERT' or new.stage is distinct from old.stage then
      if array_position(ord, new.stage) is null then
        raise exception 'stage_order';
      end if;
      if array_position(ord, new.stage) >= array_position(ord, 'installation_done')
         and jsonb_array_length(new.photos) < 2 then
        raise exception 'two_photos_needed';
      end if;
    end if;
  end if;
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    new.stage_at := now();
    new.history := coalesce(case when tg_op = 'UPDATE' then old.history end, '[]'::jsonb)
      || jsonb_build_array(jsonb_build_object('stage', new.stage, 'at', now(), 'by', epc_member_id()));
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ── 9. All 3 documents made → the customer's project ────────────────────────────────
-- Once a flow v3 quotation has its PCR and its agreement (either order), the customer
-- goes to Projects, once: the company's project with the same mobile that has no
-- quotation yet is linked (its blank K No., kW, city and lead filled in); else a new
-- project at Site survey, with the quotation's price as its cost. Belongs to whoever made
-- the quotation, whoever saves the last document (Projects tick or not).
create or replace function epc_customer_quotation_project() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d jsonb := new.data;
  v_mobile text := right(regexp_replace(coalesce(d ->> 'contact', ''), '\D', '', 'g'), 10);
  v_city text := nullif(btrim(d ->> 'city'), '');
  v_k text := nullif(btrim(d ->> 'k_number'), '');
  v_kw numeric := nullif(substring(d ->> 'kw' from '^\s*([0-9]+(?:\.[0-9]+)?)')::numeric, 0);   -- "3+" → 3
  v_lead uuid;
  v_project uuid;
begin
  if exists (select 1 from epc_projects p where p.customer_quotation_id = new.id and p.business_id = new.epc_business_id) then
    return null;
  end if;
  select l.id into v_lead from epc_leads l where l.id = new.lead_id and l.business_id = new.epc_business_id;
  if length(v_mobile) = 10 then
    select p.id into v_project from epc_projects p
     where p.business_id = new.epc_business_id and p.customer_quotation_id is null
       and right(regexp_replace(coalesce(p.mobile, ''), '\D', '', 'g'), 10) = v_mobile
     order by p.created_at desc limit 1;
  end if;
  if v_project is not null then
    update epc_projects
       set customer_quotation_id = new.id,
           k_number = coalesce(nullif(btrim(k_number), ''), v_k),
           kw       = coalesce(kw, v_kw),
           city     = coalesce(nullif(btrim(city), ''), v_city),
           lead_id  = coalesce(lead_id, v_lead)
     where id = v_project;
    return null;
  end if;
  insert into epc_projects (business_id, customer_name, mobile, city, k_number, kw, payment_mode, stage,
                            lead_id, customer_quotation_id, created_by_member)
  values (new.epc_business_id, nullif(btrim(d ->> 'customer_name'), ''), nullif(btrim(d ->> 'contact'), ''), v_city, v_k, v_kw,
          case when d ->> 'payment_mode' in ('part_loan', 'loan', 'cash') then d ->> 'payment_mode'
               when d ->> 'payment_mode' = 'Financing' then 'loan'
               else 'cash' end,                            -- 'Direct' and anything else
          'site_survey', v_lead, new.id, new.created_by_member)
  returning id into v_project;
  -- stamp_epc_member keeps a given maker only for a caller who sees everyone's work
  update epc_projects set created_by_member = new.created_by_member
   where id = v_project and created_by_member is distinct from new.created_by_member;
  insert into epc_project_finance (project_id, business_id, project_cost)
  values (v_project, new.epc_business_id,
          -- the form's price, digits only ("1,75,000" → 175000), as epc_dashboard's customer_apps
          case when regexp_replace(coalesce(d ->> 'price', ''), '[^0-9.]', '', 'g') ~ '^[0-9]+(\.[0-9]+)?$'
               then regexp_replace(d ->> 'price', '[^0-9.]', '', 'g')::numeric end);
  return null;
end $$;
drop trigger if exists trg_epc_customer_quotation_project on public.customer_quotations;
create trigger trg_epc_customer_quotation_project after update of pcr_at, agreement_at on public.customer_quotations
  for each row when (new.pcr_at is not null and new.agreement_at is not null and epc_flow_v3(new.epc_business_id))
  execute function epc_customer_quotation_project();

-- ── 10. Invoices ─────────────────────────────────────────────────────────────────────
-- 0145's, word for word except: a flow v3 company invoices its project at any stage
-- (other companies: from Installation done on, as before).
create or replace function epc_invoices_issue() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ord text[] := array['quote_won', 'site_survey', 'loan_in_process', 'material_dispatched',
                      'installation_done', 'net_metering_applied', 'commissioned', 'closed'];
  v_stage text;
  v_prefix text;
  v_n integer;
  y integer := extract(year from new.invoice_date)::int;
begin
  if not epc_has_feature(new.business_id, 'invoices') then raise exception 'invoices_locked'; end if;
  if new.project_id is not null then
    select stage into v_stage from epc_projects where id = new.project_id and business_id = new.business_id;
    if v_stage is null
       or (not epc_flow_v3(new.business_id)
           and array_position(ord, v_stage) < array_position(ord, 'installation_done')) then
      raise exception 'install_first';
    end if;
  end if;
  if new.quote_id is not null and not exists (
       select 1 from epc_quotes q where q.id = new.quote_id and q.business_id = new.business_id) then
    raise exception 'quote_not_found';
  end if;
  if new.replaces_id is not null and not exists (
       select 1 from epc_invoices i where i.id = new.replaces_id and i.business_id = new.business_id
         and i.project_id is not distinct from new.project_id and i.status = 'cancelled') then
    raise exception 'replace_cancelled_only';
  end if;
  new.status := 'issued'; new.cancelled_at := null; new.cancel_reason := null;
  if extract(month from new.invoice_date) < 4 then y := y - 1; end if;
  new.fy := y || '-' || lpad(((y + 1) % 100)::text, 2, '0');
  insert into epc_org_profile (business_id) values (new.business_id) on conflict (business_id) do nothing;
  select invoice_prefix into v_prefix from epc_org_profile where business_id = new.business_id;
  insert into epc_invoice_series (business_id, fy, next_no) values (new.business_id, new.fy, 2)
    on conflict (business_id, fy) do update set next_no = epc_invoice_series.next_no + 1
    returning next_no - 1 into v_n;
  new.invoice_no := coalesce(v_prefix, '') || new.fy || '/' || lpad(v_n::text, 3, '0');
  return new;
end $$;

-- ── 11. A project for every filed loan ──────────────────────────────────────────────
-- 0162's, word for word except: a flow v3 company's loan project starts at Quote won
-- (its ladder has no Loan in process).
create or replace function epc_projects_from_loans(p_business uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer := 0;
  a record;
  v_project uuid;
  v_own uuid;   -- an own-only caller: only its loans
begin
  if not (nullif(auth.jwt() ->> 'business_type', '') = 'admin'
          or p_business = nullif(auth.jwt() ->> 'business_id', '')::uuid
          or auth.jwt() is null) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if auth.jwt() is not null and coalesce(auth.jwt() ->> 'business_type', '') <> 'admin' then
    if coalesce(epc_member_role(), '') not in ('OWNER', 'ADMIN', 'SALES') then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    if not epc_sees_all() then v_own := epc_member_id(); end if;
  end if;
  for a in
    select x.* from epc_applications x
     where x.epc_business_id = p_business and x.submitted_at is not null and x.status <> 'rejected'
       and x.aborted_at is null
       and (v_own is null or x.created_by_member = v_own)
       and not exists (select 1 from epc_projects p where p.application_id = x.id)
  loop
    insert into epc_projects (business_id, application_id, customer_name, mobile, city, kw, payment_mode, stage, created_by_member, created_at)
    values (p_business, a.id, coalesce(nullif(a.borrower_name, ''), nullif(a.aadhaar_name, ''), 'Customer'), a.borrower_mobile, a.install_city,
            case when lower(coalesce(a.project_size_unit, 'kw')) = 'mw' then a.project_size * 1000 else a.project_size end,
            'loan',
            case when a.first_disbursement_amount is not null then 'material_dispatched'
                 when epc_flow_v3(p_business) then 'quote_won' else 'loan_in_process' end,
            a.created_by_member, a.submitted_at)
    returning id into v_project;
    if a.created_by_member is null then   -- the owner login's loan → the owner's project
      update epc_projects set created_by_member = null where id = v_project;
    end if;
    insert into epc_project_finance (project_id, business_id, project_cost) values (v_project, p_business, a.total_project_cost);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function epc_projects_from_loans(uuid) from public;
grant execute on function epc_projects_from_loans(uuid) to authenticated;

-- ── 12. Dashboard and Business Insights ─────────────────────────────────────────────
-- 0162's, word for word except the leads' 'follow_up': the dashboard's pipeline counts it
-- as contacted and on its own (follow_up); Insights counts it in status, the pipeline
-- value and the follow-ups due. And the dashboard's 'stuck' projects on flow v3: not a
-- Commissioned one (the end of its ladder) nor a loan's at Quote won (it waits on the
-- lender, as at Loan in process); Design gets its name.
create or replace function public.epc_dashboard(p_from date default null, p_to date default null)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
with
ctx as (
  select (now() at time zone 'Asia/Kolkata')::date as today,
         nullif(auth.jwt() ->> 'business_id', '')::uuid as biz,
         epc_member_role() as role,
         (select nullif(btrim(b.contact_name), '') from epc_business b
           where b.id = nullif(auth.jwt() ->> 'business_id', '')::uuid) as company,
         coalesce(p_from, '-infinity'::date) as d_from,
         coalesce(p_to, 'infinity'::date) as d_to,
         epc_flow_v3(nullif(auth.jwt() ->> 'business_id', '')::uuid) as v3
),
-- Projects the caller sees, their cost and everything paid on them so far.
pr as (
  select p.id, p.customer_name, p.mobile, p.kw, p.payment_mode, p.stage, p.stage_at, p.created_at,
         p.application_id, p.insurance_application_id,
         f.project_cost, f.payment_due_on,
         -- The lender's money: its tranches, or the "From lender" payments the EPC
         -- typed in if those are more — never both (the same money).
         coalesce(pay.cust, 0) + greatest(coalesce(pay.lend, 0), coalesce(lp.paid, 0)) as received,
         coalesce(pay.cust, 0) as customer_received,
         greatest(coalesce(f.project_cost, 0) - coalesce(pay.cust, 0) - greatest(coalesce(pay.lend, 0), coalesce(lp.paid, 0)), 0) as balance,
         -- What the customer still owes: the lender's share (net of its charges) is the lender's.
         greatest(coalesce(f.project_cost, 0) - coalesce(pay.cust, 0) - greatest(coalesce(pay.lend, 0), coalesce(lp.share, 0)), 0) as customer_balance,
         lp.first_amount, lp.first_date, lp.second_amount, lp.second_date,
         (p.created_at at time zone 'Asia/Kolkata')::date between ctx.d_from and ctx.d_to as in_period
    from ctx
    join epc_projects p on p.business_id = ctx.biz
    left join epc_project_finance f on f.project_id = p.id
    left join (select x.project_id,
                      sum(x.amount) filter (where x.source = 'customer') as cust,
                      sum(x.amount) filter (where x.source = 'lender') as lend
                 from epc_project_payments x, ctx
                where x.business_id = ctx.biz
                group by x.project_id) pay on pay.project_id = p.id
    left join lateral (select * from epc_project_lender(p.application_id) where p.payment_mode <> 'cash') lp on true
),
-- Leads the caller sees; a lead with no staff owner is the company's (its contact name).
ld as (
  select l.id, l.name, l.mobile, l.status, l.follow_up_at, l.owner_member_id,
         coalesce(nullif(btrim(m.name), ''), ctx.company, 'Owner') as owner,
         (l.created_at at time zone 'Asia/Kolkata')::date between ctx.d_from and ctx.d_to as in_period,
         coalesce(l.status not in ('won', 'lost') and l.follow_up_at <= ctx.today, false) as due
    from ctx
    join epc_leads l on l.business_id = ctx.biz
    left join epc_members m on m.id = l.owner_member_id
),
-- Loans the caller sees (no blank drafts, as the portal lists them) at the portal's
-- 4 stages. All time: every listed loan; a period: those submitted in it.
ln as (
  select a.id, coalesce(nullif(btrim(a.borrower_name), ''), nullif(btrim(a.aadhaar_name), ''), 'Customer') as name,
         a.submitted_at, a.attention_status, a.attention_raised_at, a.insurance_application_id,
         a.sanctioned_amount, a.first_disbursement_amount, a.second_disbursement_amount,
         case when a.status = 'rejected' then 'rejected'
              when a.status in ('approved', 'sent_to_nbfc', 'disbursed') then 'approved'
              when a.epc_updated_at is not null then 'updated'
              else 'under_review' end as stage,
         case when p_from is null and p_to is null then true
              else coalesce((a.submitted_at at time zone 'Asia/Kolkata')::date between ctx.d_from and ctx.d_to, false) end as in_period
    from ctx
    join epc_applications a on a.epc_business_id = ctx.biz
   where not (a.status = 'draft' and a.aadhaar_front_path is null)
),
-- Issued policies ending within 30 days either side of today.
ins as (
  select i.id, coalesce(nullif(btrim(i.aadhaar_name), ''), 'Customer') as name, i.policy_to_date,
         i.policy_to_date - ctx.today as days_left
    from ctx
    join insurance_applications i on i.epc_business_id = ctx.biz
   where i.status = 'issued' and i.policy_to_date between ctx.today - 30 and ctx.today + 30
),
-- What needs the EPC today; rn spreads the 10 places over the kinds.
attn as (
  select a.kind, a.id, a.title, a.detail, a.amount, a.rank,
         row_number() over (partition by a.kind order by a.sort_at) as rn
    from (
      select 'loan' as kind, 1 as rank, ln.id, ln.name as title, 'Message from Capital Craft' as detail,
             null::numeric as amount, -extract(epoch from coalesce(ln.attention_raised_at, now())) as sort_at
        from ln
       where ln.attention_status = 'open'
      union all
      select 'payment', 2, pr.id, pr.customer_name, 'Payment due ' || to_char(pr.payment_due_on, 'DD/MM/YYYY'),
             pr.customer_balance, extract(epoch from pr.payment_due_on::timestamp)
        from pr, ctx
       where pr.payment_due_on < ctx.today and pr.customer_balance > 0
      union all
      select 'followup', 3, ld.id, ld.name, 'Follow-up due ' || to_char(ld.follow_up_at, 'DD/MM/YYYY'),
             null, extract(epoch from ld.follow_up_at::timestamp)
        from ld, ctx
       where ld.status not in ('won', 'lost') and ld.follow_up_at < ctx.today
      union all
      select 'insurance', 4, ins.id, ins.name, 'Policy ends ' || to_char(ins.policy_to_date, 'DD/MM/YYYY'),
             null, ins.days_left
        from ins
       where ins.days_left between 0 and 15
      union all
      -- Installed (or later) with no policy: neither on the project nor on its loan (0112).
      select 'not_insured', 5, pr.id, pr.customer_name, 'Not insured', null, -extract(epoch from pr.stage_at)
        from pr
        left join ln on ln.id = pr.application_id
       where pr.stage in ('installation_done', 'net_metering_applied', 'commissioned', 'closed')
         and pr.insurance_application_id is null and ln.insurance_application_id is null
      union all
      select 'stuck', 6, pr.id, pr.customer_name,
             (case pr.stage
                when 'quote_won' then 'Quote won'
                when 'site_survey' then 'Site survey'
                when 'loan_in_process' then 'Loan in process'
                when 'design' then 'Design'
                when 'material_dispatched' then 'Material dispatched'
                when 'installation_done' then 'Installation done'
                when 'net_metering_applied' then 'Net metering applied'
                when 'commissioned' then 'Commissioned'
                else pr.stage end)
               || ' · ' || floor(extract(epoch from now() - pr.stage_at) / 86400)::int || ' days',
             null, extract(epoch from pr.stage_at)
        from pr, ctx
       where pr.stage not in ('closed', 'loan_in_process') and pr.stage_at < now() - interval '7 days' -- a loan waits on the lender
         -- flow v3: Commissioned is the end, and a loan's project waits on the lender at Quote won
         and not (ctx.v3 and (pr.stage = 'commissioned' or (pr.stage = 'quote_won' and pr.application_id is not null)))
    ) a
)
select jsonb_build_object(
  'summary', (
    select jsonb_build_object(
      'project_value', coalesce(sum(pr.project_cost), 0),
      'projects',      count(*),
      'kw',            coalesce(sum(pr.kw), 0),
      'received',      (select coalesce(sum(coalesce(pp.cust, 0) + greatest(coalesce(pp.lend, 0),
                                  case when q.first_date between c.d_from and c.d_to then coalesce(q.first_amount, 0) else 0 end
                                + case when q.second_date between c.d_from and c.d_to then coalesce(q.second_amount, 0) else 0 end)), 0)
                          from ctx c
                          cross join pr q
                          left join (select x.project_id,
                                            sum(x.amount) filter (where x.source = 'customer') as cust,
                                            sum(x.amount) filter (where x.source = 'lender') as lend
                                       from epc_project_payments x, ctx c2
                                      where x.business_id = c2.biz and x.paid_on between c2.d_from and c2.d_to
                                      group by x.project_id) pp on pp.project_id = q.id),
      'pending',       coalesce(sum(pr.balance), 0))
      from pr where pr.in_period),
  'split', (
    select jsonb_build_object(
      'cash',      jsonb_build_object('count', count(*) filter (where pr.payment_mode = 'cash'),
                                      'value', coalesce(sum(pr.project_cost) filter (where pr.payment_mode = 'cash'), 0)),
      'loan',      jsonb_build_object('count', count(*) filter (where pr.payment_mode = 'loan'),
                                      'value', coalesce(sum(pr.project_cost) filter (where pr.payment_mode = 'loan'), 0)),
      'part_loan', jsonb_build_object('count', count(*) filter (where pr.payment_mode = 'part_loan'),
                                      'value', coalesce(sum(pr.project_cost) filter (where pr.payment_mode = 'part_loan'), 0)))
      from pr where pr.in_period),
  'pipeline', (
    select jsonb_build_object(
      'leads',     count(*),
      'contacted', count(*) filter (where ld.status in ('contacted', 'follow_up', 'quoted', 'won')),
      'follow_up', count(*) filter (where ld.status = 'follow_up'),
      'quoted',    count(*) filter (where ld.status in ('quoted', 'won')),
      'won',       count(*) filter (where ld.status = 'won'))
      from ld where ld.in_period)
    || (
    select jsonb_build_object(
      'loans_filed',    count(*),
      'approved',       count(*) filter (where ln.stage = 'approved'),
      'first_tranche',  count(*) filter (where ln.stage = 'approved' and ln.first_disbursement_amount is not null),
      'second_pending', count(*) filter (where ln.stage = 'approved' and ln.first_disbursement_amount is not null
                                                and ln.second_disbursement_amount is null))
      from ln where ln.submitted_at is not null and ln.in_period),
  'attention', coalesce((
    select jsonb_agg(jsonb_build_object('kind', t.kind, 'id', t.id, 'title', t.title, 'detail', t.detail, 'amount', t.amount)
                     order by t.rn, t.rank)
      from (select * from attn order by attn.rn, attn.rank limit 10) t), '[]'::jsonb),
  'followups_today', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'mobile', t.mobile, 'follow_up_at', t.follow_up_at, 'owner', t.owner)
                     order by t.follow_up_at, t.name)
      from (select * from ld where ld.due order by ld.follow_up_at, ld.name limit 20) t), '[]'::jsonb),
  'lead_owners', case when (select ctx.role from ctx) <> 'SITE' and epc_sees_all() then coalesce((
    select jsonb_agg(jsonb_build_object('member_id', o.member_id, 'name', o.name, 'leads', o.leads, 'won', o.won, 'due', o.due)
                     order by o.leads desc, o.due desc, o.name)
      from (select ld.owner_member_id as member_id, min(ld.owner) as name,
                   count(*) filter (where ld.in_period) as leads,
                   count(*) filter (where ld.in_period and ld.status = 'won') as won,
                   count(*) filter (where ld.due) as due
              from ld group by ld.owner_member_id) o
     where o.leads > 0 or o.due > 0), '[]'::jsonb) else '[]'::jsonb end,
  'payments_due', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'customer', t.customer_name, 'mobile', t.mobile, 'cost', t.project_cost,
                                        'received', t.customer_received, 'balance', t.customer_balance, 'due_on', t.payment_due_on)
                     order by t.payment_due_on desc nulls last, t.created_at desc)
      from (select * from pr where pr.customer_balance > 0
             order by pr.payment_due_on desc nulls last, pr.created_at desc limit 50) t), '[]'::jsonb),
  'loans', (
    select jsonb_build_object(
      'under_review', count(*) filter (where ln.stage = 'under_review'),
      'updated',      count(*) filter (where ln.stage = 'updated'),
      'approved',     count(*) filter (where ln.stage = 'approved'),
      'rejected',     count(*) filter (where ln.stage = 'rejected'),
      'sanctioned',   coalesce(sum(ln.sanctioned_amount), 0),
      'disbursed',    coalesce(sum(coalesce(ln.first_disbursement_amount, 0) + coalesce(ln.second_disbursement_amount, 0)), 0))
      from ln where ln.in_period),
  -- Customer applications (0102 — the gozerobils builder, Sustera): quotations made,
  -- PCRs and agreements, each counted (and its price summed) on its own date in the period.
  'customer_apps', (
    select jsonb_build_object(
      'quotations',       count(*) filter (where c.made_on between ctx.d_from and ctx.d_to),
      'quotations_value', coalesce(sum(c.price) filter (where c.made_on between ctx.d_from and ctx.d_to), 0),
      'pcr',              count(*) filter (where c.pcr_on between ctx.d_from and ctx.d_to),
      'pcr_value',        coalesce(sum(c.price) filter (where c.pcr_on between ctx.d_from and ctx.d_to), 0),
      'agreements',       count(*) filter (where c.agreement_on between ctx.d_from and ctx.d_to),
      'agreements_value', coalesce(sum(c.price) filter (where c.agreement_on between ctx.d_from and ctx.d_to), 0))
      from ctx
      join (select q.epc_business_id,
                   (q.created_at at time zone 'Asia/Kolkata')::date as made_on,
                   (q.pcr_at at time zone 'Asia/Kolkata')::date as pcr_on,
                   (q.agreement_at at time zone 'Asia/Kolkata')::date as agreement_on,
                   -- the form's price, digits only ("1,75,000" → 175000); anything else counts 0
                   case when regexp_replace(coalesce(q.data ->> 'price', ''), '[^0-9.]', '', 'g') ~ '^[0-9]+(\.[0-9]+)?$'
                        then regexp_replace(q.data ->> 'price', '[^0-9.]', '', 'g')::numeric end as price
              from customer_quotations q) c on c.epc_business_id = ctx.biz),
  'insurance_due', coalesce((
    select jsonb_agg(jsonb_build_object('id', ins.id, 'name', ins.name, 'policy_to_date', ins.policy_to_date, 'days_left', ins.days_left)
                     order by ins.policy_to_date)
      from ins), '[]'::jsonb)
);
$$;

revoke all on function public.epc_dashboard(date, date) from public;
grant execute on function public.epc_dashboard(date, date) to authenticated;

create or replace function public.epc_insights(p_months int default 12) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_biz    uuid := nullif(auth.jwt() ->> 'business_id', '')::uuid;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_month  date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
  v_since  date;   -- rows from this day (IST) are counted
  v_from   date;   -- the monthly series' first month
  v_leads jsonb; v_quotes jsonb; v_projects jsonb; v_invoices jsonb; v_loans jsonb;
begin
  if v_biz is null or coalesce(auth.jwt() ->> 'business_type', '') = 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not epc_all_free()
     and coalesce((select s.plan from epc_subscriptions s where s.business_id = v_biz), 'pro') <> 'ultra' then
    raise exception 'plan_locked' using errcode = '42501';
  end if;
  -- Business Insights is a ticked feature (0162); Site staff have none.
  if not epc_has_module('insights') or epc_member_role() = 'SITE' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_months is not null then
    v_since := (v_month - make_interval(months => greatest(least(p_months, 60), 1) - 1))::date;
    v_from := v_since;
  else
    v_since := date '1900-01-01';
    select date_trunc('month', coalesce(min(d), v_today))::date into v_from from (
      select min((created_at at time zone 'Asia/Kolkata')::date) d from epc_leads where business_id = v_biz
      union all select min(quote_date) from epc_quotes where business_id = v_biz
      union all select min((created_at at time zone 'Asia/Kolkata')::date) from epc_projects where business_id = v_biz
      union all select min((created_at at time zone 'Asia/Kolkata')::date) from epc_applications
                 where epc_business_id = v_biz and status::text <> 'draft') x;
    v_from := greatest(v_from, (v_month - interval '23 months')::date);
  end if;

  -- ── Leads ──────────────────────────────────────────────────────────────────
  with l as (
    select x.*, (x.created_at at time zone 'Asia/Kolkata')::date d
      from epc_leads x where x.business_id = v_biz and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',      count(*),
    'status',     jsonb_build_object(
                    'new',       count(*) filter (where status = 'new'),
                    'contacted', count(*) filter (where status = 'contacted'),
                    'follow_up', count(*) filter (where status = 'follow_up'),
                    'quoted',    count(*) filter (where status = 'quoted'),
                    'won',       count(*) filter (where status = 'won'),
                    'lost',      count(*) filter (where status = 'lost')),
    'pipeline_value', coalesce(sum(project_cost) filter (where status in ('new', 'contacted', 'follow_up', 'quoted')), 0),
    'won_value',      coalesce(sum(project_cost) filter (where status = 'won'), 0),
    'won_kw',         coalesce(sum(kw) filter (where status = 'won'), 0),
    'followups_due',  (select count(*) from epc_leads f
                        where f.business_id = v_biz and f.status in ('new', 'contacted', 'follow_up', 'quoted') and f.follow_up_at <= v_today),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'won', w) order by t desc), '[]'::jsonb)
                    from (select coalesce(source, 'none') k, count(*) t, count(*) filter (where status = 'won') w from l group by 1) s),
    'by_owner',  (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'won', w) order by t desc), '[]'::jsonb)
                    from (select m.name k, count(*) t, count(*) filter (where l.status = 'won') w
                            from l left join epc_members m on m.id = l.owner_member_id group by 1) s),
    'by_city',   (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'won', w) order by t desc, k), '[]'::jsonb)
                    from (select initcap(btrim(city)) k, count(*) t, count(*) filter (where status = 'won') w
                            from l where coalesce(btrim(city), '') <> '' group by 1 order by 2 desc, 1 limit 8) s),
    'monthly',   (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0), 'won', coalesce(w, 0)) order by ms.m), '[]'::jsonb)
                    from ms left join (select date_trunc('month', d)::date m, count(*) t, count(*) filter (where status = 'won') w
                                         from l group by 1) x on x.m = ms.m)
  ) into v_leads from l;

  -- ── Quotations ─────────────────────────────────────────────────────────────
  with q as (
    select x.* from epc_quotes x where x.business_id = v_biz and x.quote_date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',  count(*),
    'status', jsonb_build_object(
                'draft',    count(*) filter (where status = 'draft'),
                'sent',     count(*) filter (where status = 'sent'),
                'accepted', count(*) filter (where status = 'accepted'),
                'declined', count(*) filter (where status = 'declined')),
    'value',          coalesce(sum(total), 0),
    'accepted_value', coalesce(sum(total) filter (where status = 'accepted'), 0),
    'kw',             coalesce(sum(kw), 0),
    'accepted_kw',    coalesce(sum(kw) filter (where status = 'accepted'), 0),
    'by_segment', (select coalesce(jsonb_agg(jsonb_build_object('key', segment, 'total', t, 'value', v, 'kw', k, 'accepted', a) order by segment desc), '[]'::jsonb)
                     from (select segment, count(*) t, coalesce(sum(total), 0) v, coalesce(sum(kw), 0) k,
                                  count(*) filter (where status = 'accepted') a from q group by 1) s),
    'by_size',    jsonb_build_object(
                    'upto3',   count(*) filter (where kw <= 3),
                    'to5',     count(*) filter (where kw > 3 and kw <= 5),
                    'to10',    count(*) filter (where kw > 5 and kw <= 10),
                    'to50',    count(*) filter (where kw > 10 and kw <= 50),
                    'above50', count(*) filter (where kw > 50)),
    'monthly', (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0),
                                                            'value', coalesce(v, 0), 'accepted', coalesce(a, 0)) order by ms.m), '[]'::jsonb)
                  from ms left join (select date_trunc('month', quote_date)::date m, count(*) t, sum(total) v,
                                            sum(total) filter (where status = 'accepted') a from q group by 1) x on x.m = ms.m)
  ) into v_quotes from q;

  -- ── Projects + payments ────────────────────────────────────────────────────
  with p as (
    select x.id, x.stage, x.payment_mode, x.kw, (x.created_at at time zone 'Asia/Kolkata')::date d,
           f.project_cost, f.payment_due_on,
           coalesce((select sum(y.amount) from epc_project_payments y where y.project_id = x.id), 0) paid
      from epc_projects x left join epc_project_finance f on f.project_id = x.id
     where x.business_id = v_biz and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',       count(*),
    'kw',          coalesce(sum(kw), 0),
    'stages',      (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) from (select stage, count(*) n from p group by 1) s),
    'modes',       (select coalesce(jsonb_object_agg(payment_mode, n), '{}'::jsonb) from (select payment_mode, count(*) n from p group by 1) s),
    'value',       coalesce(sum(project_cost), 0),
    'received',    coalesce(sum(paid), 0),
    'outstanding', coalesce(sum(greatest(coalesce(project_cost, 0) - paid, 0)), 0),
    'overdue_n',      count(*) filter (where payment_due_on < v_today and coalesce(project_cost, 0) > paid),
    'overdue_amount', coalesce(sum(greatest(coalesce(project_cost, 0) - paid, 0)) filter (where payment_due_on < v_today), 0),
    'by_source',   (select coalesce(jsonb_object_agg(source, amt), '{}'::jsonb)
                      from (select y.source, sum(y.amount) amt from epc_project_payments y join p on p.id = y.project_id group by 1) s),
    'monthly',     (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0), 'kw', coalesce(k, 0),
                                                              'received', coalesce(r, 0)) order by ms.m), '[]'::jsonb)
                      from ms
                      left join (select date_trunc('month', d)::date m, count(*) t, sum(kw) k from p group by 1) x on x.m = ms.m
                      left join (select date_trunc('month', y.paid_on)::date m, sum(y.amount) r
                                   from epc_project_payments y where y.business_id = v_biz and y.paid_on >= v_from group by 1) z on z.m = ms.m)
  ) into v_projects from p;

  -- ── Invoices (issued) ──────────────────────────────────────────────────────
  with i as (
    select x.* from epc_invoices x where x.business_id = v_biz and x.status = 'issued' and x.invoice_date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',   count(*),
    'value',   coalesce(sum(total), 0),
    'gst',     coalesce(sum(cgst + sgst + igst), 0),
    'monthly', (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'value', coalesce(v, 0)) order by ms.m), '[]'::jsonb)
                  from ms left join (select date_trunc('month', invoice_date)::date m, sum(total) v from i group by 1) x on x.m = ms.m)
  ) into v_invoices from i;

  -- ── Loans (sent applications; drafts counted apart) ────────────────────────
  with a as (
    select x.status::text st, x.approved_lender, x.sanctioned_amount, x.total_project_cost,
           coalesce(x.loan_amount_required, x.loan_amount) applied,
           coalesce(x.first_disbursement_amount, 0) + coalesce(x.second_disbursement_amount, 0) disbursed,
           x.approved_at, coalesce(x.submitted_at, x.created_at) sent_at,
           (x.created_at at time zone 'Asia/Kolkata')::date d
      from epc_applications x
     where x.epc_business_id = v_biz and x.status::text <> 'draft' and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since
  ), g as (
    select a.*, case when st in ('approved', 'rfd', 'sent_to_nbfc', 'disbursed') then 'approved'
                     when st = 'rejected' then 'rejected' else 'review' end grp from a
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',        count(*),
    'drafts',       (select count(*) from epc_applications x where x.epc_business_id = v_biz and x.status::text = 'draft'
                        and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since),
    'review',       count(*) filter (where grp = 'review'),
    'approved',     count(*) filter (where grp = 'approved'),
    'rejected',     count(*) filter (where grp = 'rejected'),
    'disbursed_n',  count(*) filter (where disbursed > 0),
    'project_cost', coalesce(sum(total_project_cost), 0),
    'applied',      coalesce(sum(applied), 0),
    'sanctioned',   coalesce(sum(sanctioned_amount) filter (where grp = 'approved'), 0),
    'disbursed',    coalesce(sum(disbursed), 0),
    'tat_days',     round(avg(extract(epoch from approved_at - sent_at) / 86400) filter (where grp = 'approved' and approved_at > sent_at), 1),
    'by_lender',    (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'sanctioned', s) order by t desc), '[]'::jsonb)
                       from (select approved_lender k, count(*) t, coalesce(sum(sanctioned_amount), 0) s
                               from g where grp = 'approved' and approved_lender is not null group by 1) s),
    'monthly',      (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0), 'approved', coalesce(ap, 0)) order by ms.m), '[]'::jsonb)
                       from ms left join (select date_trunc('month', d)::date m, count(*) t, count(*) filter (where grp = 'approved') ap
                                            from g group by 1) x on x.m = ms.m)
  ) into v_loans from g;

  return jsonb_build_object(
    'since', case when p_months is null then null else to_char(v_since, 'YYYY-MM-DD') end,
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'leads', v_leads, 'quotes', v_quotes, 'projects', v_projects, 'invoices', v_invoices, 'loans', v_loans);
end $$;
revoke execute on function public.epc_insights(int) from public, anon;
grant execute on function public.epc_insights(int) to authenticated;

-- ── 13. The gozerobils.com enquiries in Sustera's Leads (Meta) ──────────────────────
-- Each enquiry saved by gozerobils_save_lead (0123) is mirrored into the Leads of the
-- company holding the gozerobils builder (none, e.g. the TEST database: nothing) as a new
-- Meta lead with no owner; a re-sent enquiry updates its name, mobile, city and details.
-- Never fails the website's save. CC's own gozerobils page keeps its rows as they are.
create or replace function gozerobils_lead_to_epc() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid;
  v_name text := coalesce(new.name, 'Customer');
  v_meta jsonb;
begin
  begin
    select t.epc_business_id into v_biz from epc_quotation_templates t
     where t.storage_path = 'bundled:sarvatra' order by t.created_at limit 1;
    if v_biz is null then return null; end if;
    v_meta := nullif(jsonb_strip_nulls(jsonb_build_object('pincode', new.pincode, 'state', new.state,
                'monthly_bill', new.monthly_bill, 'looking_for', new.looking_for, 'timeline', new.timeline)), '{}'::jsonb);
    if tg_op = 'INSERT' then
      insert into epc_leads (business_id, source, status, name, mobile, city, meta, gzb_lead_id, created_at)
      values (v_biz, 'meta', 'new', v_name, new.mobile, new.city, v_meta, new.id, new.created_at)
      on conflict (gzb_lead_id) do nothing;
    else
      update epc_leads l set name = v_name, mobile = new.mobile, city = new.city, meta = v_meta
       where l.gzb_lead_id = new.id and l.business_id = v_biz
         and (l.name, l.mobile, l.city, l.meta) is distinct from (v_name, new.mobile, new.city, v_meta);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists trg_gozerobils_lead_to_epc on public.gozerobils_leads;
create trigger trg_gozerobils_lead_to_epc
  after insert or update of name, mobile, city, pincode, state, monthly_bill, looking_for, timeline on public.gozerobils_leads
  for each row execute function gozerobils_lead_to_epc();

-- ── Check after running (SQL editor) ───────────────────────────────────────────────────
-- 1. The three checks:
--    select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint
--     where conname in ('epc_leads_status_check', 'epc_leads_source_check', 'epc_projects_stage_check');
-- 2. Flow v3 companies (Sustera on PROD):
--    select epc_business_id, epc_flow_v3(epc_business_id) from epc_quotation_templates where storage_path = 'bundled:sarvatra';
-- 3. One photo function, three arguments:
--    select oid::regprocedure from pg_proc where proname = 'epc_project_add_photo';
-- 4. The new triggers:
--    select tgrelid::regclass, tgname from pg_trigger
--     where tgname in ('trg_epc_lead_quoted', 'trg_epc_quote_to_customer_row', 'trg_customer_quotation_links',
--                      'trg_epc_customer_quotation_project', 'trg_gozerobils_lead_to_epc');
