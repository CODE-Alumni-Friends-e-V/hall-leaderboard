-- Sync state lives on the connection, and completed weeks are materialised.
--
-- oauth_tokens.last_sync_at / last_sync_error: every attempt, success or
--   failure, is recorded on the token row. The nudge decides "is this member
--   due" from here instead of scanning daily_metrics, and /me can say "last
--   tried" separately from "last data".
-- oauth_tokens.sync_lease_until: a sync claims the row with one conditional
--   update before touching the provider, so two overlapping runs (the TV and
--   a phone are enough) never refresh the same WHOOP token twice — WHOOP
--   invalidates the old refresh token on use, so the loser used to kill the
--   connection.
-- apple_pairings.expires_at: bearer tokens stop being forever.
-- weekly_honors: one row per completed Monday–Sunday week, recomputed by the
--   daily cron. The Hall of Fame reads this instead of the whole history on
--   every TV refresh.

begin;

alter table oauth_tokens add column if not exists last_sync_at timestamptz;
alter table oauth_tokens add column if not exists last_sync_error text;
alter table oauth_tokens add column if not exists sync_lease_until timestamptz;

alter table apple_pairings add column if not exists expires_at timestamptz;

create table if not exists weekly_honors (
  week_start date primary key,
  user_id text not null references users(id) on delete cascade,
  points integer not null,
  computed_at timestamptz not null default now()
);

commit;
