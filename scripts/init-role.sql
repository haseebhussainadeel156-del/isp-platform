-- Creates the restricted application role used by DATABASE_URL.
-- RLS policies are strictly enforced on this role (NOSUPERUSER, NOBYPASSRLS).
-- Safe to run multiple times (idempotent).
--
-- For production, change the password immediately after creating the role:
--   ALTER ROLE isp_app WITH PASSWORD '<strong-random-password>';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    CREATE ROLE isp_app LOGIN PASSWORD 'isp_app_dev_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
