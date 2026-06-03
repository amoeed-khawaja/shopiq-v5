-- =============================================================================
-- ShopIQ — Dashboard seed data (meaningful retail analytics narrative)
-- =============================================================================
-- Prerequisites: run migrations/20260420_full_project_schema.sql first.
-- Run in Supabase SQL Editor (or psql). Safe to re-run: removes prior seed rows.
--
-- Business story this data tells:
--   • 30-day store traffic with weekend peaks and lunch-hour spikes
--   • Four departments (Electronics, Fashion, Grocery, Sports) with distinct curves
--   • ~48 recognized shoppers (user1–user48) — drives Active Users KPIs
--   • Ad impressions aligned to real /asset/ads paths and age/gender cohorts
--   • Top campaigns identifiable (ENGINE sale, Nike headphones, kids promos)
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Optional cleanup (seed-scoped only)
-- ---------------------------------------------------------------------------
delete from public.ad_impressions
where user_id ~ '^user[0-9]+$'
   or created_at >= now() - interval '45 days';

delete from public.zone_events
where user_id ~ '^user[0-9]+$'
   or created_at >= now() - interval '45 days';

delete from public.dominant_category_snapshots
where created_at >= now() - interval '45 days';

delete from public.user_interests where user_id ~ '^user[0-9]+$';
delete from public.user_descriptors where user_id ~ '^user[0-9]+$';
delete from public.users where id ~ '^user[0-9]+$';

delete from public.ads where asset_url like '/asset/ads/%seed%'
   or asset_url in (
     '/asset/ads/adults/male/ENGINE-Winter-Sale-Biggest-Western-Wear-Sale-of-the-Year-2024.webp',
     '/asset/ads/adults/male/watch_mag.jpg',
     '/asset/ads/young adults/nike-shoes-instagram-ad-design-template-1a1d4813b7be15c671dfa492a053d37a_screen.jpg',
     '/asset/ads/young adults/r-9500-headphone-ronin.jpg.webp',
     '/asset/ads/kids/hopscotch.jpg',
     '/asset/ads/teen/Samsung-Galaxy-S25-FE-Arrives-in-Pakistan-.jpg',
     '/asset/ads/senior adults/watch_mag.jpg',
     '/asset/ads/common/Sundaytimes-800x534-3.webp'
   );

delete from public.zones where slug in (
  'seed_electronics', 'seed_fashion', 'seed_grocery', 'seed_sports'
);
delete from public.cameras where id = 'a0000000-0000-4000-8000-000000000002';
delete from public.locations where id = 'a0000000-0000-4000-8000-000000000001';

-- ---------------------------------------------------------------------------
-- Store layout (location → camera → zones)
-- ---------------------------------------------------------------------------
insert into public.locations (id, name, created_at)
values (
  'a0000000-0000-4000-8000-000000000001',
  'ShopIQ Flagship — Main Floor',
  now() - interval '90 days'
);

insert into public.cameras (id, location_id, name, created_at)
values (
  'a0000000-0000-4000-8000-000000000002',
  'a0000000-0000-4000-8000-000000000001',
  'Entrance Overhead Cam',
  now() - interval '90 days'
);

insert into public.zones (
  id, camera_id, name, slug, zone_category, store_name,
  color, stroke, points, sort_order, created_at, updated_at
) values
(
  'b0000000-0000-4000-8000-000000000201',
  'a0000000-0000-4000-8000-000000000002',
  'Electronics — Tech Corner',
  'seed_electronics',
  'Electronics',
  'Tech Corner',
  'rgba(74, 222, 128, 0.25)', '#4ade80',
  '[[0,0],[0.245,0],[0.245,0.245],[0,0.245]]'::jsonb,
  1, now() - interval '90 days', now()
),
(
  'b0000000-0000-4000-8000-000000000202',
  'a0000000-0000-4000-8000-000000000002',
  'Fashion — Style Hub',
  'seed_fashion',
  'Fashion',
  'Style Hub',
  'rgba(59, 130, 246, 0.25)', '#3b82f6',
  '[[0.755,0],[1,0],[1,0.245],[0.755,0.245]]'::jsonb,
  2, now() - interval '90 days', now()
),
(
  'b0000000-0000-4000-8000-000000000203',
  'a0000000-0000-4000-8000-000000000002',
  'Grocery — Fresh Mart',
  'seed_grocery',
  'Grocery',
  'Fresh Mart',
  'rgba(245, 158, 11, 0.25)', '#f59e0b',
  '[[0,0.755],[0.245,0.755],[0.245,1],[0,1]]'::jsonb,
  3, now() - interval '90 days', now()
),
(
  'b0000000-0000-4000-8000-000000000204',
  'a0000000-0000-4000-8000-000000000002',
  'Sports — Fit Arena',
  'seed_sports',
  'Sports',
  'Fit Arena',
  'rgba(168, 85, 247, 0.25)', '#a855f7',
  '[[0.755,0.755],[1,0.755],[1,1],[0.755,1]]'::jsonb,
  4, now() - interval '90 days', now()
);

