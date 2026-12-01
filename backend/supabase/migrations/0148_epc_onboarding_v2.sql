-- EPC onboarding v2 (the user, 02/12/2026).
--
-- 1. Business details (Step 2) asks four more questions:
--      business_city / business_state  where the EPC works from
--      solar_experience                 lt1 | 1_3 | 3_5 | gt5            (years in solar)
--      avg_monthly_installations        lt5 | 5_15 | 15_25 | 25_50 | gt50
--      primary_segment                  residential | commercial | industrial | mixed
--    All nullable: EPCs onboarded before stay empty. The team sees them under
--    "Business info" on the EPC profile. RLS (0120), the self-edit lock (0010) and the
--    connector grant (0095) are row/table level, so the new columns need no change there.
--
-- 2. A submitted EPC gets its Partner Portal straight away and may apply for
--    insurance before Capital Craft approves it. The team's Service pick still wins:
--    'insurance' / 'both' open it, 'loans' keeps it closed; until the team picks one
--    (service_type null) a submitted EPC (under review / on hold / approved) may apply.
--    Draft and rejected stay closed. Loans are unchanged: still locked until
--    loan_app_unlocked (0017).
--
-- 3. The wizard drops Bank (old step 4) and References (old step 6): Office is now
--    step 4 and Review is 5. Drafts mid-way move to the same place in the new order:
--      current_step 5 (next: old Office)              → 4 (Office)
--      current_step 6 / 7 (next: References / Review)  → 5 (Review)
--    current_step 4 (next: old Bank) already means the new Office step. Lowering
--    current_step writes no step stamp (0019 stamps only increases).
--
-- rollback:
--   alter table public.epc_business drop column if exists business_city,
--     drop column if exists business_state, drop column if exists solar_experience,
--     drop column if exists avg_monthly_installations, drop column if exists primary_segment;
--   re-run enforce_insurance_gate() from 0046.
--   (The current_step remap is not reversed: the old wizard handles 4 and 5 too.)

alter table public.epc_business
  add column if not exists business_city             text,
  add column if not exists business_state            text,
  add column if not exists solar_experience          text
    check (solar_experience is null or solar_experience in ('lt1', '1_3', '3_5', 'gt5')),
  add column if not exists avg_monthly_installations text
    check (avg_monthly_installations is null or avg_monthly_installations in ('lt5', '5_15', '15_25', '25_50', 'gt50')),
  add column if not exists primary_segment           text
    check (primary_segment is null or primary_segment in ('residential', 'commercial', 'industrial', 'mixed'));

create or replace function enforce_insurance_gate() returns trigger as $$
declare
  caller_type text;
  svc         text;
  st          text;
begin
  caller_type := nullif(auth.jwt() ->> 'business_type', '');
  if caller_type = 'admin' then return new; end if;   -- admin bypasses
  if caller_type is null then return new; end if;     -- service role

  select service_type, status::text into svc, st from epc_business where id = new.epc_business_id;
  if svc in ('insurance', 'both') then return new; end if;
  if svc is null and st in ('under_review', 'on_hold', 'approved') then return new; end if;
  raise exception 'insurance_not_enabled' using errcode = 'check_violation';
end;
$$ language plpgsql security definer;
-- trg_enforce_insurance_gate (0046) keeps calling this function.

update public.epc_business
   set current_step = case when current_step = 5 then 4 else 5 end
 where status = 'draft'
   and business_type is distinct from 'admin'
   and current_step >= 5;
