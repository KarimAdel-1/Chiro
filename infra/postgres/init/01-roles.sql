-- Database roles (design.md "Row-level security"). Run as a superuser against the target database.
--   app_migrator: owns the schema and runs migrations.
--   app_user:     what the applications connect as; it does NOT own tables, so RLS applies.
-- These passwords are for local development only. Production credentials come from the host's secret store.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_migrator') THEN
    CREATE ROLE app_migrator LOGIN PASSWORD 'app_migrator';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_user';
  END IF;
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO app_migrator', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO app_user', current_database());
END
$$;

-- pgvector (ADR-003, ADR-022): needs a superuser, so it's created here, before migrations.
-- Skipped where the binaries aren't installed (the embedded test server); migration 0009 then
-- leaves out the embedding columns.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END
$$;

-- pg-boss (job queue) manages its own schema, owned by app_user so it can create queue partitions.
-- It holds job IDs only, never candidate content; handlers load data through withWorkspace.
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION app_user;
ALTER SCHEMA public OWNER TO app_migrator;
GRANT USAGE ON SCHEMA public TO app_user;
