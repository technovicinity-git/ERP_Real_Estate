-- Application role and privileges (docs/06-DATABASE-SCHEMA.md §1, docs/09 §4).
-- Runs as the migrator, which owns every table. The app connects as a LOGIN role that is a
-- member of `nexus_app` (dev: `nexus_api`, created by infra/dev/postgres/init); it is never
-- an owner or superuser, so row-level security always applies to it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nexus_app') THEN
    CREATE ROLE nexus_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
-- Only explicitly granted roles may use the public schema.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO nexus_app;
--> statement-breakpoint
-- Every table/sequence the migrator creates from now on is usable by the app role.
-- No TRUNCATE, REFERENCES or TRIGGER; DDL stays with the migrator.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexus_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO nexus_app;
