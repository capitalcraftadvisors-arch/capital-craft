-- When the EPC submitted a file on its portal (the user, 29/11): a loan
-- application's first submit and each edit re-submit, an insurance application's
-- submit. The Capital Craft team's My Day ("Submitted by EPC") and bell show it
-- for 14 days, until each person marks it read. Only the EPC's own submits set it.

alter table public.epc_applications add column if not exists epc_submitted_at timestamptz;
alter table public.insurance_applications add column if not exists epc_submitted_at timestamptz;

-- The bell asks for the last 14 days' submits when it is opened.
create index if not exists epc_applications_epc_submitted_idx
  on public.epc_applications (epc_submitted_at) where epc_submitted_at is not null;
create index if not exists insurance_applications_epc_submitted_idx
  on public.insurance_applications (epc_submitted_at) where epc_submitted_at is not null;
