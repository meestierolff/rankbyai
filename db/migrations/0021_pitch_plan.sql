-- Pitch plan (conversion brief 2b, 29 Nov 2026): every month a fixed number of ready-to-send, white-label
-- prospect reports for an agency, each for a local business pre-screened for a visible gap. Delivery
-- code: src/lib/pitch. Reports are ordinary prospect batches (src/lib/prospects/batch.ts).
--
-- House spend for the plan runs under its own funding value, 'plan', with its own daily cap: it never
-- uses a workspace's scan credits, and it does not share the included-scan cap with pack buyers.

-- ───────────────────────── funding 'plan' ─────────────────────────
alter table public.scans drop constraint scans_funding_check,
  add constraint scans_funding_check check (funding in ('byok', 'credits', 'free', 'internal', 'plan'));
alter table public.audits drop constraint audits_funding_check,
  add constraint audits_funding_check check (funding in ('byok', 'credits', 'free', 'internal', 'plan'));
alter table public.prospect_batches drop constraint prospect_batches_funding_check,
  add constraint prospect_batches_funding_check check (funding in ('byok', 'credits', 'plan'));
alter table public.spend_log drop constraint spend_log_funding_check,
  add constraint spend_log_funding_check check (funding in ('credits', 'free', 'internal', 'plan'));

-- ───────────────────────── screening workspace ─────────────────────────
-- Candidates are screened in a system workspace with no members (like the free check's), so the
-- businesses that do not pass never appear in an agency's own list. Row-level security shows it to nobody.
insert into public.profiles (id, email)
values ('00000000-0000-4000-8000-0000000071c1', 'pitch-screening@system.rankbyai.invalid')
on conflict (id) do nothing;
insert into public.workspaces (id, owner_id, name)
values ('00000000-0000-4000-8000-0000000071c2', '00000000-0000-4000-8000-0000000071c1', 'Pitch plan screening (system, no members)')
on conflict (id) do nothing;

-- ───────────────────────── plans ─────────────────────────
create table public.pitch_plans (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  tier text not null check (tier in ('pitch_10', 'pitch_30')),
  reports_per_month int not null check (reports_per_month between 1 and 100),
  status text not null default 'active' check (status in ('active', 'past_due', 'canceled')),
  -- 'admin': switched on by the operator (/admin); 'stripe': a subscription.
  source text not null check (source in ('admin', 'stripe')),
  -- Setup, once: what to find, where, and the agency's brand on every report.
  niches text[] not null default '{}' check (cardinality(niches) <= 3),
  city text check (city is null or char_length(city) between 2 and 120),
  country text not null default 'US' check (country ~ '^[A-Z]{2}$'),
  radius_miles numeric(5, 2) not null default 10 check (radius_miles > 0 and radius_miles <= 50),
  brand_name text check (brand_name is null or char_length(brand_name) between 1 and 80),
  brand_color text check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$'),
  brand_website text check (brand_website is null or (brand_website ~ '^https?://' and char_length(brand_website) <= 300)),
  logo_url text check (logo_url is null or (logo_url ~ '^https://' and char_length(logo_url) <= 500)),
  -- The current month of the plan, and the unused reports carried into it from the month before.
  period_start timestamptz not null,
  period_end timestamptz not null,
  rollover int not null default 0 check (rollover >= 0),
  stripe_subscription_id text unique,
  stripe_customer_id text,
  -- Search results per niche, reused for a week: { "<niche>": { "fetched_at": iso, "items": [...] } }.
  candidates jsonb not null default '{}'::jsonb,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end > period_start)
);

-- One slot = one report of the month. 'auto' slots are filled by screening; 'named' ones by a
-- business the agency names itself. Only 'delivered' and the slots still at work use up the month:
-- 'unfilled' (nothing with a gap found within the slot's cost cap) and 'failed' do not.
create table public.pitch_slots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  period_start timestamptz not null,
  kind text not null check (kind in ('auto', 'named')),
  status text not null default 'queued' check (status in ('queued', 'screening', 'building', 'delivered', 'unfilled', 'failed')),
  niche text not null check (char_length(niche) between 2 and 80),
  named jsonb,
  business jsonb,
  gap jsonb,
  screened int not null default 0,
  scan_ids uuid[] not null default '{}',
  refs text[] not null default '{}',
  batch_id uuid references public.prospect_batches (id) on delete set null,
  report_slug text,
  spent_usd numeric(10, 5) not null default 0,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index pitch_slots_workspace_period_idx on public.pitch_slots (workspace_id, period_start);
create index pitch_slots_batch_idx on public.pitch_slots (batch_id) where batch_id is not null;

-- Businesses already screened for an agency: never pitched twice, and not screened again for 90 days.
create table public.pitch_screened (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  cid text not null,
  passed boolean not null,
  slot_id uuid references public.pitch_slots (id) on delete set null,
  screened_at timestamptz not null default now(),
  primary key (workspace_id, cid)
);

alter table public.pitch_plans enable row level security;
alter table public.pitch_slots enable row level security;
alter table public.pitch_screened enable row level security;
-- No default privileges carry over to a new table (0016): the server's grant and policy are stated again.
grant all on public.pitch_plans, public.pitch_slots, public.pitch_screened to service_role;
create policy service_all on public.pitch_plans for all to service_role using (true) with check (true);
create policy service_all on public.pitch_slots for all to service_role using (true) with check (true);
create policy service_all on public.pitch_screened for all to service_role using (true) with check (true);
grant select on public.pitch_plans, public.pitch_slots to authenticated;
create policy pitch_plans_member_read on public.pitch_plans for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy pitch_slots_member_read on public.pitch_slots for select to authenticated
  using (private.is_workspace_member(workspace_id));

notify pgrst, 'reload schema';
