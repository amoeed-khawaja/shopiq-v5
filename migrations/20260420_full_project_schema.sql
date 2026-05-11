-- Complete Supabase/Postgres schema for the ShopIQ face-recognition + analytics project.
-- Safe to run on a fresh database. Uses IF NOT EXISTS guards where practical.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Core reference tables
-- ---------------------------------------------------------------------------
create table if not exists public.age_categories (
  id text primary key,
  name text not null,
  age_min integer,
  age_max integer,
  sort_order integer not null default 0
);

insert into public.age_categories (id, name, age_min, age_max, sort_order)
values
  ('kids', 'Kids', 5, 10, 1),
  ('teen', 'Teen', 11, 15, 2),
  ('young_adults', 'Young Adults', 16, 22, 3),
  ('adults', 'Adults', 23, 35, 4),
  ('senior_adults', 'Senior Adults', 36, 50, 5)
on conflict (id) do nothing;

create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.cameras (
  id uuid primary key default gen_random_uuid(),
  location_id uuid references public.locations(id) on delete set null,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.zones (
  id uuid primary key default gen_random_uuid(),
  camera_id uuid references public.cameras(id) on delete set null,
  name text not null,
  slug text not null unique,
  zone_category text,
  store_name text,
  color text,
  stroke text,
  points jsonb not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- User identity + descriptors
-- ---------------------------------------------------------------------------
create table if not exists public.users (
  id text primary key,
  age_category_id text references public.age_categories(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_descriptors (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  descriptor jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_descriptors_user_id_created_at
  on public.user_descriptors(user_id, created_at desc);

create table if not exists public.user_interests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  category text not null,
  zone_id uuid references public.zones(id) on delete set null,
  first_entered_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, category)
);

create index if not exists idx_user_interests_user_id
  on public.user_interests(user_id);

create index if not exists idx_user_interests_category
  on public.user_interests(category);

-- ---------------------------------------------------------------------------
-- Visit / zone events with quality-state support
-- event values commonly used by app:
--   enter_known, enter_unknown, enter_uncertain, enter_low_quality
-- ---------------------------------------------------------------------------
create table if not exists public.zone_events (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default 'guest',
  zone_id uuid references public.zones(id) on delete set null,
  zone_name text not null,
  event text not null default 'enter_unknown',
  created_at timestamptz not null default now()
);

create index if not exists idx_zone_events_created_at
  on public.zone_events(created_at desc);

create index if not exists idx_zone_events_user_id_created_at
  on public.zone_events(user_id, created_at desc);

create index if not exists idx_zone_events_event_created_at
  on public.zone_events(event, created_at desc);

create index if not exists idx_zone_events_zone_name_created_at
  on public.zone_events(zone_name, created_at desc);

-- ---------------------------------------------------------------------------
-- Ad inventory + ad delivery analytics
-- ---------------------------------------------------------------------------
create table if not exists public.ads (
  id uuid primary key default gen_random_uuid(),
  age_category text not null,
  gender text,
  ad_category text,
  asset_url text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_ads_is_active_sort_order
  on public.ads(is_active, sort_order asc);

create table if not exists public.ad_impressions (
  id bigserial primary key,
  ad_path text not null,
  category text,
  gender text,
  user_id text,
  screen text default 'ad-runner',
  created_at timestamptz not null default now()
);

create index if not exists idx_ad_impressions_created_at
  on public.ad_impressions(created_at desc);

create index if not exists idx_ad_impressions_category_created_at
  on public.ad_impressions(category, created_at desc);

create index if not exists idx_ad_impressions_ad_path_created_at
  on public.ad_impressions(ad_path, created_at desc);

-- Optional snapshots table (existing in your DB context)
create table if not exists public.dominant_category_snapshots (
  id uuid primary key default gen_random_uuid(),
  category text,
  gender text,
  created_at timestamptz not null default now()
);

create index if not exists idx_dominant_category_snapshots_created_at
  on public.dominant_category_snapshots(created_at desc);

-- ---------------------------------------------------------------------------
-- Helpful analytics views
-- ---------------------------------------------------------------------------
create or replace view public.v_user_activity_daily as
select
  date_trunc('day', ze.created_at) as day_bucket,
  count(*) as total_visits,
  count(distinct case when ze.user_id <> 'guest' then ze.user_id end) as active_users
from public.zone_events ze
group by 1
order by 1 desc;

create or replace view public.v_zone_event_quality_breakdown as
select
  date_trunc('day', ze.created_at) as day_bucket,
  ze.event,
  count(*) as visits
from public.zone_events ze
group by 1, 2
order by 1 desc, 2 asc;

create or replace view public.v_ad_impressions_daily as
select
  date_trunc('day', ai.created_at) as day_bucket,
  count(*) as total_impressions,
  count(distinct ai.ad_path) as unique_ads
from public.ad_impressions ai
group by 1
order by 1 desc;

create or replace view public.v_top_ads as
select
  ai.ad_path,
  coalesce(ai.category, 'common') as category,
  count(*) as impressions
from public.ad_impressions ai
group by 1, 2
order by impressions desc;
