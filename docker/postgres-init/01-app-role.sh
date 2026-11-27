#!/bin/bash
# Creates the role the application connects as. It is NOT a superuser and does
# NOT bypass row-level security, so tenant isolation is enforced by PostgreSQL.
# Migrations keep running as the owner (agenda), which can change the schema.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-EOSQL
  CREATE ROLE agenda_app LOGIN PASSWORD 'agenda_app' NOSUPERUSER NOBYPASSRLS;
EOSQL

for db in agenda agenda_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<-EOSQL
    GRANT CONNECT ON DATABASE $db TO agenda_app;
    GRANT USAGE ON SCHEMA public TO agenda_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO agenda_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO agenda_app;
EOSQL
done
