-- 0166 · Signed PAN cards + the e-bill name tick (pointers 23/12/2026; build contract
-- D:/capital craft/creditfair-api/pointers-spec.md). Additive and safe to re-run: three
-- nullable boolean columns and one text column, no default. No existing row changes.
--
--   pan_signed            the applicant's PAN card carries the holder's signature, as read
--                         with the PAN (lib/doc-extractors geminiExtractPan). null = not read
--                         since this migration, or the read could not tell.
--   coapp_pan_signed      the same for the co-applicant's PAN card.
--   ebill_name_confirmed  a loan chat's tick "This e-bill is in <name>'s name", given when
--                         the name read off the bill did not match the bill owner's ID.
--   ebill_name_confirmed_by  who gave that tick: 'epc' (Partner Portal chat, written by
--                         /api/epc/loan-apply) or 'team' (the team's loan chat, update-fields).
--                         Cleared with the tick. The loan's Checks show "Confirmed by EPC" /
--                         "Confirmed by team" from it.
--
-- The EPC edit grants (0157 grant_map = lib/messages.ts EDIT_GRANT_COLUMNS):
--   pan → pan_signed; coapp_pan → coapp_pan_signed;
--   ebill, aadhaar, pan, coapp_aadhaar, coapp_pan → ebill_name_confirmed, ebill_name_confirmed_by.
--   0157 skips columns a database doesn't have yet, so 0157 and 0166 go in either order.
--
-- DEPLOY ORDER: 1) this migration on TEST, then PROD. 2) the app (it reads and writes
--   these columns: the classic form's step 1 and step 3 select them).
--
-- rollback (the app first; dropping them loses the reads and ticks):
--   alter table public.epc_applications drop column if exists pan_signed,
--     drop column if exists coapp_pan_signed, drop column if exists ebill_name_confirmed,
--     drop column if exists ebill_name_confirmed_by;

alter table public.epc_applications
  add column if not exists pan_signed           boolean,
  add column if not exists coapp_pan_signed     boolean,
  add column if not exists ebill_name_confirmed boolean,
  add column if not exists ebill_name_confirmed_by text check (ebill_name_confirmed_by in ('epc', 'team'));

comment on column public.epc_applications.pan_signed is
  'The applicant''s PAN card is signed (read with the PAN). null = not read, or the read could not tell.';
comment on column public.epc_applications.coapp_pan_signed is
  'The co-applicant''s PAN card is signed (read with the PAN). null = not read, or the read could not tell.';
comment on column public.epc_applications.ebill_name_confirmed is
  'Ticked "This e-bill is in <name>''s name" in a loan chat when the bill name read did not match the bill owner''s ID.';
comment on column public.epc_applications.ebill_name_confirmed_by is
  'Who ticked ebill_name_confirmed: epc (Partner Portal chat) or team (the team''s loan chat). Cleared with the tick.';
