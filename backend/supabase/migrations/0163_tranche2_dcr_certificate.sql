-- 0163 · 2nd tranche: the DCR certificate (the user, 18/12/2026). From now on the
-- 2nd-tranche (completion) documents include the DCR certificate — the Domestic
-- Content Requirement certificate of the solar modules — required like the other
-- five, so the count becomes n/6 (COMPLETION_DOCS, admin/src/lib/disbursement.ts).
-- Loans whose 2nd-tranche documents were sent before today show the new slot empty.
--
--   loan_doc_category        + completion_dcr (user_application_docs.category)
--   stamp_tranche2_docs()    0125's, word for word, counting the 6 (tranche2_docs)
--   enforce_tranche2_lock()  0138's, the lock also covers completion_dcr — but an EMPTY
--                            DCR slot can still be filled on a sent loan, so a loan
--                            sent with 5 never gets stuck (Send again needs all 6)
--   loan_doc_by_hand         doc_key may also be completion_dcr (My Day → Tracking,
--                            "received by hand", 0156)
--
-- Deploy order: this migration first, then the app (the app uploads completion_dcr,
-- which needs the enum value). The old app works with it: it counts 5 as full.
--
-- The new enum value is not USED in this file (a value can't be used in the
-- transaction that adds it): the functions compare category::text with text, and
-- doc_key is text. No backfill: no document has the new category yet, so every
-- tranche2_docs count is already right.
--
-- rollback: re-run stamp_tranche2_docs (0125) and enforce_tranche2_lock (0138);
--   alter table public.loan_doc_by_hand drop constraint loan_doc_by_hand_doc_key_check,
--   then add it again with 0156's list. (An enum value can't be dropped; unused it does nothing.)

alter type loan_doc_category add value if not exists 'completion_dcr';

-- As 0125, with completion_dcr among the counted documents.
create or replace function stamp_tranche2_docs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  app uuid;
  cat text;
  by_epc boolean := false;
begin
  if tg_op = 'DELETE' then
    app := old.application_id; cat := old.category::text;
  else
    app := new.application_id; cat := new.category::text;
    by_epc := coalesce(new.uploaded_by, '') = 'epc';
  end if;
  if cat not in ('completion_invoice', 'completion_panel_photo', 'completion_inverter_photo',
                 'completion_meter_photo', 'completion_report', 'completion_dcr') then
    return null;
  end if;

  update epc_applications a
     set tranche2_docs = (
           select count(distinct d.category)
             from user_application_docs d
            where d.application_id = app
              and d.category::text in ('completion_invoice', 'completion_panel_photo', 'completion_inverter_photo',
                                       'completion_meter_photo', 'completion_report', 'completion_dcr')),
         tranche2_epc_at = case when by_epc then now() else a.tranche2_epc_at end
   where a.id = app;
  return null;
end;
$$;

-- As 0138, with completion_dcr among the locked documents; an EMPTY DCR slot stays
-- open to the EPC after its Send.
create or replace function enforce_tranche2_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_type text := nullif(auth.jwt() ->> 'business_type', '');
  doc user_application_docs;
  sent timestamptz;
  allow text[];
begin
  if tg_op = 'DELETE' then doc := old; else doc := new; end if;
  if caller_type is null or caller_type = 'admin' then return doc; end if;  -- service role / Capital Craft
  if doc.category::text not in ('completion_invoice', 'completion_panel_photo', 'completion_inverter_photo',
                                'completion_meter_photo', 'completion_report', 'completion_dcr', 'completion_other') then
    return doc;
  end if;
  select a.tranche2_submitted_at, a.tranche2_allow into sent, allow
    from epc_applications a where a.id = doc.application_id;
  if sent is not null and not (doc.category::text = any (coalesce(allow, '{}'))) then
    if tg_op = 'INSERT' and doc.category::text = 'completion_dcr'
       and not exists (select 1 from user_application_docs d
                        where d.application_id = doc.application_id
                          and d.category::text = 'completion_dcr') then
      return doc;
    end if;
    raise exception 'tranche2_locked' using errcode = 'check_violation';
  end if;
  return doc;
end;
$$;

-- 0156's list + completion_dcr (the column check, Postgres's own name for it).
alter table public.loan_doc_by_hand drop constraint if exists loan_doc_by_hand_doc_key_check;
alter table public.loan_doc_by_hand add constraint loan_doc_by_hand_doc_key_check
  check (doc_key in (
    'pan', 'photo', 'aadhaar_front', 'aadhaar_back', 'quotation', 'ebill', 'rooftop', 'bank',
    'coapp_pan', 'coapp_aadhaar_front', 'coapp_aadhaar_back',
    'sanction_letter', 'disbursement_advice', 'feasibility_report', 'mmr_advance_receipt',
    'loan_agreement', 'vkyc', 'nach',
    'completion_invoice', 'completion_panel_photo', 'completion_inverter_photo', 'completion_meter_photo',
    'completion_report', 'completion_dcr', 'lender_query'));
