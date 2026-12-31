#!/bin/bash
# Bootstrap inicial (primeira instalação): banco + serviço + Nginx + HTTPS.
# Uso: sudo bash scripts/bootstrap.sh
# Variáveis: APP_DIR, REPO, SERVICE, PORT, DOMAIN (padrão maps.kayque.site)
set -euo pipefail
APP_DIR="${APP_DIR:-/home/kayquedev/sgp}"
REPO="${REPO:-https://github.com/kayquedev/LaboratorioBPA.git}"
SERVICE="${SERVICE:-sgp}"
PORT="${PORT:-4000}"
DOMAIN="${DOMAIN:-maps.kayque.site}"
[ "$(id -u)" = 0 ] || { echo "Rode com sudo." >&2; exit 1; }

if [ ! -d "$APP_DIR/.git" ]; then
  git clone "$REPO" "$APP_DIR"
fi
cd "$APP_DIR"
npm ci --omit=dev
npm run migrate

cp scripts/sgp.service "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
systemctl enable --now "$SERVICE"

cp scripts/nginx-maps.conf "/etc/nginx/sites-available/$DOMAIN"
ln -sfn "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
nginx -t && systemctl reload nginx

echo "Próximos passos:"
echo "  1. DNS: $DOMAIN -> IP desta VPS"
echo "  2. sudo certbot --nginx -d $DOMAIN"
echo "  3. Admin inicial: SEED_ADMIN_CPF=... SEED_ADMIN_PASSWORD=... npm run seed (apenas no bootstrap)"
echo "  4. Publicar o APK em public/downloads/kode-maps/ (ver docs/DEPLOY.md)"
