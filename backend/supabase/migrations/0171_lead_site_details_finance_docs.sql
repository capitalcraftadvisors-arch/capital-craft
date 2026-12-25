-- 0171 · Lead site details + the EPC's GSTR-3B and bank statements in Settings (25/12/2026)
--
-- 1) epc_leads: the customer's connection (single / three phase) and the panel and inverter
--    brands they prefer. All optional; a quotation made from the lead starts with them.
-- 2) epc_lead_documents: a lead's electricity bill, meter photo and geo-tagged rooftop photo,
--    one of each (a new upload replaces the old one: /api/upload). Whoever sees the lead sees
--    its files; whoever may change the lead adds or deletes them (through epc_leads' own rules).
-- 3) GSTR-3B (gst_r3b) and bank statements (bank_statement) are no longer asked in onboarding.
--    The EPC's Owner / Admin upload them in Settings → Bank & GST at any time: after approval,
--    and after the one-time self-edit (its lock, 0010, skips these two categories). Until now
--    GSTR-3B was the Capital Craft team's alone (0006 / 0120).
--
-- DEPLOY ORDER: TEST, then PROD, then the app (it reads the new columns and table).
-- rollback:
--   drop table if exists public.epc_lead_documents;
--   alter table public.epc_leads drop column if exists connection_phase, drop column if exists panel_brand,
--     drop column if exists inverter_brand;
--   drop policy if exists own_finance_docs on public.epc_documents;
--   re-run enforce_epc_self_edit_lock_docs from 0010.

-- ── 1) Lead site details ──────────────────────────────────────────────────────
alter table public.epc_leads
  add column if not exists connection_phase text,
  add column if not exists panel_brand      text,
  add column if not exists inverter_brand   text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'epc_leads_connection_phase_check') then
    alter table public.epc_leads add constraint epc_leads_connection_phase_check
      check (connection_phase is null or connection_phase in ('single', 'three'));
  end if;
end $$;

-- ── 2) A lead's files ─────────────────────────────────────────────────────────
create table if not exists public.epc_lead_documents (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references public.epc_business(id) on delete cascade,
  lead_id             uuid not null references public.epc_leads(id) on delete cascade,
  category            text not null check (category in ('electricity_bill', 'meter_photo', 'rooftop_photo')),
  storage_path        text not null,
  file_name           text,
  mime_type           text,
  original_size_bytes bigint,
  stored_size_bytes   bigint,
  metadata            jsonb,
  created_by_member   uuid references public.epc_members(id) on delete set null,
  created_at          timestamptz not null default now()
);
create index if not exists epc_lead_documents_lead_idx on public.epc_lead_documents (lead_id, created_at);
drop trigger if exists trg_stamp_epc_member on public.epc_lead_documents;
create trigger trg_stamp_epc_member before insert on public.epc_lead_documents for each row execute function stamp_epc_member();

alter table public.epc_lead_documents enable row level security;
-- The subquery reads epc_leads under its own rules (0162): Sales see their own leads unless they see all.
drop policy if exists epc_lead_documents_read on public.epc_lead_documents;
create policy epc_lead_documents_read on public.epc_lead_documents for select to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid and lead_id in (select id from public.epc_leads));
drop policy if exists epc_lead_documents_insert on public.epc_lead_documents;
create policy epc_lead_documents_insert on public.epc_lead_documents for insert to public
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
              and lead_id in (select id from public.epc_leads));
drop policy if exists epc_lead_documents_delete on public.epc_lead_documents;
create policy epc_lead_documents_delete on public.epc_lead_documents for delete to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and (select epc_member_role()) in ('OWNER', 'ADMIN', 'SALES')
         and lead_id in (select id from public.epc_leads));
drop policy if exists epc_lead_documents_admin_read on public.epc_lead_documents;
create policy epc_lead_documents_admin_read on public.epc_lead_documents for select to public
  using ((auth.jwt() ->> 'business_type') = 'admin');

-- ── 3) GSTR-3B and bank statements: the EPC's Owner / Admin, from Settings ─────
-- Added to own_docs_read / own_docs_write (0120), which leave GSTR-3B out and let only the owner write.
drop policy if exists own_finance_docs on public.epc_documents;
create policy own_finance_docs on public.epc_documents for all to public
  using (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
         and category in ('gst_r3b', 'bank_statement')
         and (select epc_member_role()) in ('OWNER', 'ADMIN'))
  with check (business_id = nullif(auth.jwt() ->> 'business_id', '')::uuid
              and category in ('gst_r3b', 'bank_statement')
              and (select epc_member_role()) in ('OWNER', 'ADMIN'));

-- The self-edit lock (0010) no longer covers these two: they are kept up to date from Settings.
create or replace function enforce_epc_self_edit_lock_docs()
returns trigger as $$
declare
  caller_type text;
  locked      boolean;
  biz_id      uuid;
begin
  caller_type := nullif(auth.jwt() ->> 'business_type', '');
  if caller_type = 'admin' then return coalesce(new, old); end if;
  if caller_type is null then return coalesce(new, old); end if;
  if coalesce(new.category, old.category)::text in ('gst_r3b', 'bank_statement') then return coalesce(new, old); end if;

  biz_id := coalesce(new.business_id, old.business_id);
  select epc_self_edited into locked from epc_business where id = biz_id;

  if coalesce(locked, false) = true then
    raise exception 'epc_self_edited_lock' using errcode = 'check_violation';
  end if;

  return coalesce(new, old);
end;
$$ language plpgsql security definer set search_path = public;
