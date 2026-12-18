-- 0162 · Team Members: feature ticks, "everyone's work / only their own", and more
-- than one CEO and Manager (the user, 18/12/2026). In the Partner Portal the CEO
-- adds the team; for each person they tick the features the person can use
-- ("Select all" ticks everything) and choose whether the person sees everyone's
-- work or only their own — two own-only people never see each other's work.
--
--   member_role 'CEO'   new: the owner's powers everywhere (every feature, everyone's
--                       work, the whole team incl. other CEOs / Managers, business
--                       profile / KYC). epc_member_role() answers 'OWNER' for a CEO,
--                       so every existing owner rule covers CEOs.
--   ADMIN (Manager)     runs the team (Sales / Viewer / Site staff only) and the
--                       settings; features as ticked; whose work per the switch.
--   SALES / VIEWER      features as ticked; whose work per the switch (Viewer reads only).
--   SITE                only the projects given to them (site_member_id), as before.
--   modules             the ticks: leads, quotes, projects, invoices, loans, documents
--                       (Document pending), insurance, emi, insights. A CEO has all.
--                       (documents and emi have no rows of their own: the portal hides them.)
--   sees_all            true = everyone's work, false = only their own; a CEO always true.
--   epc_sees_all()      the caller's switch, read live (owner / CEO / CC: true).
--
-- "Own" = epc_leads.owner_member_id; created_by_member on quotations, projects,
-- invoices without a project, loans and insurance. A project's money, payments and
-- files, proposals, loan documents and messages follow their parent row (their
-- policies read the parent under RLS).
-- Existing people keep what they had: Managers and Viewers see everyone's work,
-- Sales and Site staff their own; everyone gets the six features that had no
-- tick until now (leads, projects, invoices, Document pending, EMI, Insights).
--
-- rollback: re-run, from their latest migration, epc_member_role / epc_has_module /
--   epc_members_guard / epc_members_delete (0119), stamp_epc_member + the loan,
--   insurance and quotation policies (0120), epc_leads_defaults + the epc_leads
--   policies (0127), the epc_projects policies (0128), epc_project_documents_delete,
--   epc_invoices_cancel and epc_proposal_accept (0129), epc_projects_from_loans,
--   epc_project_lender and epc_dashboard (0139), gozerobils_leads_company_read (0141),
--   set_member_password (0142), epc_invoices_read / _insert (0145), epc_insights (0154),
--   team_epc_call_board + the person_role check (0155), the member_role check (0128);
--   then drop function epc_sees_all();
--   alter table epc_members drop constraint epc_members_modules_check, drop column sees_all,
--     alter column modules set default array['loans', 'insurance', 'quotes'];

-- ── 1. epc_members: CEO, the ticks and the switch ────────────────────────────────
alter table public.epc_members add column if not exists sees_all boolean not null default false;

alter table public.epc_members drop constraint if exists epc_members_member_role_check;
alter table public.epc_members add constraint epc_members_member_role_check
  check (member_role in ('CEO', 'ADMIN', 'SALES', 'VIEWER', 'SITE'));

-- Existing people: Managers and Viewers saw everyone's work (Sales / Site staff their
-- own); leads, projects, invoices, Document pending, EMI and Insights had no tick, so
-- everyone had them. Kept in the form's order; anything else is dropped.
update public.epc_members m
   set sees_all = m.sees_all or m.member_role in ('ADMIN', 'VIEWER'),
       modules  = array(select t.k
                          from unnest(array['leads', 'quotes', 'projects', 'invoices', 'loans',
                                            'documents', 'insurance', 'emi', 'insights']) with ordinality as t(k, i)
                         where t.k = any (m.modules || array['leads', 'projects', 'invoices', 'documents', 'emi', 'insights'])
                         order by t.i);

-- A new person: every feature until the CEO unticks some.
alter table public.epc_members alter column modules
  set default array['leads', 'quotes', 'projects', 'invoices', 'loans', 'documents', 'insurance', 'emi', 'insights']::text[];
alter table public.epc_members drop constraint if exists epc_members_modules_check;
alter table public.epc_members add constraint epc_members_modules_check
  check (modules <@ array['leads', 'quotes', 'projects', 'invoices', 'loans', 'documents', 'insurance', 'emi', 'insights']::text[]);

