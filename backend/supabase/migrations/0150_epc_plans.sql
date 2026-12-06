-- 0150 · The Partner Portal plans (07/12/2026): Pro (free) / Max / Ultra.
-- Each EPC's plan sits on its subscription row next to CC's switches; the main
-- admin picks it on the EPC profile (SubscriptionCard). No row, or no pick = Pro.
-- What each plan opens is in the app (admin/src/lib/subscription.ts); for now only
-- the demo EPC (is_demo) is on the plans. The row's existing read / admin policies
-- (0128) cover the new column.

alter table public.epc_subscriptions
  add column if not exists plan text not null default 'pro';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'epc_subscriptions_plan_check') then
    alter table public.epc_subscriptions
      add constraint epc_subscriptions_plan_check check (plan in ('pro', 'max', 'ultra'));
  end if;
end $$;
