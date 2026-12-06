#!/usr/bin/env bash
# Mantém o site oficial (index.html) e o painel admin (admin.html) SEMPRE iguais ao GitHub (main),
# e o servidor (vps-backend) também. Corre sozinho a cada minuto.
#   Instalar:   bash auto-sync.sh --install
#   Desligar:   systemctl disable --now nexora-sync.timer
#   Ver estado: systemctl status nexora-sync.service ; tail /var/log/nexora-sync.log
set -euo pipefail
REPO=https://github.com/Claudiosadasd/ddd.git
SITE=/var/www/nexora
STATE=/var/lib/nexora-sync
BIN=/usr/local/sbin/nexora-sync

if [ "${1:-}" = "--install" ]; then
  [ "$(id -u)" = 0 ] || { echo "Correr como root."; exit 1; }
  install -m 755 "$0" "$BIN"           # cópia própria: o update.sh substitui a pasta deploy
  install -d -m 755 "$STATE"
  cat > /etc/systemd/system/nexora-sync.service <<UNIT
[Unit]
Description=Nexora - sincroniza site, admin e servidor com o GitHub
After=network-online.target
[Service]
Type=oneshot
ExecStart=$BIN
Nice=10
UNIT
  cat > /etc/systemd/system/nexora-sync.timer <<UNIT
[Unit]
Description=Nexora - sincronizar com o GitHub a cada minuto
[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=5s
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload && systemctl enable --now nexora-sync.timer
  [ -n "${NX_FROM_UPDATE:-}" ] || "$BIN"
  echo "Sincronização automática instalada (a cada 1 minuto)."
  exit 0
fi

exec 9>/run/nexora-sync.lock; flock -n 9 || exit 0
LOG=/var/log/nexora-sync.log
log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
[ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 1000000 ] && tail -n 200 "$LOG" > "$LOG.n" && mv "$LOG.n" "$LOG"
install -d "$STATE"

# 1) Site + admin (branch main)  ->  /var/www/nexora
if [ -d "$SITE/.git" ]; then
  G="git -c safe.directory=* -C $SITE"
  if timeout 60 $G fetch -q origin main 2>>"$LOG"; then
    if [ "$($G rev-parse HEAD)" != "$($G rev-parse origin/main)" ] || [ -n "$($G status --porcelain --untracked-files=no)" ]; then
      $G reset -q --hard origin/main && log "site+admin atualizados -> $($G rev-parse --short HEAD)"
    fi
  else log "AVISO: sem ligação ao GitHub (site)"; fi
fi

# 2) Servidor (branch vps-backend)  ->  só corre o update.sh quando há novidades
REMOTE=$(timeout 60 git ls-remote "$REPO" refs/heads/vps-backend 2>/dev/null | cut -f1 || true)
if [ -n "$REMOTE" ] && [ "$REMOTE" != "$(cat "$STATE/server.rev" 2>/dev/null || true)" ]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  if timeout 120 git clone -q --depth 1 -b vps-backend "$REPO" "$T/s" 2>>"$LOG"; then
    log "servidor: novidades ($REMOTE), a atualizar"
    if bash "$T/s/server/deploy/update.sh" >> "$LOG" 2>&1; then
      echo "$REMOTE" > "$STATE/server.rev"; log "servidor atualizado"
    else log "ERRO ao atualizar o servidor; ver $LOG"; fi
  fi
fi
