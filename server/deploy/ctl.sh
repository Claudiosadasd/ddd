#!/usr/bin/env bash
# Nexora - instala o ajudante (root) que reinicia serviços a pedido do painel de admin.
# A API (utilizador "nexora", sem privilégios) só escreve um pedido em /var/lib/nexora-ctl/in/request;
# o ajudante valida o nome contra uma lista fixa e executa "systemctl restart". Idempotente.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Correr como root."; exit 1; }
D=/var/lib/nexora-ctl
install -d -m 755 -o root -g root "$D"
install -d -m 770 -o nexora -g nexora "$D/in"
cat > /usr/local/sbin/nexora-ctl <<'EOT'
#!/usr/bin/env bash
set -u
D=/var/lib/nexora-ctl
F="$D/in/request"
[ -f "$F" ] && [ ! -L "$F" ] || exit 0
REQ=$(head -c 300 "$F"); rm -f "$F"
SVC=$(printf '%s' "$REQ" | sed -n 's/.*"service":"\([a-z0-9-]*\)".*/\1/p')
ID=$(printf '%s' "$REQ" | sed -n 's/.*"id":"\([0-9]*\)".*/\1/p')
case "$SVC" in nginx|nexora-api|postgresql|fail2ban|postfix|dovecot) ;; *) exit 0 ;; esac
OUT=$(systemctl restart "$SVC" 2>&1); RC=$?
ST=$(systemctl is-active "$SVC" 2>&1 | head -1)
OUT=$(printf '%s' "$OUT" | tr -d '"\\\r\n' | head -c 200)
OK=false; [ "$RC" = 0 ] && [ "$ST" = active ] && OK=true
printf '{"id":"%s","service":"%s","ok":%s,"state":"%s","out":"%s"}\n' "$ID" "$SVC" "$OK" "$ST" "$OUT" > "$D/result.json.tmp"
mv -f "$D/result.json.tmp" "$D/result.json"; chmod 644 "$D/result.json"
EOT
chmod 755 /usr/local/sbin/nexora-ctl
cat > /etc/systemd/system/nexora-ctl.service <<'EOT'
[Unit]
Description=Nexora - reinício de serviços pedido pelo painel
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/nexora-ctl
EOT
cat > /etc/systemd/system/nexora-ctl.path <<'EOT'
[Unit]
Description=Nexora - pedidos de reinício
[Path]
PathExists=/var/lib/nexora-ctl/in/request
Unit=nexora-ctl.service
[Install]
WantedBy=multi-user.target
EOT
systemctl daemon-reload
systemctl enable --now nexora-ctl.path >/dev/null 2>&1
echo "OK: ajudante de reinício instalado (nexora-ctl.path ativo)."
