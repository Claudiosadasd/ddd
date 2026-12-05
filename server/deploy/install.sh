#!/usr/bin/env bash
# Nexora Auto Pro - instala o backend próprio na VPS (Ubuntu 24): PostgreSQL + API/Auth (Node) + nginx + cópias de segurança.
# Idempotente: pode ser executado outra vez para atualizar o código sem tocar nos dados.
# NÃO muda o site: o site continua a usar o Supabase até fazer a "mudança definitiva" (cutover).
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Execute como root."; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
cd /tmp
APP=/opt/nexora/server
ENVF=/etc/nexora/env
export DEBIAN_FRONTEND=noninteractive

echo "==> 1/7 Pacotes"
apt-get update -y >/dev/null
apt-get install -y postgresql postgresql-client nodejs npm curl openssl >/dev/null
systemctl enable --now postgresql >/dev/null

echo "==> 2/7 Utilizador de sistema e base de dados"
id nexora >/dev/null 2>&1 || useradd --system --home /opt/nexora --shell /usr/sbin/nologin nexora
pg() { runuser -u postgres -- psql -v ON_ERROR_STOP=1 -tAq "$@"; }
[ "$(pg -c "select 1 from pg_roles where rolname='nexora'")" = "1" ] || pg -c "create role nexora login createrole"
[ "$(pg -c "select 1 from pg_database where datname='nexora'")" = "1" ] || pg -c "create database nexora owner nexora"
if [ -z "$(runuser -u nexora -- psql -d nexora -tAq -c "select to_regclass('public.stands')")" ]; then
  echo "    a criar tabelas, regras de segurança e funções"
  if ! runuser -u nexora -- psql -d nexora -v ON_ERROR_STOP=1 -q --single-transaction < "$SRC/schema.sql" >/tmp/nexora-schema.log 2>&1; then
    cat /tmp/nexora-schema.log; echo "ERRO ao criar a base de dados."; exit 1
  fi
else
  echo "    base de dados já existe (mantida)"
fi

echo "==> 3/7 Código da API"
mkdir -p "$APP"
( cd "$SRC" && tar --exclude=node_modules -cf - . ) | ( cd "$APP" && tar xf - )
( cd "$APP" && npm ci --omit=dev --no-audit --no-fund >/dev/null )
chown -R root:root /opt/nexora && chmod -R go-w /opt/nexora

echo "==> 4/7 Configuração e serviço"
mkdir -p /etc/nexora
if [ ! -f "$ENVF" ]; then
  umask 077
  cat > "$ENVF" <<EOT
DATABASE_URL=postgres://nexora@/nexora?host=/var/run/postgresql
JWT_SECRET=$(openssl rand -hex 32)
PORT=3000
HOST=127.0.0.1
EOT
fi
chown root:nexora "$ENVF"; chmod 640 "$ENVF"
cat > /etc/systemd/system/nexora-api.service <<'EOT'
[Unit]
Description=Nexora Auto Pro - API
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=nexora
Group=nexora
EnvironmentFile=/etc/nexora/env
WorkingDirectory=/opt/nexora/server
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOT
systemctl daemon-reload
systemctl enable nexora-api >/dev/null 2>&1
systemctl restart nexora-api
for i in 1 2 3 4 5 6 7 8 9 10; do curl -fsS http://127.0.0.1:3000/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/health >/dev/null || { echo "ERRO: a API não arrancou:"; journalctl -u nexora-api -n 30 --no-pager; exit 1; }

echo "==> 5/7 nginx (liga /rest/v1, /auth/v1 e /functions/v1 à API)"
cat > /etc/nginx/conf.d/nexora-limits.conf <<'EOT'
limit_req_zone $binary_remote_addr zone=nx_auth:10m rate=30r/m;
limit_req_zone $binary_remote_addr zone=nx_api:10m rate=900r/m;
limit_req_status 429;
EOT
mkdir -p /etc/nginx/snippets
cat > /etc/nginx/snippets/nexora-api.conf <<'EOT'
location ^~ /rest/v1/ {
    limit_req zone=nx_api burst=80 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /auth/v1/ {
    limit_req zone=nx_auth burst=20 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /functions/v1/ {
    limit_req zone=nx_auth burst=20 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /server/ { return 404; }
EOT
cat > /etc/nginx/snippets/nexora-proxy.conf <<'EOT'
proxy_pass http://127.0.0.1:3000;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header Connection "";
client_max_body_size 3m;
proxy_read_timeout 35s;
EOT
SITE=/etc/nginx/sites-available/nexora
[ -f "$SITE" ] || { echo "ERRO: falta $SITE (corra primeiro a instalação do site)."; exit 1; }
if ! grep -q 'snippets/nexora-api.conf' "$SITE"; then
  cp -a "$SITE" "$SITE.bak.$(date +%s)"
  # insere o include antes do primeiro "location / {" (o bloco que serve o site)
  sed -i '0,/^[[:space:]]*location \/ {/s//    include \/etc\/nginx\/snippets\/nexora-api.conf;\n&/' "$SITE"
  grep -q 'snippets/nexora-api.conf' "$SITE" || { echo "ERRO: não consegui ligar o nginx à API."; exit 1; }
fi
if ! nginx -t 2>/tmp/nginx-test.log; then
  echo "ERRO no nginx:"; cat /tmp/nginx-test.log
  LAST="$(ls -1t "$SITE".bak.* 2>/dev/null | head -n1 || true)"; [ -n "$LAST" ] && cp -a "$LAST" "$SITE"
  exit 1
fi
systemctl reload nginx

echo "==> 6/7 Cópias de segurança diárias (guardadas 14 dias em /var/backups/nexora)"
cat > /usr/local/sbin/nexora-backup <<'EOT'
#!/usr/bin/env bash
set -euo pipefail
D=/var/backups/nexora
mkdir -p "$D"; chmod 700 "$D"
F="$D/nexora-$(date +%Y%m%d-%H%M).sql.gz"
runuser -u postgres -- pg_dump -d nexora | gzip > "$F.tmp"
mv "$F.tmp" "$F"
find "$D" -name 'nexora-*.sql.gz' -mtime +14 -delete
EOT
chmod 750 /usr/local/sbin/nexora-backup
cat > /etc/systemd/system/nexora-backup.service <<'EOT'
[Unit]
Description=Nexora - cópia de segurança da base de dados
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/nexora-backup
EOT
cat > /etc/systemd/system/nexora-backup.timer <<'EOT'
[Unit]
Description=Nexora - cópia de segurança diária
[Timer]
OnCalendar=*-*-* 03:17:00
Persistent=true
[Install]
WantedBy=timers.target
EOT
systemctl daemon-reload
systemctl enable --now nexora-backup.timer >/dev/null 2>&1
/usr/local/sbin/nexora-backup

echo "==> 7/7 Verificação"
echo -n "    API local:        "; curl -fsS http://127.0.0.1:3000/health; echo
echo -n "    API pelo domínio: "; curl -fsS -k -XPOST https://127.0.0.1/rest/v1/rpc/public_stats -H 'Host: nexora-auto.com' -H 'Content-Type: application/json' -d '{}' || echo "(HTTPS ainda não responde)"
echo
echo -n "    Postgres exposto à internet? "; if ss -ltn | awk '{print $4}' | grep -qE '(^0\.0\.0\.0:5432$|^\[::\]:5432$|^\*:5432$)'; then echo "SIM (corrigir!)"; else echo "não (só local) - ótimo"; fi
echo
echo "Concluído. O site continua a usar o Supabase até fazer a mudança definitiva."
