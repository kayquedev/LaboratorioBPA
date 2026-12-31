# KODE Maps — Deploy (maps.kayque.site)

O portal/backend roda na VPS Linux com PostgreSQL, systemd e Nginx + HTTPS.
O APK é compilado pelo EAS e hospedado em `public/downloads/kode-maps/`.

## Endereços

- `https://maps.kayque.site/` — login do portal
- `https://maps.kayque.site/kode-maps/` — painel
- `https://maps.kayque.site/kode-maps/api/` — API
- `https://maps.kayque.site/downloads/kode-maps/` — página de versões/download do APK
- Base configurada no APK: `https://maps.kayque.site/kode-maps`

## Primeira instalação

```bash
sudo bash scripts/setup-db.sh          # role + banco + segredos fora do git
sudo bash scripts/bootstrap.sh         # clone, migrate, systemd, Nginx
sudo certbot --nginx -d maps.kayque.site
SEED_ADMIN_CPF=... SEED_ADMIN_PASSWORD=... npm run seed   # apenas no bootstrap
```

## Release

```bash
sudo -E bash scripts/deploy.sh <SHA-ou-branch>
```

O script faz backup do banco (`pg_dump`), checkout da release, `npm ci` pelo
lockfile, `npm run migrate` (migrações versionadas em `db/migrations/`),
reinicia o serviço e verifica `GET /health`. Em falha, restaura a release
anterior com `git checkout <SHA>` + `npm ci` + restart. Migrações são
aditivas; rollback de banco só é necessário se a migração mudar dados.

## Backup

```bash
# cron diário: 0 3 * * * /home/kayquedev/sgp/scripts/backup.sh
```

## APK

```powershell
cd app
npx eas-cli login
npx eas-cli build --platform android --profile preview
```

Depois de concluir, copie o APK para `public/downloads/kode-maps/` e atualize
`manifest.json` (versão, versionCode, tamanho, SHA-256, data). O painel lê
`GET /kode-maps/api/versao-apk`. Incremente `versionCode` a cada distribuição.

## Pendências de infraestrutura (não inventadas)

- IP/usuário/chave SSH da VPS e DNS de `maps.kayque.site` — confirmar antes do deploy.
- Conta/projeto EAS e `projectId` — vincular com `eas build:configure`.
- Camada Rua (OSM) proíbe download em massa: usar só para conferência local;
  satélite/relevo (Esri) exigem verificação de licença para uso offline.
