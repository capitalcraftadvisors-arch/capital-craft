-- GST invoices (epc_invoices, 0129):
-- 1. A Ship to beside the Bill to, and payment terms with the due date they give.
--      ship_address  the delivery address (the billing address when it is the same)
--      terms_days    0 = due on receipt, else days after the invoice date
--      due_date      invoice_date + terms_days, kept by the database
--    Invoices issued before this keep them empty and print without them.
-- 2. An invoice without a project (the user, 29/11): from an approved quotation
--    (quote_id), or on its own. A project's invoice keeps its rule (only from
--    Installation done on); kw = the system size the invoice was made for.
-- An issued invoice still never changes (epc_invoices_final compares the whole row).

alter table public.epc_invoices
  add column if not exists ship_address text,
  add column if not exists terms_days   integer check (terms_days between 0 and 90),
  add column if not exists due_date     date generated always as (invoice_date + terms_days) stored,
  add column if not exists quote_id     uuid references public.epc_quotes(id) on delete set null,
  add column if not exists kw           numeric(8, 2);
alter table public.epc_invoices alter column project_id drop not null;
create index if not exists epc_invoices_quote_idx on public.epc_invoices (quote_id);

-- A new invoice: the EPC has Invoices (subscription); a project's is installed;
-- a quotation is the EPC's own; a re-issue replaces a cancelled invoice of the
-- same project (or of none); then the number.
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
    if v_stage is null or array_position(ord, v_stage) < array_position(ord, 'installation_done') then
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

-- Who reads / issues: a project's invoice as before (its project readable);
-- one without a project — the Owner, Admins and Viewers all of them, a Sales
-- login its own (as with quotations, 0120).
drop policy if exists epc_invoices_read on public.epc_invoices;
create policy epc_invoices_read on public.epc_invoices for select to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'VIEWER', 'SALES')
         and (project_id in (select id from public.epc_projects)
              or (project_id is null and ((select epc_member_role()) in ('OWNER', 'ADMIN', 'VIEWER')
                                          or created_by_member = (select epc_member_id())))));
drop policy if exists epc_invoices_insert on public.epc_invoices;
create policy epc_invoices_insert on public.epc_invoices for insert to public
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and (project_id is null or project_id in (select id from public.epc_projects)));
