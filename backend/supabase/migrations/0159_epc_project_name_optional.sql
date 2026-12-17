-- 0159 · A project's customer name is optional, like its size and city (the user,
-- 18/12/2026): an EPC can add a project now and fill the details later.

alter table public.epc_projects alter column customer_name drop not null;
