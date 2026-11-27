#!/usr/bin/env bash
# Logical backup of the production database, in PostgreSQL's custom format (compressed,
# restorable selectively with pg_restore). Run daily from cron or the platform's scheduler.
#
#   DATABASE_URL=postgres://owner:...@host/agenda BACKUP_DIR=/var/backups/agenda \
#   RETAIN_DAYS=14 ./scripts/backup-db.sh
#
# Use the owner role here, not the application role: a backup must read every business.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETAIN_DAYS="${RETAIN_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/agenda-$stamp.dump"

pg_dump --format=custom --no-owner --file "$file" "$DATABASE_URL"
# A backup nobody can read is no backup: list its table of contents as a cheap check.
pg_restore --list "$file" > /dev/null

find "$BACKUP_DIR" -name 'agenda-*.dump' -mtime "+$RETAIN_DAYS" -delete
echo "backup written: $file"
