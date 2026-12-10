-- 0154 · The whole Partner Portal for every EPC, free (the user, 10/12/2026).
-- Pri Solars had it first (07–10/12); now every EPC gets the new portal and the
-- Ultra plan free, so they get used to it before plans are charged.
--
--   epc_all_free()        the free period's switch (true). The app has the same
--                         one (admin/src/lib/plan-free.ts). To start charging, make
--                         both false: each EPC's plan and WhatsApp / Invoices
--                         switches (epc_subscriptions) apply again.
--   epc_portal_v2(b)      the new portal: every EPC (was the demo EPC + those CC
--                         switched on, 0133). Lead checks (epc_customer_taken), the
--                         daily follow-up email (epc_followup_digest) and a project
--                         for every filed loan (loan-apply) follow it.
--   epc_has_feature(b, f) WhatsApp and Invoices: on for every EPC in the free period.
--   epc_insights(n)       Business Insights: every EPC in the free period (was Ultra only).
--   + the filed loans of every EPC that wasn't on the new portal yet become projects
--     (epc_projects_from_loans, 0139), as when CC switched it on for an EPC. Pri
--     Solars, Sarvatra and Sustera are left as they are (a project they deleted
--     stays deleted).
--
-- No table changes; no subscription rows are written.
-- rollback: re-run epc_portal_v2 of 0133, epc_has_feature of 0129, epc_insights of
--           0152; drop function epc_all_free(); (the projects stay — they are the EPC's).

create or replace function public.epc_all_free() returns boolean
language sql immutable as $$ select true $$;
revoke all on function public.epc_all_free() from public;
grant execute on function public.epc_all_free() to authenticated;

create or replace function epc_portal_v2(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_business is not null
$$;
revoke all on function epc_portal_v2(uuid) from public;
grant execute on function epc_portal_v2(uuid) to authenticated;

create or replace function epc_has_feature(p_business uuid, p_feature text) returns boolean
language sql stable security definer set search_path = public as $$
  select (epc_all_free() and p_feature in ('whatsapp', 'invoices')) or coalesce((
    select (case p_feature when 'whatsapp' then s.whatsapp when 'invoices' then s.invoices else false end)
           and (s.valid_until is null or s.valid_until >= (now() at time zone 'Asia/Kolkata')::date)
      from epc_subscriptions s where s.business_id = p_business), false)
$$;
revoke all on function epc_has_feature(uuid, text) from public;
grant execute on function epc_has_feature(uuid, text) to authenticated;

-- Business Insights (0152) — the plan check skipped in the free period.
create or replace function public.epc_insights(p_months int default 12) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_biz    uuid := nullif(auth.jwt() ->> 'business_id', '')::uuid;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_month  date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
  v_since  date;   -- rows from this day (IST) are counted
  v_from   date;   -- the monthly series' first month
  v_leads jsonb; v_quotes jsonb; v_projects jsonb; v_invoices jsonb; v_loans jsonb;
begin
  if v_biz is null or coalesce(auth.jwt() ->> 'business_type', '') = 'admin' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not epc_all_free()
     and coalesce((select s.plan from epc_subscriptions s where s.business_id = v_biz), 'pro') <> 'ultra' then
    raise exception 'plan_locked' using errcode = '42501';
  end if;

  if p_months is not null then
    v_since := (v_month - make_interval(months => greatest(least(p_months, 60), 1) - 1))::date;
    v_from := v_since;
  else
    v_since := date '1900-01-01';
    select date_trunc('month', coalesce(min(d), v_today))::date into v_from from (
      select min((created_at at time zone 'Asia/Kolkata')::date) d from epc_leads where business_id = v_biz
      union all select min(quote_date) from epc_quotes where business_id = v_biz
      union all select min((created_at at time zone 'Asia/Kolkata')::date) from epc_projects where business_id = v_biz
      union all select min((created_at at time zone 'Asia/Kolkata')::date) from epc_applications
                 where epc_business_id = v_biz and status::text <> 'draft') x;
    v_from := greatest(v_from, (v_month - interval '23 months')::date);
  end if;

  -- ── Leads ──────────────────────────────────────────────────────────────────
  with l as (
    select x.*, (x.created_at at time zone 'Asia/Kolkata')::date d
      from epc_leads x where x.business_id = v_biz and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',      count(*),
    'status',     jsonb_build_object(
                    'new',       count(*) filter (where status = 'new'),
                    'contacted', count(*) filter (where status = 'contacted'),
                    'quoted',    count(*) filter (where status = 'quoted'),
                    'won',       count(*) filter (where status = 'won'),
                    'lost',      count(*) filter (where status = 'lost')),
    'pipeline_value', coalesce(sum(project_cost) filter (where status in ('new', 'contacted', 'quoted')), 0),
    'won_value',      coalesce(sum(project_cost) filter (where status = 'won'), 0),
    'won_kw',         coalesce(sum(kw) filter (where status = 'won'), 0),
    'followups_due',  (select count(*) from epc_leads f
                        where f.business_id = v_biz and f.status in ('new', 'contacted', 'quoted') and f.follow_up_at <= v_today),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'won', w) order by t desc), '[]'::jsonb)
                    from (select coalesce(source, 'none') k, count(*) t, count(*) filter (where status = 'won') w from l group by 1) s),
    'by_owner',  (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'won', w) order by t desc), '[]'::jsonb)
                    from (select m.name k, count(*) t, count(*) filter (where l.status = 'won') w
                            from l left join epc_members m on m.id = l.owner_member_id group by 1) s),
    'by_city',   (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'won', w) order by t desc, k), '[]'::jsonb)
                    from (select initcap(btrim(city)) k, count(*) t, count(*) filter (where status = 'won') w
                            from l where coalesce(btrim(city), '') <> '' group by 1 order by 2 desc, 1 limit 8) s),
    'monthly',   (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0), 'won', coalesce(w, 0)) order by ms.m), '[]'::jsonb)
                    from ms left join (select date_trunc('month', d)::date m, count(*) t, count(*) filter (where status = 'won') w
                                         from l group by 1) x on x.m = ms.m)
  ) into v_leads from l;

  -- ── Quotations ─────────────────────────────────────────────────────────────
  with q as (
    select x.* from epc_quotes x where x.business_id = v_biz and x.quote_date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',  count(*),
    'status', jsonb_build_object(
                'draft',    count(*) filter (where status = 'draft'),
                'sent',     count(*) filter (where status = 'sent'),
                'accepted', count(*) filter (where status = 'accepted'),
                'declined', count(*) filter (where status = 'declined')),
    'value',          coalesce(sum(total), 0),
    'accepted_value', coalesce(sum(total) filter (where status = 'accepted'), 0),
    'kw',             coalesce(sum(kw), 0),
    'accepted_kw',    coalesce(sum(kw) filter (where status = 'accepted'), 0),
    'by_segment', (select coalesce(jsonb_agg(jsonb_build_object('key', segment, 'total', t, 'value', v, 'kw', k, 'accepted', a) order by segment desc), '[]'::jsonb)
                     from (select segment, count(*) t, coalesce(sum(total), 0) v, coalesce(sum(kw), 0) k,
                                  count(*) filter (where status = 'accepted') a from q group by 1) s),
    'by_size',    jsonb_build_object(
                    'upto3',   count(*) filter (where kw <= 3),
                    'to5',     count(*) filter (where kw > 3 and kw <= 5),
                    'to10',    count(*) filter (where kw > 5 and kw <= 10),
                    'to50',    count(*) filter (where kw > 10 and kw <= 50),
                    'above50', count(*) filter (where kw > 50)),
    'monthly', (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0),
                                                            'value', coalesce(v, 0), 'accepted', coalesce(a, 0)) order by ms.m), '[]'::jsonb)
                  from ms left join (select date_trunc('month', quote_date)::date m, count(*) t, sum(total) v,
                                            sum(total) filter (where status = 'accepted') a from q group by 1) x on x.m = ms.m)
  ) into v_quotes from q;

  -- ── Projects + payments ────────────────────────────────────────────────────
  with p as (
    select x.id, x.stage, x.payment_mode, x.kw, (x.created_at at time zone 'Asia/Kolkata')::date d,
           f.project_cost, f.payment_due_on,
           coalesce((select sum(y.amount) from epc_project_payments y where y.project_id = x.id), 0) paid
      from epc_projects x left join epc_project_finance f on f.project_id = x.id
     where x.business_id = v_biz and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',       count(*),
    'kw',          coalesce(sum(kw), 0),
    'stages',      (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) from (select stage, count(*) n from p group by 1) s),
    'modes',       (select coalesce(jsonb_object_agg(payment_mode, n), '{}'::jsonb) from (select payment_mode, count(*) n from p group by 1) s),
    'value',       coalesce(sum(project_cost), 0),
    'received',    coalesce(sum(paid), 0),
    'outstanding', coalesce(sum(greatest(coalesce(project_cost, 0) - paid, 0)), 0),
    'overdue_n',      count(*) filter (where payment_due_on < v_today and coalesce(project_cost, 0) > paid),
    'overdue_amount', coalesce(sum(greatest(coalesce(project_cost, 0) - paid, 0)) filter (where payment_due_on < v_today), 0),
    'by_source',   (select coalesce(jsonb_object_agg(source, amt), '{}'::jsonb)
                      from (select y.source, sum(y.amount) amt from epc_project_payments y join p on p.id = y.project_id group by 1) s),
    'monthly',     (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0), 'kw', coalesce(k, 0),
                                                              'received', coalesce(r, 0)) order by ms.m), '[]'::jsonb)
                      from ms
                      left join (select date_trunc('month', d)::date m, count(*) t, sum(kw) k from p group by 1) x on x.m = ms.m
                      left join (select date_trunc('month', y.paid_on)::date m, sum(y.amount) r
                                   from epc_project_payments y where y.business_id = v_biz and y.paid_on >= v_from group by 1) z on z.m = ms.m)
  ) into v_projects from p;

  -- ── Invoices (issued) ──────────────────────────────────────────────────────
  with i as (
    select x.* from epc_invoices x where x.business_id = v_biz and x.status = 'issued' and x.invoice_date >= v_since
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',   count(*),
    'value',   coalesce(sum(total), 0),
    'gst',     coalesce(sum(cgst + sgst + igst), 0),
    'monthly', (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'value', coalesce(v, 0)) order by ms.m), '[]'::jsonb)
                  from ms left join (select date_trunc('month', invoice_date)::date m, sum(total) v from i group by 1) x on x.m = ms.m)
  ) into v_invoices from i;

  -- ── Loans (sent applications; drafts counted apart) ────────────────────────
  with a as (
    select x.status::text st, x.approved_lender, x.sanctioned_amount, x.total_project_cost,
           coalesce(x.loan_amount_required, x.loan_amount) applied,
           coalesce(x.first_disbursement_amount, 0) + coalesce(x.second_disbursement_amount, 0) disbursed,
           x.approved_at, coalesce(x.submitted_at, x.created_at) sent_at,
           (x.created_at at time zone 'Asia/Kolkata')::date d
      from epc_applications x
     where x.epc_business_id = v_biz and x.status::text <> 'draft' and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since
  ), g as (
    select a.*, case when st in ('approved', 'rfd', 'sent_to_nbfc', 'disbursed') then 'approved'
                     when st = 'rejected' then 'rejected' else 'review' end grp from a
  ), ms as (
    select generate_series(v_from, v_month, interval '1 month')::date m
  )
  select jsonb_build_object(
    'total',        count(*),
    'drafts',       (select count(*) from epc_applications x where x.epc_business_id = v_biz and x.status::text = 'draft'
                        and (x.created_at at time zone 'Asia/Kolkata')::date >= v_since),
    'review',       count(*) filter (where grp = 'review'),
    'approved',     count(*) filter (where grp = 'approved'),
    'rejected',     count(*) filter (where grp = 'rejected'),
    'disbursed_n',  count(*) filter (where disbursed > 0),
    'project_cost', coalesce(sum(total_project_cost), 0),
    'applied',      coalesce(sum(applied), 0),
    'sanctioned',   coalesce(sum(sanctioned_amount) filter (where grp = 'approved'), 0),
    'disbursed',    coalesce(sum(disbursed), 0),
    'tat_days',     round(avg(extract(epoch from approved_at - sent_at) / 86400) filter (where grp = 'approved' and approved_at > sent_at), 1),
    'by_lender',    (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'total', t, 'sanctioned', s) order by t desc), '[]'::jsonb)
                       from (select approved_lender k, count(*) t, coalesce(sum(sanctioned_amount), 0) s
                               from g where grp = 'approved' and approved_lender is not null group by 1) s),
    'monthly',      (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(ms.m, 'YYYY-MM'), 'total', coalesce(t, 0), 'approved', coalesce(ap, 0)) order by ms.m), '[]'::jsonb)
                       from ms left join (select date_trunc('month', d)::date m, count(*) t, count(*) filter (where grp = 'approved') ap
                                            from g group by 1) x on x.m = ms.m)
  ) into v_loans from g;

  return jsonb_build_object(
    'since', case when p_months is null then null else to_char(v_since, 'YYYY-MM-DD') end,
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'leads', v_leads, 'quotes', v_quotes, 'projects', v_projects, 'invoices', v_invoices, 'loans', v_loans);
end $$;
revoke execute on function public.epc_insights(int) from public, anon;
grant execute on function public.epc_insights(int) to authenticated;

-- The filed loans of the EPCs new to the portal become projects (as the switch on an
-- EPC profile did).
do $$
declare b record;
begin
  for b in select x.id from public.epc_business x
            where coalesce(x.business_type::text, '') <> 'admin' and not coalesce(x.is_demo, false)
              and not exists (select 1 from public.epc_subscriptions s where s.business_id = x.id and s.portal_v2) loop
    perform epc_projects_from_loans(b.id);
  end loop;
end $$;