-- ── 2. Who is calling ─────────────────────────────────────────────────────────────
-- 0119's, with a CEO answering 'OWNER': every owner rule (KYC, managing Managers,
-- passwords, plan requests, …) covers CEOs.
create or replace function epc_member_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when nullif(auth.jwt() ->> 'business_type', '') = 'admin' then 'CC'
    when nullif(auth.jwt() ->> 'member_id', '') is null then 'OWNER'
    else (select case when m.member_role = 'CEO' then 'OWNER' else m.member_role end
            from epc_members m
           where m.id = nullif(auth.jwt() ->> 'member_id', '')::uuid
             and m.business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
             and m.active)
  end
$$;

-- Does the caller see everyone's work? The owner, a CEO and CC always; a member by
-- its switch (Site staff never: they have their projects). A switched-off member: no.
create or replace function epc_sees_all() returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when nullif(auth.jwt() ->> 'business_type', '') = 'admin' then true
    when nullif(auth.jwt() ->> 'member_id', '') is null then true
    else coalesce((select m.member_role = 'CEO' or (m.sees_all and m.member_role <> 'SITE')
                     from epc_members m
                    where m.id = nullif(auth.jwt() ->> 'member_id', '')::uuid
                      and m.business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
                      and m.active), false)
  end
$$;
grant execute on function epc_sees_all() to anon, authenticated;

