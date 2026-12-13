#!/usr/bin/env bash
# Nexora - quem entra pelo IP (ou por um nome que não é o do site) é redirecionado para o domínio oficial,
# para o Google só ver e indexar https://nexora-auto.com. Em HTTPS com host desconhecido a ligação é recusada.
# Seguro: guarda cópia, valida com "nginx -t" e desfaz sozinho se falhar. Idempotente. Uso (root): bash seo-ip.sh
set -u
DOM=${NX_DOMAIN:-nexora-auto.com}
F=/etc/nginx/conf.d/nexora-ip.conf
[ "$(id -u)" = 0 ] || { echo "Correr como root."; exit 1; }
command -v nginx >/dev/null || { echo "nginx não encontrado."; exit 1; }
# se já existe outro default_server (que não o nosso) não mexemos
if grep -rlE '^\s*listen\s+[^;]*default_server' /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null | grep -qv "^$F$"; then
  echo "AVISO: já existe um default_server noutro ficheiro; não alterei nada."; exit 0
fi
BK=$(mktemp); [ -f "$F" ] && cp -a "$F" "$BK" || : > "$BK.vazio"
V6A=""; V6B=""
if [ -s /proc/net/if_inet6 ] && grep -rqE 'listen\s+\[::\]' /etc/nginx/sites-enabled 2>/dev/null; then
  V6A='listen [::]:80 default_server;'; V6B='listen [::]:443 ssl default_server;'
fi
cat > "$F" <<EOT
# gerado por deploy/seo-ip.sh
server {
    listen 80 default_server;
    $V6A
    server_name _;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://$DOM\$request_uri; }
}
server {
    listen 443 ssl default_server;
    $V6B
    server_name _;
    ssl_reject_handshake on;
}
EOT
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx 2>/dev/null || nginx -s reload
  echo "OK: acesso por IP/host desconhecido redireciona para https://$DOM"
else
  nginx -t 2>&1 | tail -3
  if [ -s "$BK" ]; then cp -a "$BK" "$F"; else rm -f "$F"; fi
  echo "ERRO: configuração inválida; desfeito."; rm -f "$BK" "$BK.vazio"; exit 1
fi
rm -f "$BK" "$BK.vazio"
