-- Governance: an admin who can rename, hide and remove, and a display switch.
--
-- users.is_admin: set by hand for the first admin (see README, "First admin").
-- users.public_display: every member is shown on the TV, the boards and the
--   Hall by default; an admin can hide someone temporarily
--   without deleting them. A hidden member still sees everything on /me.
-- users.public_display_at: when an admin last changed the switch.

begin;

alter table users add column if not exists is_admin boolean not null default false;
alter table users add column if not exists public_display boolean not null default true;
alter table users add column if not exists public_display_at timestamptz;

commit;