-- The caller may use a feature (one of the nine ticks): the owner, a CEO and CC always.
create or replace function epc_has_module(p_module text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when nullif(auth.jwt() ->> 'business_type', '') = 'admin' then true
    when nullif(auth.jwt() ->> 'member_id', '') is null then true
    else exists (select 1 from epc_members m
                  where m.id = nullif(auth.jwt() ->> 'member_id', '')::uuid
                    and m.business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
                    and m.active and (m.member_role = 'CEO' or p_module = any (m.modules)))
  end
$$;

-- ── 3. Who did what ───────────────────────────────────────────────────────────────
-- 0120's stamp. New: someone who sees everyone's work may file a row in a colleague's
-- name (e.g. the project of a loan or a quotation goes to whoever made it): a
-- created_by_member of the row's own company is kept. Anyone else — and every
-- row without a company column (loan documents) — is stamped with the caller, as before.
create or replace function stamp_epc_member() returns trigger
language plpgsql set search_path = public as $$
declare
  epc boolean := auth.jwt() is not null and coalesce(auth.jwt() ->> 'business_type', '') <> 'admin';
  v_row jsonb;
  v_biz uuid;
begin
  if not epc then return new; end if;
  if tg_table_name in ('loan_messages', 'insurance_messages') then
    if tg_op = 'INSERT' then new.author_member_id := epc_member_id(); end if;
  elsif tg_op = 'INSERT' then
    if new.created_by_member is not null and epc_sees_all() then
      v_row := to_jsonb(new);
      v_biz := nullif(coalesce(v_row ->> 'business_id', v_row ->> 'epc_business_id'), '')::uuid;
    end if;
    if v_biz is null
       or not exists (select 1 from epc_members m where m.id = new.created_by_member and m.business_id = v_biz) then
      new.created_by_member := epc_member_id();
    end if;
  end if;
  if tg_table_name = 'epc_quotes' then new.updated_by_member := epc_member_id(); end if;
  return new;
end $$;

-- 0127's: a lead added with no owner is the adder's when they are Sales (as before) or see
-- only their own work; the owner, CEOs and Managers who see everyone's may leave it the company's.
create or replace function epc_leads_defaults() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.owner_member_id is null and epc_member_id() is not null
     and (epc_member_role() = 'SALES' or not epc_sees_all()) then
    new.owner_member_id := epc_member_id();
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ── 4. What each person sees and changes ──────────────────────────────────────────
-- Every table below, with O = its owner column and M = its feature:
--   read    the feature; Owner / CEO, Manager, Sales, Viewer; everyone's rows or own (O)
--   insert  the feature; Owner / CEO, Manager, Sales
--   update  the feature; Owner / CEO, Manager, Sales; everyone's rows or own (O)
--   delete  as before, but "Owner / Manager: any row" needs everyone's work, and an
--           own-row delete is for any working role on its own row.
-- (select f()) keeps each helper to one call per statement, as 0120.

-- Leads (0127) — O = owner_member_id, M = leads.
drop policy if exists epc_leads_read on public.epc_leads;
create policy epc_leads_read on public.epc_leads for select to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('leads'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES', 'VIEWER')
         and ((select epc_sees_all()) or owner_member_id = (select epc_member_id())));
drop policy if exists epc_leads_insert on public.epc_leads;
create policy epc_leads_insert on public.epc_leads for insert to public
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('leads'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and ((select epc_sees_all()) or owner_member_id = (select epc_member_id())));
drop policy if exists epc_leads_update on public.epc_leads;
create policy epc_leads_update on public.epc_leads for update to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('leads'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
         and ((select epc_sees_all()) or owner_member_id = (select epc_member_id())))
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('leads'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and ((select epc_sees_all()) or owner_member_id = (select epc_member_id())));
drop policy if exists epc_leads_delete on public.epc_leads;
create policy epc_leads_delete on public.epc_leads for delete to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('leads'))
         and (((select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()))
              or ((select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES') and owner_member_id = (select epc_member_id()))));

-- The gozerobils.com enquiries (0141, Sustera's Leads → Meta): company-wide as before
-- (no owner column), now with the Leads tick.
drop policy if exists gozerobils_leads_company_read on public.gozerobils_leads;
create policy gozerobils_leads_company_read on public.gozerobils_leads
  for select to authenticated
  using ((select gozerobils_company()) and (select epc_has_module('leads'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'VIEWER', 'SALES'));

-- Quotations (0120) — O = created_by_member, M = quotes. Insert unchanged (0120).
-- Proposal links (0129) follow the quotation; Customer applications (0139) stay
-- company-wide (no owner column) — both unchanged.
drop policy if exists epc_quotes_read on public.epc_quotes;
create policy epc_quotes_read on public.epc_quotes for select to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('quotes'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES', 'VIEWER')
         and ((select epc_sees_all()) or created_by_member = (select epc_member_id())));
drop policy if exists epc_quotes_update on public.epc_quotes;
create policy epc_quotes_update on public.epc_quotes for update to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('quotes'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
         and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('quotes'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and ((select epc_sees_all()) or created_by_member = (select epc_member_id())));
drop policy if exists epc_quotes_delete on public.epc_quotes;
create policy epc_quotes_delete on public.epc_quotes for delete to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('quotes'))
         and (((select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()))
              or ((select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES') and created_by_member = (select epc_member_id())
                  and status = 'draft')));

-- Projects (0128) — O = created_by_member, M = projects; Site staff: the projects
-- given to them (no tick, no switch), as before. The project's money, payments and
-- files follow the project (their 0128 / 0129 policies read epc_projects under RLS).
drop policy if exists epc_projects_read on public.epc_projects;
create policy epc_projects_read on public.epc_projects for select to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and (((select epc_has_module('projects')) and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES', 'VIEWER')
               and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))
              or ((select epc_member_role()) = 'SITE' and site_member_id = (select epc_member_id()))));
drop policy if exists epc_projects_insert on public.epc_projects;
create policy epc_projects_insert on public.epc_projects for insert to public
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('projects'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES'));
drop policy if exists epc_projects_update on public.epc_projects;
create policy epc_projects_update on public.epc_projects for update to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and (((select epc_has_module('projects')) and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
               and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))
              or ((select epc_member_role()) = 'SITE' and site_member_id = (select epc_member_id()))))
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and (((select epc_has_module('projects')) and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
                    and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))
                   or ((select epc_member_role()) = 'SITE' and site_member_id = (select epc_member_id()))));
drop policy if exists epc_projects_delete on public.epc_projects;
create policy epc_projects_delete on public.epc_projects for delete to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('projects'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()));

