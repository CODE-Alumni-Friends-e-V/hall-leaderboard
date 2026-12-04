-- Lock the Supabase Data API out of the app's tables, as code.
--
-- The app talks to Postgres directly (Hyperdrive or DATABASE_URL) as the
-- `postgres` role and uses Supabase only for Auth. Nothing in `public` should
-- be reachable through PostgREST with the anon or authenticated key. This
-- file makes every project, fresh or existing, enforce that.
--
-- Two layers, either of which is enough on its own:
--   1. Row Level Security on every table, with no policies: the API roles see
--      no rows even if a grant slips back in.
--   2. No privileges for anon/authenticated on schema public, now or for
--      objects created later by the `postgres` role.
-- The role checks make the file re-runnable and let it run on a plain
-- Postgres (PGlite in the tests) where the Supabase roles do not exist.

begin;

alter table if exists users          enable row level security;
alter table if exists identities     enable row level security;
alter table if exists oauth_tokens   enable row level security;
alter table if exists daily_metrics  enable row level security;
alter table if exists apple_pairings enable row level security;
alter table if exists weekly_honors  enable row level security;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('revoke all on all functions in schema public from %I', r);
      execute format('revoke usage on schema public from %I', r);
      execute format('alter default privileges for role postgres in schema public revoke all on tables from %I', r);
      execute format('alter default privileges for role postgres in schema public revoke all on sequences from %I', r);
      execute format('alter default privileges for role postgres in schema public revoke all on functions from %I', r);
    end if;
  end loop;
end $$;

commit;

-- The two foreign keys the performance advisor found unindexed. Cascading a
-- member deletion and the Hall's join both look rows up by user.
begin;
create index if not exists identities_user_id_idx    on identities (user_id);
create index if not exists weekly_honors_user_id_idx on weekly_honors (user_id);
commit;