-- ---------------------------------------------------------------------------
-- Shoppers (age mix mirrors a typical mall audience)
-- ---------------------------------------------------------------------------
insert into public.users (id, age_category_id, created_at, updated_at)
select
  'user' || n,
  case
    when n <= 4 then 'kids'
    when n <= 10 then 'teen'
    when n <= 22 then 'young_adults'
    when n <= 36 then 'adults'
    else 'senior_adults'
  end,
  now() - (random() * interval '60 days'),
  now() - (random() * interval '7 days')
from generate_series(1, 48) as n;

-- Interest profiles (drives personalization / future AI context)
insert into public.user_interests (user_id, category, zone_id, first_entered_at, created_at)
select
  u.id,
  cat.category,
  cat.zone_id,
  now() - (random() * interval '25 days'),
  now() - (random() * interval '25 days')
from public.users u
cross join lateral (
  values
    ('Electronics', 'b0000000-0000-4000-8000-000000000201'::uuid),
    ('Fashion',     'b0000000-0000-4000-8000-000000000202'::uuid),
    ('Grocery',     'b0000000-0000-4000-8000-000000000203'::uuid),
    ('Sports',      'b0000000-0000-4000-8000-000000000204'::uuid)
) as cat(category, zone_id)
where u.id ~ '^user[0-9]+$'
  and (
    (u.age_category_id in ('young_adults', 'adults') and cat.category in ('Electronics', 'Fashion'))
    or (u.age_category_id = 'kids' and cat.category in ('Grocery', 'Sports'))
    or (u.age_category_id = 'teen' and cat.category in ('Electronics', 'Sports'))
    or (u.age_category_id = 'senior_adults' and cat.category in ('Grocery', 'Fashion'))
  )
on conflict (user_id, category) do nothing;

-- ---------------------------------------------------------------------------
-- Ad catalog (paths match your public/asset/ads folders)
-- ---------------------------------------------------------------------------
insert into public.ads (age_category, gender, ad_category, asset_url, sort_order, is_active) values
('Adults',        'male',   'Adults',        '/asset/ads/adults/male/ENGINE-Winter-Sale-Biggest-Western-Wear-Sale-of-the-Year-2024.webp', 1, true),
('Adults',        'male',   'Adults',        '/asset/ads/adults/male/watch_mag.jpg', 2, true),
('Adults',        'female', 'Adults',        '/asset/ads/adults/female/Zellbury-Winter-Collection-2024.jpg', 3, true),
('Young Adults',  null,     'Young Adults',  '/asset/ads/young adults/nike-shoes-instagram-ad-design-template-1a1d4813b7be15c671dfa492a053d37a_screen.jpg', 1, true),
('Young Adults',  null,     'Young Adults',  '/asset/ads/young adults/r-9500-headphone-ronin.jpg.webp', 2, true),
('Kids',          null,     'Kids',          '/asset/ads/kids/hopscotch.jpg', 1, true),
('Teen',          null,     'Teen',          '/asset/ads/teen/Samsung-Galaxy-S25-FE-Arrives-in-Pakistan-.jpg', 1, true),
('Senior Adults', null,     'Senior Adults', '/asset/ads/senior adults/watch_mag.jpg', 1, true),
('common',        null,     'common',        '/asset/ads/common/Sundaytimes-800x534-3.webp', 1, true);

-- ---------------------------------------------------------------------------
-- Zone visits — last 30 days, department-weighted + time-of-day patterns
-- ---------------------------------------------------------------------------
insert into public.zone_events (user_id, zone_id, zone_name, event, created_at)
select
  'user' || (1 + floor(random() * 48))::int,
  z.zone_id,
  z.zone_name,
  (array[
    'enter_known', 'enter_known', 'enter_known', 'enter_known_memory',
    'enter_unknown', 'enter_uncertain'
  ])[1 + floor(random() * 6)::int],
  ts.at
from generate_series(1, 1400) as g(i)
cross join lateral (
  select
    now()
      - ((random() * 29)::int || ' days')::interval
      - ((random() * 23)::int || ' hours')::interval
      - ((random() * 59)::int || ' minutes')::interval
      as at
) ts
cross join lateral (
  select *
  from (
    values
      ('b0000000-0000-4000-8000-000000000201'::uuid, 'Electronics', 0.32),
      ('b0000000-0000-4000-8000-000000000202'::uuid, 'Fashion',     0.24),
      ('b0000000-0000-4000-8000-000000000203'::uuid, 'Grocery',     0.26),
      ('b0000000-0000-4000-8000-000000000204'::uuid, 'Sports',      0.18)
  ) as dept(zone_id, zone_name, weight)
  order by random() * (1.0 / weight)
  limit 1
) z;

-- Extra lunch-hour grocery traffic (weekdays 11:00–14:00)
insert into public.zone_events (user_id, zone_id, zone_name, event, created_at)
select
  'user' || (1 + floor(random() * 48))::int,
  'b0000000-0000-4000-8000-000000000203',
  'Grocery',
  'enter_known',
  ts.at