-- Project files (0129): any file of a visible project for Owner / CEO and Managers who
-- see everyone's work; one's own upload for anyone who can upload (Site staff too).
drop policy if exists epc_project_documents_delete on public.epc_project_documents;
create policy epc_project_documents_delete on public.epc_project_documents for delete to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and project_id in (select id from public.epc_projects)
         and (((select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()))
              or ((select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES', 'SITE') and created_by_member = (select epc_member_id()))));

-- Invoices (0129 / 0145) — M = invoices. A project's invoice follows its project; one
-- without a project: everyone's or own (created_by_member). Cancel: Owner / CEO and
-- Managers who see everyone's work (an issued invoice still never changes otherwise).
drop policy if exists epc_invoices_read on public.epc_invoices;
create policy epc_invoices_read on public.epc_invoices for select to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('invoices'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'VIEWER', 'SALES')
         and (project_id in (select id from public.epc_projects)
              or (project_id is null and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))));
drop policy if exists epc_invoices_insert on public.epc_invoices;
create policy epc_invoices_insert on public.epc_invoices for insert to public
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('invoices'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and (project_id is null or project_id in (select id from public.epc_projects)));
drop policy if exists epc_invoices_cancel on public.epc_invoices;
create policy epc_invoices_cancel on public.epc_invoices for update to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('invoices'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()))
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid);

