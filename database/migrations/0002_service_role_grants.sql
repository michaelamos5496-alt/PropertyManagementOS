-- =============================================================================
-- FIE migration 0002: table access for the service role.
--
-- Newer Supabase projects don't give the service_role key access to tables
-- created in the SQL editor. FIE uses that key only on the server and on an
-- operator's computer: scripts/backup.mjs (export / import restore points)
-- and tests/cloud/isolation.mjs (creating and removing test users). The
-- browser never has it, and anon / authenticated access is unchanged.
-- =============================================================================

begin;

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

insert into public.fie_migrations (name) values ('0002_service_role_grants');

commit;
