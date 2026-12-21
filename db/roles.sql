-- ============================================================================
-- Termly: database roles (run ONCE per database server, as an admin user)
-- ----------------------------------------------------------------------------
-- Two roles are used:
--   * the OWNER role runs migrations and owns every table (on Supabase this is
--     the built-in "postgres" user; locally it is "sms_owner").
--   * "sms_app" is the role the web application connects as at runtime. It is
--     NOT the owner of any table, so every Row-Level Security policy applies to
--     it. It cannot create, drop or alter tables, and it has no access to
--     sessions or login history except through narrow functions.
--
-- Replace the password before running. Never commit a real password.
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'sms_app') then
    create role sms_app login password 'CHANGE_ME_app_password' nobypassrls nocreatedb nocreaterole;
  end if;
end $$;