-- Loans (0120) — O = created_by_member, M = loans. Insert unchanged (0120); the
-- demo-hiding restrictive policy (0081) is untouched. Loan documents and messages
-- follow the loan (unchanged).
drop policy if exists own_applications_read on public.epc_applications;
create policy own_applications_read on public.epc_applications for select to public
  using (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('loans'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES', 'VIEWER')
         and ((select epc_sees_all()) or created_by_member = (select epc_member_id())));
drop policy if exists own_applications_update on public.epc_applications;
create policy own_applications_update on public.epc_applications for update to public
  using (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('loans'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
         and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))
  with check (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('loans'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and ((select epc_sees_all()) or created_by_member = (select epc_member_id())));
drop policy if exists own_applications_delete on public.epc_applications;
create policy own_applications_delete on public.epc_applications for delete to public
  using (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('loans'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()));

-- Insurance (0120) — O = created_by_member, M = insurance. Insert unchanged (0120);
-- hide_demo_insurance (0081) untouched; messages follow the policy (unchanged).
drop policy if exists own_insurance_read on public.insurance_applications;
create policy own_insurance_read on public.insurance_applications for select to public
  using (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('insurance'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES', 'VIEWER')
         and ((select epc_sees_all()) or created_by_member = (select epc_member_id())));
drop policy if exists own_insurance_update on public.insurance_applications;
create policy own_insurance_update on public.insurance_applications for update to public
  using (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('insurance'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
         and ((select epc_sees_all()) or created_by_member = (select epc_member_id())))
  with check (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('insurance'))
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and ((select epc_sees_all()) or created_by_member = (select epc_member_id())));
drop policy if exists own_insurance_delete on public.insurance_applications;
create policy own_insurance_delete on public.insurance_applications for delete to public
  using (epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_has_module('insurance'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN') and (select epc_sees_all()));

-- ── 5. Definer functions that read past RLS ───────────────────────────────────────
-- 0139's lender money of a loan project — now only for a caller who may see that loan
-- (the Loans tick, and everyone's work or its own loan) or a project made from it (the
-- Projects tick, and everyone's work or its own project), so a project's payment due stays
-- right without the Loans tick; anyone else gets no row, as before.
create or replace function epc_project_lender(p_app uuid)
returns table (paid numeric, share numeric, first_amount numeric, first_date date, second_amount numeric, second_date date)
language sql stable security definer set search_path = public as $$
  select coalesce(a.first_disbursement_amount, 0) + coalesce(a.second_disbursement_amount, 0),
         greatest(coalesce(a.sanctioned_amount, a.loan_amount_required, 0)
                    - coalesce(a.first_processing_fee, 0) - coalesce(a.first_legal_charges, 0) - coalesce(a.first_cersai_charges, 0),
                  coalesce(a.first_disbursement_amount, 0) + coalesce(a.second_disbursement_amount, 0)),
         a.first_disbursement_amount, a.first_disbursement_date, a.second_disbursement_amount, a.second_disbursement_date
    from epc_applications a
   where a.id = p_app
     and a.epc_business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
     and a.status <> 'rejected' and a.aborted_at is null
     and epc_member_role() in ('OWNER', 'ADMIN', 'VIEWER', 'SALES')
     and ((epc_has_module('loans') and (epc_sees_all() or a.created_by_member = epc_member_id()))
          or (epc_has_module('projects') and exists (
                select 1 from epc_projects p
                 where p.application_id = a.id and p.business_id = a.epc_business_id
                   and (epc_sees_all() or p.created_by_member = epc_member_id()))))
$$;
revoke all on function epc_project_lender(uuid) from public;
grant execute on function epc_project_lender(uuid) to authenticated;

-- 0139's project for every filed loan. New: an EPC caller must be one who works
-- (Owner / CEO, Manager, Sales); one who sees only their own work makes projects for
-- their own loans only. The loan's maker is passed on and kept (stamp_epc_member above).
-- CC and no-login callers (the switch on an EPC profile, migrations) as before.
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
            case when a.first_disbursement_amount is not null then 'material_dispatched' else 'loan_in_process' end,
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

-- 0129's customer acceptance. New: the project belongs to whoever made the quotation
-- (the customer's link counts as the company, so stamp_epc_member keeps it).
create or replace function epc_proposal_accept(p_token text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p epc_proposals%rowtype;
  s jsonb;
  v_project uuid;
begin
  select * into p from epc_proposals where token = p_token for update;
  if not found then raise exception 'not_found'; end if;
  if p.accepted_at is not null then
    return jsonb_build_object('accepted_at', p.accepted_at, 'accepted_name', p.accepted_name);
  end if;
  if nullif(p.snapshot ->> 'valid_till', '') is not null
     and (p.snapshot ->> 'valid_till')::date < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'expired';
  end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'name_required'; end if;
  s := p.snapshot;
  insert into epc_projects (business_id, customer_name, mobile, city, kw, payment_mode, stage, created_by_member)
  values (p.business_id, coalesce(nullif(s ->> 'customer_name', ''), btrim(p_name)), nullif(s ->> 'mobile', ''),
          nullif(s ->> 'city', ''), nullif(s ->> 'kw', '')::numeric, 'cash', 'quote_won',
          (select q.created_by_member from epc_quotes q where q.id = p.quote_id))
  returning id into v_project;
  insert into epc_project_finance (project_id, business_id, project_cost)
  values (v_project, p.business_id, nullif(s ->> 'total', '')::numeric);
  update epc_quotes set status = 'accepted', updated_at = now() where id = p.quote_id;
  update epc_proposals set accepted_at = now(), accepted_name = btrim(p_name), project_id = v_project where token = p_token;
  return jsonb_build_object('accepted_at', now(), 'accepted_name', btrim(p_name));
end $$;
revoke all on function epc_proposal_accept(text, text) from public;
grant execute on function epc_proposal_accept(text, text) to anon, authenticated;

-- ── 6. Dashboard and Business Insights ────────────────────────────────────────────
-- 0139's dashboard, word for word except 'lead_owners': for whoever sees everyone's
-- work (was: Owner / Admin). Invoker rights: every figure follows the rules above.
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
         coalesce(p_to, 'infinity'::date) as d_to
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
                when 'material_dispatched' then 'Material dispatched'
                when 'installation_done' then 'Installation done'
                when 'net_metering_applied' then 'Net metering applied'
                when 'commissioned' then 'Commissioned'
                else pr.stage end)
               || ' · ' || floor(extract(epoch from now() - pr.stage_at) / 86400)::int || ' days',
             null, extract(epoch from pr.stage_at)
        from pr
       where pr.stage not in ('closed', 'loan_in_process') and pr.stage_at < now() - interval '7 days' -- a loan waits on the lender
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
      'contacted', count(*) filter (where ld.status in ('contacted', 'quoted', 'won')),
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

-- 0154's Business Insights, word for word plus the Insights tick (Site staff: none).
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
                    'quoted',    count(*) filter (where status = 'quoted'),
                    'won',       count(*) filter (where status = 'won'),
                    'lost',      count(*) filter (where status = 'lost')),
    'pipeline_value', coalesce(sum(project_cost) filter (where status in ('new', 'contacted', 'quoted')), 0),
    'won_value',      coalesce(sum(project_cost) filter (where status = 'won'), 0),
    'won_kw',         coalesce(sum(kw) filter (where status = 'won'), 0),
    'followups_due',  (select count(*) from epc_leads f
                        where f.business_id = v_biz and f.status in ('new', 'contacted', 'quoted') and f.follow_up_at <= v_today),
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

-- ── 7. Team Members ───────────────────────────────────────────────────────────────
-- Nobody (a CEO included) changes their own role, features, switch or switches
-- themselves off; the owner and CEOs run the whole team; a Manager runs Sales /
-- Viewer / Site staff only (never a CEO or Manager, nor makes one). A CEO always has
-- every feature and everyone's work.
create or replace function epc_members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r text := epc_member_role();
  v_mine text[];
  v_had text[];
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by_member := epc_member_id();
  end if;
  if tg_op = 'UPDATE' and old.id = epc_member_id()
     and (new.member_role is distinct from old.member_role
          or not (new.modules @> old.modules and new.modules <@ old.modules)
          or new.sees_all is distinct from old.sees_all
          or new.active is distinct from old.active) then
    raise exception 'cannot_change_own_access' using errcode = '42501';
  end if;
  if new.member_role = 'CEO' then
    new.sees_all := true;
    new.modules := array['leads', 'quotes', 'projects', 'invoices', 'loans', 'documents', 'insurance', 'emi', 'insights']::text[];
  end if;
  if r = 'CC' or r = 'OWNER' then return new; end if;
  if r = 'ADMIN' and (
       (tg_op = 'INSERT' and new.member_role in ('CEO', 'ADMIN'))
    or (tg_op = 'UPDATE' and old.id <> epc_member_id()
        and (old.member_role in ('CEO', 'ADMIN') or new.member_role in ('CEO', 'ADMIN')))) then
    raise exception 'admin_only_by_owner' using errcode = '42501';
  end if;
  -- A Manager gives only the features they have, and everyone's work only if they see it
  -- (what the person already had stays; Site staff have neither).
  if r = 'ADMIN' and new.member_role <> 'SITE' then
    v_mine := coalesce((select x.modules from epc_members x where x.id = epc_member_id()), '{}'::text[]);
    v_had := case when tg_op = 'UPDATE' and old.member_role <> 'SITE' then old.modules else '{}'::text[] end;
    if not (new.modules <@ (v_mine || v_had))
       or (new.sees_all and not epc_sees_all()
           and not (tg_op = 'UPDATE' and old.member_role <> 'SITE' and old.sees_all)) then
      raise exception 'more_than_own_access' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- Removing someone: the owner / a CEO anyone but themselves; a Manager Sales, Viewers
-- and Site staff only.
drop policy if exists epc_members_delete on public.epc_members;
create policy epc_members_delete on public.epc_members for delete to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and id is distinct from (select epc_member_id())
         and ((select epc_member_role()) = 'OWNER'
              or ((select epc_member_role()) = 'ADMIN' and member_role in ('SALES', 'VIEWER', 'SITE'))));

-- 0142's password reset: r = 'OWNER' is now the owner or a CEO (any member); a Manager
-- only Sales / Viewer / Site staff with no more access than their own (else signing in
-- as them would open more); the CC main admin anyone.
create or replace function set_member_password(p_member_id uuid, p_password text)
returns timestamptz
language plpgsql security definer set search_path = public, extensions as $$
declare
  r text := epc_member_role();
  m epc_members%rowtype;
  v_at timestamptz := now();
  cc_main boolean := r = 'CC' and coalesce(auth.jwt() ->> 'hierarchy_role', '') in ('MAIN_ADMIN', '');
begin
  select * into m from epc_members where id = p_member_id;
  if not found then raise exception 'member_not_found'; end if;
  if not cc_main and (m.business_id is distinct from nullif(auth.jwt() ->> 'business_id', '')::uuid
     or not (r = 'OWNER' or (r = 'ADMIN' and m.member_role in ('SALES', 'VIEWER', 'SITE')
             and (m.member_role = 'SITE'
                  or ((epc_sees_all() or not m.sees_all)
                      and m.modules <@ coalesce((select x.modules from epc_members x where x.id = epc_member_id()), '{}'::text[])))))) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_password is null or length(p_password) < 8 or p_password !~ '[A-Za-z]' or p_password !~ '[0-9]' or p_password ~ '\s' then
    raise exception 'password_not_strong';
  end if;
  insert into member_credentials (member_id, password_hash, failed_count, locked_until, must_change, updated_at, password_copy)
  values (p_member_id, crypt(p_password, gen_salt('bf', 10)), 0, null, true, v_at, p_password)
  on conflict (member_id) do update
    set password_hash = excluded.password_hash, failed_count = 0, locked_until = null, must_change = true, updated_at = v_at,
        password_copy = excluded.password_copy;
  return v_at;
end $$;
revoke execute on function set_member_password(uuid, text) from public, anon;
grant execute on function set_member_password(uuid, text) to authenticated;

-- ── 8. Capital Craft's EPC Calls (0155): CEO people ───────────────────────────────
alter table public.epc_service_calls drop constraint if exists epc_service_calls_person_role_check;
alter table public.epc_service_calls add constraint epc_service_calls_person_role_check
  check (person_role in ('OWNER', 'CEO', 'ADMIN', 'SALES', 'VIEWER', 'SITE'));

-- 0155's board, word for word except the people's order: owner, CEOs, Managers, Sales, Viewers, Site staff.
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
              select case m.member_role::text when 'CEO' then 1 when 'ADMIN' then 2 when 'SALES' then 3 when 'VIEWER' then 4 else 5 end,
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

-- ── 9. Customer applications (0102 / 0139): whose they are ───────────────────────────
-- Rows now record who made them; someone who sees only their own work sees theirs and
-- the older rows (made before this, maker unknown — nobody loses what they saw).
alter table public.customer_quotations
  add column if not exists created_by_member uuid references public.epc_members(id) on delete set null;
drop trigger if exists trg_stamp_epc_member on public.customer_quotations;
create trigger trg_stamp_epc_member before insert on public.customer_quotations
  for each row execute function stamp_epc_member();
drop policy if exists customer_quotations_own_read on public.customer_quotations;
create policy customer_quotations_own_read on public.customer_quotations for select
  using (epc_business_id = (nullif(auth.jwt() ->> 'business_id', ''))::uuid and (select epc_has_module('quotes'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'VIEWER', 'SALES')
         and ((select epc_sees_all()) or created_by_member is null or created_by_member = (select epc_member_id())));
drop policy if exists customer_quotations_own_update on public.customer_quotations;
create policy customer_quotations_own_update on public.customer_quotations for update
  using (epc_business_id = (nullif(auth.jwt() ->> 'business_id', ''))::uuid and (select epc_has_module('quotes'))
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
         and ((select epc_sees_all()) or created_by_member is null or created_by_member = (select epc_member_id())))
  with check (epc_business_id = (nullif(auth.jwt() ->> 'business_id', ''))::uuid);

-- ── 10. The company login itself (0120's own_business_write) ─────────────────────────
-- A CEO now counts as the owner. The company row: the company login keeps every right;
-- a CEO may change it but never its login (mobile / email) nor remove it.
drop policy if exists own_business_write on public.epc_business;
create policy own_business_write on public.epc_business for all to public
  using (id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_member_role()) = 'OWNER'
         and (select epc_member_id()) is null)
  with check (id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_member_role()) = 'OWNER'
              and (select epc_member_id()) is null);
drop policy if exists own_business_ceo_update on public.epc_business;
create policy own_business_ceo_update on public.epc_business for update to public
  using (id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_member_role()) = 'OWNER')
  with check (id = nullif(auth.jwt() ->> 'business_id', '')::uuid and (select epc_member_role()) = 'OWNER');
create or replace function epc_business_login_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if epc_member_id() is not null
     and (new.contact_mobile is distinct from old.contact_mobile or new.contact_email is distinct from old.contact_email) then
    raise exception 'owner_login_only' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_epc_business_login_guard on public.epc_business;
create trigger trg_epc_business_login_guard before update on public.epc_business
  for each row execute function epc_business_login_guard();

-- ── 11. Removing someone who issued invoices (0129's epc_invoices_final) ──────────────
-- An issued invoice still never changes — except its maker's link going blank when that
-- person is removed (on delete set null), which blocked removing them.
create or replace function epc_invoices_final() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.status = 'issued' and new.status = 'cancelled' and coalesce(btrim(new.cancel_reason), '') <> ''
     and (to_jsonb(new) - array['status', 'cancelled_at', 'cancel_reason']) = (to_jsonb(old) - array['status', 'cancelled_at', 'cancel_reason']) then
    new.cancelled_at := now();
    return new;
  end if;
  if old.created_by_member is not null and new.created_by_member is null
     and (to_jsonb(new) - 'created_by_member') = (to_jsonb(old) - 'created_by_member') then
    return new;
  end if;
  raise exception 'invoice_final';
end $$;

-- ── 12. Daily follow-up email (0133): staff only with the Leads tick ─────────────────
create or replace function epc_followup_digest(p_key text)
returns table (recipient_name text, email text, company_name text, leads jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if coalesce(p_key, '') = '' or not exists (
    select 1 from cron_keys k
     where k.name = 'followups'
       and k.key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
  ) then
    raise exception 'invalid_key' using errcode = '42501';
  end if;

  return query
  with due as (
    select l.business_id, l.owner_member_id, l.name, l.mobile, l.follow_up_at,
           (l.follow_up_at < v_today) as overdue
      from epc_leads l
      join epc_business b on b.id = l.business_id
     where epc_portal_v2(b.id)   -- EPCs with the new portal (0133)
       and l.status not in ('won', 'lost')
       and l.follow_up_at is not null
       and l.follow_up_at <= v_today
  ),
  who as (
    -- staff: the leads they own
    select d.business_id, m.name as person, btrim(m.email) as mail, d.name, d.mobile, d.follow_up_at, d.overdue
      from due d
      join epc_members m on m.id = d.owner_member_id and m.business_id = d.business_id
     where m.active and m.member_role <> 'SITE' and (m.member_role = 'CEO' or 'leads' = any (m.modules))
       and nullif(btrim(m.email), '') is not null
    union all
    -- the owner: the leads with no owner member
    select d.business_id, b.contact_name, btrim(b.contact_email), d.name, d.mobile, d.follow_up_at, d.overdue
      from due d
      join epc_business b on b.id = d.business_id
     where d.owner_member_id is null and nullif(btrim(b.contact_email), '') is not null
  )
  select min(w.person)::text,
         min(w.mail)::text,
         coalesce(nullif(btrim(min(o.display_name)), ''), nullif(btrim(min(b.trade_name)), ''),
                  nullif(btrim(min(b.legal_name)), ''), min(b.contact_name))::text,
         jsonb_agg(jsonb_build_object('name', w.name, 'mobile', w.mobile, 'follow_up_at', w.follow_up_at, 'overdue', w.overdue)
                   order by w.follow_up_at, w.name)
    from who w
    join epc_business b on b.id = w.business_id
    left join epc_org_profile o on o.business_id = w.business_id
   group by w.business_id, lower(w.mail);
end $$;
revoke all on function epc_followup_digest(text) from public, authenticated;
grant execute on function epc_followup_digest(text) to anon;

-- ── Check after running (SQL editor) ──────────────────────────────────────────────
-- 1. People: Managers / Viewers everyone's work, Sales / Site staff own; nine features max.
--    select member_role, sees_all, modules, count(*) from public.epc_members group by 1, 2, 3 order by 1, 2;
-- 2. The two checks and the new default:
--    select conname, pg_get_constraintdef(oid) from pg_constraint
--     where conrelid = 'public.epc_members'::regclass and conname in ('epc_members_member_role_check', 'epc_members_modules_check');
--    select column_default from information_schema.columns where table_name = 'epc_members' and column_name = 'modules';
-- 3. The rewritten policies call epc_sees_all / epc_has_module:
--    select tablename, policyname, cmd from pg_policies
--     where schemaname = 'public' and (qual ilike '%epc_sees_all%' or with_check ilike '%epc_sees_all%') order by 1, 2;
-- 4. As one staff login (nothing is written; replace the two ids):
--    begin;
--      set local role authenticated;
--      select set_config('request.jwt.claims',
--        json_build_object('role', 'authenticated', 'business_id', '<company id>', 'member_id', '<member id>')::text, true);
--      select epc_member_role(), epc_sees_all(), epc_has_module('leads'), epc_has_module('insights');
--      select count(*) from public.epc_leads;     -- own-only: only the leads they own
--      select count(*) from public.epc_projects;  -- own-only: only the projects they made
--    rollback;
