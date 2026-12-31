#!/bin/bash
# Backup diário do PostgreSQL (cron: 0 3 * * * /home/kayquedev/sgp/scripts/backup.sh)
set -euo pipefail
ENV_FILE="${ENV_FILE:-/home/kayquedev/sgp-secrets/backend.env}"
BACKUP_DIR="${BACKUP_DIR:-/home/kayquedev/backups}"
[ -f "$ENV_FILE" ] || { echo "ERRO: $ENV_FILE não existe." >&2; exit 1; }
set -a; . "$ENV_FILE"; set +a
mkdir -p "$BACKUP_DIR"
pg_dump "$SGP_DATABASE_URL" -f "$BACKUP_DIR/sgp-$(date +%Y%m%d-%H%M%S).sql"
find "$BACKUP_DIR" -name 'sgp-*.sql' -mtime +14 -delete
echo "Backup ok."
