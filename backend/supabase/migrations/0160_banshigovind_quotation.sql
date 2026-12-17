-- 0160 · Banshigovind Energy & Infra quotation builder (their custom template
-- request, 17/12/2026; the user, 18/12/2026).
--
-- Their quotation is their own PDF (bundled:banshigovind, kept in the private
-- bucket). No quote number in their format. ready_at stays empty: CC tries it and
-- marks it ready on the EPC profile (0122). A no-op where that EPC doesn't exist
-- (test DB) or already has a template.

insert into public.epc_quotation_templates (epc_business_id, name, storage_path)
select b.id, 'Banshigovind Energy & Infra', 'bundled:banshigovind'
from public.epc_business b
where b.id = '39b21141-af41-4b43-a1bb-0cfb773d1e22'
  and not exists (select 1 from public.epc_quotation_templates t where t.epc_business_id = b.id);
