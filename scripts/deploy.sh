#!/bin/bash
# Deploy parametrizado do portal SGP (inclui o módulo Kode Maps).
# Uso: sudo -E bash scripts/deploy.sh [SHA|branch]
# Variáveis (ambiente ou /etc/kode-maps.env):
#   APP_DIR=/home/kayquedev/sgp  REPO=https://github.com/kayquedev/LaboratorioBPA.git
#   SERVICE=sgp  PORT=4000  BACKUP_DIR=/home/kayquedev/backups
# Não apaga nada existente: faz backup do banco, checkout da release,
# npm ci pelo lockfile, migrações versionadas e verifica /health.
set -euo pipefail
REF="${1:-origin/main}"
APP_DIR="${APP_DIR:-/home/kayquedev/sgp}"
REPO="${REPO:-https://github.com/kayquedev/LaboratorioBPA.git}"
SERVICE="${SERVICE:-sgp.kayque.site}"
PORT="${PORT:-4000}"
BACKUP_DIR="${BACKUP_DIR:-/home/kayquedev/backups}"
ENV_FILE="${ENV_FILE:-/home/kayquedev/sgp-secrets/backend.env}"
STAMP="$(date +%Y%m%d-%H%M%S)"

[ -f "$ENV_FILE" ] || { echo "ERRO: $ENV_FILE não existe. Rode setup-db.sh primeiro." >&2; exit 1; }
set -a; . "$ENV_FILE"; set +a
: "${SGP_DATABASE_URL:?SGP_DATABASE_URL ausente no $ENV_FILE}"
: "${JWT_SECRET:?JWT_SECRET ausente no $ENV_FILE}"

mkdir -p "$BACKUP_DIR"
echo ">>> Backup do banco..."
pg_dump "$SGP_DATABASE_URL" -f "$BACKUP_DIR/sgp-$STAMP.sql" || { echo "ERRO: pg_dump falhou — abortando sem tocar na instalação." >&2; exit 1; }
find "$BACKUP_DIR" -name 'sgp-*.sql' -mtime +14 -delete

if [ ! -d "$APP_DIR/.git" ]; then
  echo ">>> Clonando em $APP_DIR..."
  git clone "$REPO" "$APP_DIR"
fi
cd "$APP_DIR"
git fetch origin
git checkout --detach "$REF"
SHA="$(git rev-parse HEAD)"
echo ">>> Release $SHA"

echo ">>> Dependências pelo lockfile..."
npm ci --omit=dev

echo ">>> Migrações..."
npm run migrate

echo ">>> Reiniciando $SERVICE..."
systemctl restart "$SERVICE"

echo ">>> Health..."
for i in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null; then echo "OK: /health respondeu."; break; fi
  sleep 2
  [ "$i" = 15 ] && { echo "ERRO: serviço não respondeu. Rollback: git checkout <SHA anterior> && npm ci && systemctl restart $SERVICE" >&2; exit 1; }
done
echo ">>> Deploy $SHA concluído. Backup: $BACKUP_DIR/sgp-$STAMP.sql"
