#!/usr/bin/env bash
# Nexora Auto Pro - atualiza a VPS com a última versão do GitHub: servidor (vps-backend) + site (main) + migrações.
# Uso (como root):  bash update.sh        (idempotente; faz cópia de segurança do código antes)
set -euo pipefail
REPO=https://github.com/Claudiosadasd/ddd.git
APP=/opt/nexora/server
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

echo "==> 1/5 A descarregar a versão mais recente do GitHub"
git clone -q --depth 1 -b vps-backend "$REPO" "$T/srv"
test -f "$T/srv/server/lib/stripe.js" || { echo "ERRO: o GitHub não tem o módulo Stripe."; exit 1; }

echo "==> 2/5 Cópia de segurança e novo código do servidor"
BK=/opt/nexora/backup-code-$(date +%Y%m%d%H%M%S)
mkdir -p "$BK" && ( cd "$APP" && tar --exclude=node_modules -cf - . ) | ( cd "$BK" && tar xf - )
ls -dt /opt/nexora/backup-code-* 2>/dev/null | tail -n +4 | xargs -r rm -rf
OLDLOCK=$(md5sum "$APP/package-lock.json" | cut -d' ' -f1)
rm -rf "$APP/lib" "$APP/scripts" "$APP/migrate" "$APP/deploy"
( cd "$T/srv/server" && tar --exclude=node_modules --exclude=test -cf - . ) | ( cd "$APP" && tar xf - )
[ "$(md5sum "$APP/package-lock.json" | cut -d' ' -f1)" = "$OLDLOCK" ] || ( cd "$APP" && npm ci --omit=dev --no-audit --no-fund >/dev/null )
chown -R root:root /opt/nexora && chmod -R go-w /opt/nexora

echo "==> 3/5 Migração da base de dados (Stripe + opiniões)"
chmod 644 "$APP/migrate/stripe.sql" "$APP/migrate/extras.sql" "$APP/migrate/public.sql"
mkdir -p /var/lib/nexora/fotos && chown nexora:nexora /var/lib/nexora/fotos && chmod 750 /var/lib/nexora/fotos
for F in stripe extras public; do
  runuser -u nexora -- psql -d nexora -v ON_ERROR_STOP=1 -q -f "$APP/migrate/$F.sql" 2>&1 | grep -v NOTICE || true
done
test -f "$APP/lib/reviews.js" || { echo "ERRO: falta lib/reviews.js"; exit 1; }

echo "==> 4/5 Site (main)"
if [ -d /var/www/nexora/.git ]; then
  git -c safe.directory='*' -C /var/www/nexora fetch -q origin main
  git -c safe.directory='*' -C /var/www/nexora reset -q --hard origin/main
else echo "AVISO: /var/www/nexora não é um clone git; site não atualizado."; fi

echo "==> SEO/velocidade no nginx (gzip, cache, diagnóstico)"
bash "$APP/deploy/seo-nginx.sh" || echo "AVISO: ajuste do nginx não aplicado (nada foi alterado); ver acima."
bash "$APP/deploy/seo-ip.sh" || echo "AVISO: redirecionamento do IP para o domínio não aplicado; ver acima."

echo "==> Ajudante de reinício de serviços (painel de admin)"
bash "$APP/deploy/ctl.sh" || echo "AVISO: ajudante de reinício não instalado."
bash "$APP/deploy/remover-mail.sh" || echo "AVISO: remoção do correio/webmail incompleta; ver acima."

echo "==> Cópias de segurança (diária + 5 min) e estado para o painel"
bash "$APP/deploy/backups.sh" || echo "AVISO: as cópias de segurança não ficaram instaladas; ver acima."
[ -f /etc/nexora/rclone.conf ] && { bash "$APP/deploy/backup-drive.sh" instalar || echo "AVISO: envio para o Google Drive não ficou instalado."; }

echo "==> Sincronização automática (site + admin + servidor)"
NX_FROM_UPDATE=1 bash "$APP/deploy/auto-sync.sh" --install >/dev/null 2>&1 || echo "AVISO: sincronização automática não instalada."
install -d /var/lib/nexora-sync && git -C "$T/srv" rev-parse HEAD > /var/lib/nexora-sync/server.rev

echo "==> 5/5 A reiniciar a API"
systemctl restart nexora-api
for i in 1 2 3 4 5 6 7 8 9 10; do curl -fsS http://127.0.0.1:3000/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/health >/dev/null || { echo "ERRO: a API não arrancou:"; journalctl -u nexora-api -n 25 --no-pager; echo "Para voltar atrás: o código antigo está em $BK"; exit 1; }
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:3000/functions/v1/stripe-webhook -d '{}')
echo "    API ok · webhook Stripe responde $CODE (503 = ainda sem chaves; 400 = pronto)"
echo "ATUALIZADO."
# fim
