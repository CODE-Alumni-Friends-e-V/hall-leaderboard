-- Server-only runtime access. Migrations keep using an owner credential.
-- A newly created role cannot log in until an operator sets its password and
-- enables LOGIN. Never put a password in this migration or a committed URI.
begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'friends_app') then
    create role friends_app nologin noinherit;
  end if;
end $$;

-- PostgreSQL defaults new roles to no administrative privileges. Supabase's
-- migration user is not a superuser and cannot ALTER SUPERUSER/REPLICATION/
-- BYPASSRLS flags, even to disable them. Validate rather than trying to strip
-- those flags from an existing, potentially unrelated role.
do $$
begin
  if exists (
    select 1 from pg_roles where rolname = 'friends_app'
      and (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls or rolinherit)
  ) then
    raise exception 'friends_app must not have administrative privileges or inheritance';
  end if;
end $$;

alter role friends_app set search_path = pg_catalog, public;
alter role friends_app set statement_timeout = '15s';
alter role friends_app set lock_timeout = '5s';
alter role friends_app set idle_in_transaction_session_timeout = '30s';

-- Do not silently reuse a privileged role with the same name.
do $$
begin
  if exists (
    select 1 from pg_auth_members
    where member = 'friends_app'::regrole
  ) or exists (
    select 1 from pg_class where relowner = 'friends_app'::regrole
  ) or has_schema_privilege('friends_app', 'public', 'CREATE') then
    raise exception 'friends_app must not own objects, inherit roles, or create in public';
  end if;
  execute format('grant connect on database %I to friends_app', current_database());
end $$;

grant usage on schema public to friends_app;

-- These are the active application tables. The retired weekly_honors table
-- needs no runtime grants; FK cascades still work when a member is deleted.
-- New tables require an explicit, reviewed grant rather than default access.
do $$
declare t text;
begin
  foreach t in array array[
    'users', 'identities', 'oauth_tokens', 'daily_metrics', 'apple_pairings', 'sessions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from friends_app', t);
    execute format('grant select, insert, update, delete on table public.%I to friends_app', t);
    execute format('drop policy if exists friends_app_server on public.%I', t);
    execute format(
      'create policy friends_app_server on public.%I to friends_app using (true) with check (true)', t
    );
  end loop;
end $$;

-- This trusted server role intentionally sees all app rows. Member ownership
-- and authorization remain enforced in the server; never expose this role to
-- browsers or add it to Supabase's anon/authenticated/authenticator roles.
commit;
