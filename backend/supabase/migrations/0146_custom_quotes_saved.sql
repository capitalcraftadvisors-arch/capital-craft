-- Quotations made in the EPC's own (custom) template are saved too (the user,
-- 29/11), so they show in Quotations and can be opened and changed later.
--   kind  'standard' = Capital Craft's standard quotation (payload = the quotation)
--         'custom'   = the EPC's custom template (payload.custom = its form + the
--                      request its PDF is made from)
-- A custom quotation keeps its own serial no. as quote_no when its template
-- numbers them; else it takes the next number of the series (0118).

alter table public.epc_quotes
  add column if not exists kind text not null default 'standard' check (kind in ('standard', 'custom'));
