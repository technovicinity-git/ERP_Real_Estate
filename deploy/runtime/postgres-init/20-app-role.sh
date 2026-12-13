# Runs once on an empty data volume (docker-entrypoint-initdb.d; sourced by the entrypoint,
# so no `set -e`/`exit` here). Creates the application roles (docs/06-DATABASE-SCHEMA.md §1):
#   nexus_app  NOLOGIN group role that receives table privileges (migration 0000_app_role)
#   nexus_api  LOGIN role the apps use (DATABASE_URL) — not an owner or superuser, so RLS
#              always applies to it.
# Also used by packages/db integration tests so tests and dev share one role setup.
psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="${APP_DB_PASSWORD:?APP_DB_PASSWORD must be set}" <<-'EOSQL'
	CREATE ROLE nexus_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
	CREATE ROLE nexus_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT
	  PASSWORD :'app_password' IN ROLE nexus_app;
EOSQL
