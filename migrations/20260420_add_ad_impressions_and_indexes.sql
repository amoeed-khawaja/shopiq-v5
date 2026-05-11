-- Analytics foundation for ad-wise reporting and fast time filtering.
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
  on public.ad_impressions (created_at desc);

create index if not exists idx_ad_impressions_category_created_at
  on public.ad_impressions (category, created_at desc);

create index if not exists idx_ad_impressions_ad_path_created_at
  on public.ad_impressions (ad_path, created_at desc);

create index if not exists idx_zone_events_created_at
  on public.zone_events (created_at desc);

create index if not exists idx_zone_events_user_id_created_at
  on public.zone_events (user_id, created_at desc);
