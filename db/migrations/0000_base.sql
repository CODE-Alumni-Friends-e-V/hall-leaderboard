-- The pre-history schema, so `npm run db:migrate` can bring an EMPTY database
-- all the way up. Every table here is exactly what the app had before 0001
-- (single Google device, one row per member and day); 0001 onwards evolve
-- it. On a database that already exists nothing here changes anything.

begin;

create table if not exists users (
  id             text primary key,
  display_name   text not null,
  avatar_emoji   text not null default '🐣',
  google_user_id text unique,
  created_at     timestamptz not null default now(),
  birth_date     date,
  avatar_options jsonb
);

create table if not exists oauth_tokens (
  user_id          text primary key references users(id) on delete cascade,
  refresh_token    text not null,
  access_token     text,
  token_expires_at timestamptz,
  granted_scopes   text[] not null default '{}',
  connected_at     timestamptz not null default now()
);

create table if not exists daily_metrics (
  user_id              text not null references users(id) on delete cascade,
  date                 date not null,
  steps                integer,
  active_zone_minutes  integer,
  resting_heart_rate   integer,
  sleep_minutes        integer,
  sleep_efficiency     real,
  deep_minutes         integer,
  rem_minutes          integer,
  hrv_daily_rmssd      real,
  breathing_rate       real,
  vo2max_estimate      real,
  synced_at            timestamptz not null default now(),
  primary key (user_id, date)
);

commit;
