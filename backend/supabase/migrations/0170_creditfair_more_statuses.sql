-- 0170 · Credit Fair: the statuses Credit Fair listed later (25/12/2026)
--
-- Credit Fair's status list: in-process, waiting for documents, waiting for decision, approved,
-- disbursment checklist done (their spelling), disbursement query, ready for disbursement,
-- disbursed, nach registered, closed. Three of them had no rank in 0167, so such a webhook was
-- stored but never moved the application's status. Now:
--   disbursment / disbursement checklist done 77 and disbursement query 77 (one rank, so the two
--   can follow each other), closed 95 (after disbursed; rejected and aborted stay 100).
-- lib/creditfair-events.ts CF_STATUS_RANK is the copy (creditfair-0167.test.ts checks they agree).
--
-- DEPLOY ORDER: TEST, then PROD; either side of the app (an unranked status only stays unmoved).
-- rollback: re-run creditfair_status_rank from 0167.

create or replace function public.creditfair_status_rank(p_status text)
returns smallint language sql immutable set search_path = public as $$
  select (case lower(btrim(coalesce(p_status, '')))
    when 'form completed' then 10
    when 'in-process' then 20
    when 'in process' then 20
    when 'waiting for documents' then 30
    when 'waiting for decision' then 40
    when 'pre approved' then 50
    when 'cf approved' then 60
    when 'approved' then 70
    when 'nach registered' then 75
    when 'disbursment checklist done' then 77
    when 'disbursement checklist done' then 77
    when 'disbursement query' then 77
    when 'ready for disbursement' then 80
    when 'disbursed' then 90
    when 'closed' then 95
    when 'rejected' then 100
    when 'aborted' then 100
  end)::smallint
$$;