from generate_series(1, 220) as g(i)
cross join lateral (
  select
    date_trunc('day', now() - ((random() * 28)::int || ' days')::interval)
      + interval '11 hours'
      + (random() * interval '3 hours')
      as at
) ts
where extract(dow from ts.at) between 1 and 5;

-- Friday evening sports surge
insert into public.zone_events (user_id, zone_id, zone_name, event, created_at)
select
  'user' || (1 + floor(random() * 48))::int,
  'b0000000-0000-4000-8000-000000000204',
  'Sports',
  case when random() < 0.75 then 'enter_known' else 'enter_unknown' end,
  ts.at
from generate_series(1, 180) as g(i)
cross join lateral (
  select
    date_trunc('day', now() - ((random() * 28)::int || ' days')::interval)
      + interval '17 hours'
      + (random() * interval '4 hours')
      as at
) ts
where extract(dow from ts.at) = 5;

-- ---------------------------------------------------------------------------
-- Ad impressions — cohort-aligned, campaign-weighted (powers Ad tab + RL trends)
-- ---------------------------------------------------------------------------
insert into public.ad_impressions (ad_path, category, gender, user_id, screen, created_at)
select
  ad.path,
  ad.category,
  ad.gender,
  case when random() < 0.82 then 'user' || (1 + floor(random() * 48))::int else null end,
  'ad-runner',
  ts.at
from generate_series(1, 2200) as g(i)
cross join lateral (
  select
    now()
      - ((random() * 29)::int || ' days')::interval
      - ((random() * 23)::int || ' hours')::interval
      as at
) ts
cross join lateral (
  select *
  from (
    values
      ('/asset/ads/adults/male/ENGINE-Winter-Sale-Biggest-Western-Wear-Sale-of-the-Year-2024.webp', 'Adults',        'male',   0.28),
      ('/asset/ads/adults/male/watch_mag.jpg',                                                     'Adults',        'male',   0.12),
      ('/asset/ads/adults/female/Zellbury-Winter-Collection-2024.jpg',                             'Adults',        'female', 0.10),
      ('/asset/ads/young adults/nike-shoes-instagram-ad-design-template-1a1d4813b7be15c671dfa492a053d37a_screen.jpg', 'Young Adults', null::text, 0.18),
      ('/asset/ads/young adults/r-9500-headphone-ronin.jpg.webp',                                  'Young Adults', null::text, 0.14),
      ('/asset/ads/kids/hopscotch.jpg',                                                            'Kids',          null::text, 0.08),
      ('/asset/ads/teen/Samsung-Galaxy-S25-FE-Arrives-in-Pakistan-.jpg',                           'Teen',          null::text, 0.07),
      ('/asset/ads/senior adults/watch_mag.jpg',                                                   'Senior Adults', null::text, 0.06),
      ('/asset/ads/common/Sundaytimes-800x534-3.webp',                                             'common',        null::text, 0.07)
  ) as t(path, category, gender, weight)
  order by random() * (1.0 / weight)
  limit 1
) ad(path, category, gender, weight);

-- Weekend electronics + fashion lift
insert into public.zone_events (user_id, zone_id, zone_name, event, created_at)
select
  'user' || (1 + floor(random() * 48))::int,
  z.zone_id,
  z.zone_name,
  'enter_known',
  ts.at
from generate_series(1, 200) as g(i)
cross join lateral (
  select now()
    - ((random() * 29)::int || ' days')::interval
    - ((random() * 12 + 10)::int || ' hours')::interval
    as at
) ts
cross join lateral (
  select *
  from (
    values
      ('b0000000-0000-4000-8000-000000000201'::uuid, 'Electronics'),
      ('b0000000-0000-4000-8000-000000000202'::uuid, 'Fashion')
  ) as w(zone_id, zone_name)
  order by random()
  limit 1
) z
where extract(dow from ts.at) in (0, 6);

-- Crowd snapshots (in-store dominant cohort over time)
insert into public.dominant_category_snapshots (category, gender, created_at)
select
  cat.category,
  cat.gender,
  ts.at
from generate_series(1, 120) as g(i)
cross join lateral (
  select now() - ((random() * 29)::int || ' days')::interval - (random() * interval '12 hours') as at
) ts
cross join lateral (
  select *
  from (
    values
      ('Adults', 'male', 0.30),
      ('Young Adults', 'male', 0.22),
      ('Young Adults', 'female', 0.18),
      ('Adults', 'female', 0.15),
      ('Teen', 'male', 0.08),
      ('Kids', 'female', 0.07)
  ) as cat(category, gender, weight)
  order by random() * (1.0 / weight)
  limit 1
) cat(category, gender, weight);

commit;

-- ---------------------------------------------------------------------------
-- Quick verification (expect non-zero rows)
-- ---------------------------------------------------------------------------
-- select count(*) as users from public.users where id ~ '^user[0-9]+$';
-- select count(*) as zone_events from public.zone_events where created_at >= now() - interval '30 days';
-- select count(*) as ad_impressions from public.ad_impressions where created_at >= now() - interval '30 days';
-- select zone_name, count(*) from public.zone_events group by 1 order by 2 desc;
-- select ad_path, count(*) from public.ad_impressions group by 1 order by 2 desc limit 10;
