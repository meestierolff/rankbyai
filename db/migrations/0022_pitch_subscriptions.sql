-- Pitch plan, slice B (29 Nov 2026): the plan as a monthly Stripe subscription ($49 for 10 reports,
-- $99 for 30). Code: src/lib/pitch/subscription.ts, src/lib/checkout.ts, src/lib/stripe-webhook.ts.
--
-- The first payment is an order like any other (it feeds the funnel and the admin list). It never
-- touches the lifetime ladder: the sold counter and seat numbers count product_key = 'lifetime' only.
-- Renewals are not orders: they move the plan to its next month (pitch_plans.period_start/end).

alter table public.orders drop constraint orders_product_key_check,
  add constraint orders_product_key_check check (product_key in ('lifetime', 'pack_25', 'pack_100', 'pitch_10', 'pitch_30'));
alter table public.orders add column stripe_subscription_id text;
create index orders_subscription_idx on public.orders (stripe_subscription_id) where stripe_subscription_id is not null;

-- Cancelled by the agency: the plan stays on until the end of the month paid for, then ends.
alter table public.pitch_plans add column cancel_at_period_end boolean not null default false;

notify pgrst, 'reload schema';
