-- 0161 · DISCOM on a project, for every EPC (the user, 18/12/2026): the customer's
-- electricity company (JVVNL, AVVNL, …), shown as a column and a filter in
-- Projects. Site staff can't change it, like the project's other details.

alter table public.epc_projects add column if not exists discom text;

-- As 0158, with discom in the Site staff check.
create or replace function epc_projects_rules() returns trigger
language plpgsql set search_path = public as $$
declare
  ord text[] := array['quote_won', 'site_survey', 'loan_in_process', 'material_dispatched',
                      'installation_done', 'net_metering_applied', 'commissioned', 'closed'];
begin
  if tg_op = 'UPDATE' and epc_member_role() = 'SITE'
     and (new.business_id, new.lead_id, new.application_id, new.customer_name, new.mobile, new.city, new.kw,
          new.payment_mode, new.insurance_application_id, new.site_member_id, new.created_by_member, new.k_number, new.discom)
         is distinct from
         (old.business_id, old.lead_id, old.application_id, old.customer_name, old.mobile, old.city, old.kw,
          old.payment_mode, old.insurance_application_id, old.site_member_id, old.created_by_member, old.k_number, old.discom) then
    raise exception 'site_staff_limit' using errcode = '42501';
  end if;
  if new.stage = 'loan_in_process' and new.payment_mode = 'cash' then
    raise exception 'loan_stage_cash';
  end if;
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    if array_position(ord, new.stage) >= array_position(ord, 'installation_done')
       and jsonb_array_length(new.photos) < 2 then
      raise exception 'two_photos_needed';
    end if;
    new.stage_at := now();
    new.history := coalesce(case when tg_op = 'UPDATE' then old.history end, '[]'::jsonb)
      || jsonb_build_array(jsonb_build_object('stage', new.stage, 'at', now(), 'by', epc_member_id()));
  end if;
  new.updated_at := now();
  return new;
end $$;
