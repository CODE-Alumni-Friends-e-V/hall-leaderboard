-- University sign-in via Supabase Auth.
--
-- users.auth_id holds the Supabase Auth user id of the verified university
-- Google account. It anchors the membership: any device, any watch, signing
-- in with the university account finds the same member. One account, one
-- membership (unique). Members from before university sign-in keep null.

begin;

alter table users add column if not exists auth_id text unique;

commit;
