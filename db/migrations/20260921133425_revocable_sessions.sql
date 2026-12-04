-- Apply before deploying version-3 session cookies. Existing v2 cookies require
-- a fresh sign-in; no member data or provider connection is removed.
begin;

create table if not exists sessions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists sessions_user_id_idx on sessions(user_id);
create index if not exists sessions_expires_at_idx on sessions(expires_at);
alter table sessions enable row level security;
revoke all on sessions from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on sessions from %I', r);
    end if;
  end loop;
end $$;

commit;
