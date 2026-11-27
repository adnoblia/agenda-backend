#!/usr/bin/env bash
# Restores the newest backup into a scratch database and checks that the tables and
# the row-level security policies came back. Run it regularly: an untested backup is a hope.
#
#   SCRATCH_URL=postgres://owner:...@host/agenda_restore_check BACKUP_DIR=/var/backups/agenda ./scripts/restore-check.sh
set -euo pipefail

: "${SCRATCH_URL:?set SCRATCH_URL to an empty, disposable database}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"

latest="$(ls -1t "$BACKUP_DIR"/agenda-*.dump | head -n 1)"
pg_restore --clean --if-exists --no-owner --dbname "$SCRATCH_URL" "$latest"

tables="$(psql "$SCRATCH_URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
policies="$(psql "$SCRATCH_URL" -tAc "SELECT count(*) FROM pg_policies")"
echo "restored $latest: $tables tables, $policies row-level security policies"
if [ "$tables" -lt 10 ] || [ "$policies" -lt 10 ]; then
  echo "restore check FAILED: the schema is incomplete" >&2
  exit 1
fi
