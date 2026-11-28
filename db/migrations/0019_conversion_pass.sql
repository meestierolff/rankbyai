-- Conversion pass (28 Nov 2026): wide free checks, spend per workspace and per reference, and one
-- server-side row per funnel action.

-- ───────────────────────── free check: the area it covers ─────────────────────────
-- Miles from the business to the edge of the grid, as the visitor chose it (null on checks made
-- before this column: those were one point at the business).
alter table public.free_checks add column radius_miles numeric(5, 2) check (radius_miles is null or (radius_miles > 0 and radius_miles <= 50));

-- ───────────────────────── prospect reports: the area they cover ─────────────────────────
-- Reports made before this column were 2-mile grids (the old fixed radius); new batches default to a
-- 10-mile service area, chosen per batch.
alter table public.prospect_batches add column radius_miles numeric(5, 2) not null default 2 check (radius_miles > 0 and radius_miles <= 50);
alter table public.prospect_batches alter column radius_miles set default 10;

-- ───────────────────────── spend_log: who and what it was for ─────────────────────────
-- workspace_id: the daily house-spend guard per workspace. ref: what the spend belongs to beyond one
-- scan (a prospect batch, a free check), so a cost per delivered report can be read from spend_log
-- alone, including lookups that have no scan.
alter table public.spend_log
  add column workspace_id uuid references public.workspaces (id) on delete set null,
  add column ref text check (ref is null or char_length(ref) <= 120);
create index spend_log_ws_day_idx on public.spend_log (workspace_id, day) where workspace_id is not null;
create index spend_log_ref_idx on public.spend_log (ref) where ref is not null;
update public.spend_log l set workspace_id = s.workspace_id from public.scans s where l.scan_id = s.id and l.workspace_id is null;

-- ───────────────────────── funnel events ─────────────────────────
-- One row per action, written only by the server. dedupe_key is unique, so "fires once per action"
-- is a database rule: a second insert for the same action is ignored, and only the request whose
-- insert went in forwards the event to the analytics products.
create table public.funnel_events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name in (
    'free_check_started', 'free_check_completed', 'signup_completed', 'keys_connected',
    'first_scan_completed', 'report_shared', 'checkout_started', 'purchase_completed'
  )),
  dedupe_key text not null unique check (char_length(dedupe_key) <= 200),
  day date not null default (now() at time zone 'utc')::date,
  workspace_id uuid references public.workspaces (id) on delete set null,
  plan text check (plan is null or char_length(plan) <= 40),
  amount_cents int check (amount_cents is null or amount_cents >= 0),
  utm_source text check (utm_source is null or char_length(utm_source) <= 200),
  utm_medium text check (utm_medium is null or char_length(utm_medium) <= 200),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 200),
  props jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index funnel_events_day_idx on public.funnel_events (day, name);
alter table public.funnel_events enable row level security;
revoke all on public.funnel_events from anonymous, authenticated;
grant all on public.funnel_events to service_role;
create policy service_all on public.funnel_events for all to service_role using (true) with check (true);

-- The funnel per day and per utm_source (null = no campaign recorded), for the admin page and SQL.
create view public.funnel_daily with (security_invoker = true) as
select
  e.day,
  coalesce(e.utm_source, '(none)') as utm_source,
  count(*) filter (where e.name = 'free_check_started') as free_check_started,
  count(*) filter (where e.name = 'free_check_completed') as free_check_completed,
  count(*) filter (where e.name = 'signup_completed') as signup_completed,
  count(*) filter (where e.name = 'keys_connected') as keys_connected,
  count(*) filter (where e.name = 'first_scan_completed') as first_scan_completed,
  count(*) filter (where e.name = 'report_shared') as report_shared,
  count(*) filter (where e.name = 'checkout_started') as checkout_started,
  count(*) filter (where e.name = 'purchase_completed') as purchase_completed,
  coalesce(sum(e.amount_cents) filter (where e.name = 'purchase_completed'), 0)::bigint as revenue_cents
from public.funnel_events e
group by e.day, coalesce(e.utm_source, '(none)');
revoke all on public.funnel_daily from public, anonymous, authenticated;
grant select on public.funnel_daily to service_role;

-- Workspaces that already did a step before the funnel was measured: their row is written now, on the
-- date it happened, so a later scan or key does not count as their "first".
insert into public.funnel_events (name, dedupe_key, day, workspace_id, created_at)
select 'first_scan_completed', 'first_scan_completed:' || s.workspace_id, (min(s.finished_at) at time zone 'utc')::date, s.workspace_id, min(s.finished_at)
  from public.scans s
 where s.status in ('done', 'partial') and s.finished_at is not null and s.workspace_id <> '00000000-0000-4000-8000-00000000fc02'
 group by s.workspace_id
on conflict (dedupe_key) do nothing;
insert into public.funnel_events (name, dedupe_key, day, workspace_id, created_at)
select 'keys_connected', 'keys_connected:' || c.workspace_id, (min(c.created_at) at time zone 'utc')::date, c.workspace_id, min(c.created_at)
  from public.api_credentials c
 where c.status = 'valid'
 group by c.workspace_id
on conflict (dedupe_key) do nothing;

notify pgrst, 'reload schema';
