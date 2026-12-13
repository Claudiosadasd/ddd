#!/usr/bin/env bash
# Envia as cópias de segurança da VPS para o Google Drive, CIFRADAS (rclone crypt).
# Uso (como root):
#   bash deploy/backup-drive.sh configurar   # 1x: liga ao Google Drive (token colado em prompt oculto)
#   bash deploy/backup-drive.sh enviar       # envia já (o timer faz isto todos os dias às 05:15)
#   bash deploy/backup-drive.sh testar       # verifica tudo, com PASSA/FALHA
#   bash deploy/backup-drive.sh listar       # lista o que está no Drive
#   bash deploy/backup-drive.sh instalar     # (re)instala o timer; só se já estiver configurado
#   bash deploy/backup-drive.sh estado       # mostra o último envio
# Variáveis (para testes): NX_CONF NX_ORIGEM NX_DESTINO NX_ESTADO NX_DIAS
set -uo pipefail

CONF="${NX_CONF:-/etc/nexora/rclone.conf}"
ORIGEM="${NX_ORIGEM:-/var/backups/nexora}"
DESTINO="${NX_DESTINO:-nexora-cripto:}"
ESTADO="${NX_ESTADO:-/var/lib/nexora-backup/drive.json}"
DIAS="${NX_DIAS:-30}"
BIN=/usr/local/sbin/nexora-backup-drive
export RCLONE_CONFIG="$CONF"

ok(){ echo "  PASSA  $*"; P=$((P+1)); }
ko(){ echo "  FALHA  $*"; F=$((F+1)); }
[ "$(id -u)" = 0 ] || { echo "Corre como root."; exit 1; }

instalar_rclone(){
  command -v rclone >/dev/null 2>&1 && return 0
  echo "==> A instalar o rclone"
  DEBIAN_FRONTEND=noninteractive apt-get install -y rclone >/dev/null 2>&1 || {
    apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y rclone >/dev/null 2>&1; }
  command -v rclone >/dev/null 2>&1 || { echo "ERRO: não consegui instalar o rclone (apt)."; return 1; }
}

escrever_estado(){ # ok(true/false) ficheiros bytes erro
  install -d -m 755 "$(dirname "$ESTADO")"
  local e="${4//\\/\\\\}"; e="${e//\"/\\\"}"; e="${e//$'\n'/ }"
  printf '{"ok":%s,"at":"%s","files":%s,"bytes":%s,"error":"%s"}\n' "$1" "$(date -u +%FT%TZ)" "${2:-0}" "${3:-0}" "$e" > "$ESTADO.tmp" \
    && mv "$ESTADO.tmp" "$ESTADO"; chmod 644 "$ESTADO"
}

cmd_configurar(){
  instalar_rclone || exit 1
  if [ -f "$CONF" ] && grep -q '^\[nexora-cripto\]' "$CONF"; then
    echo "Já está configurado ($CONF). Para refazer: apaga esse ficheiro e corre de novo."
    cmd_instalar; exit 0
  fi
  cat <<'T'

No teu PC Windows (PowerShell), com o rclone instalado, corre:
    rclone authorize "drive"
Entra na conta Google onde queres guardar as cópias, autoriza, e copia o bloco
que aparece entre "Paste the following into your remote machine --->" e "<---End paste"
(começa por { e acaba em }). Cola aqui (não aparece no ecrã) e prime Enter.
T
  local tok; read -rsp "Token: " tok; echo
  tok="$(printf '%s' "$tok" | tr -d '\r\n')"
  case "$tok" in \{*\"access_token\"*\}) ;; *) echo "ERRO: isso não parece o token do rclone (tem de começar por { e conter access_token)."; exit 1;; esac
  local pw1 pw2 o1 o2
  pw1="$(openssl rand -base64 33 | tr -d '/+=\n' | cut -c1-32)"
  pw2="$(openssl rand -base64 33 | tr -d '/+=\n' | cut -c1-32)"
  o1="$(rclone obscure "$pw1")"; o2="$(rclone obscure "$pw2")"
  install -d -m 700 "$(dirname "$CONF")"
  umask 077
  cat > "$CONF.tmp" <<EOF
[nexora-drive]
type = drive
scope = drive
token = $tok

[nexora-cripto]
type = crypt
remote = nexora-drive:Nexora-Backups
filename_encryption = off
directory_name_encryption = false
password = $o1
password2 = $o2
EOF
  mv "$CONF.tmp" "$CONF"; chmod 600 "$CONF"
  echo "==> A testar a ligação ao Google Drive"
  if ! rclone mkdir nexora-drive:Nexora-Backups 2>/tmp/nx-drive.err; then
    echo "ERRO: não consegui aceder ao Drive:"; sed 's/^/   /' /tmp/nx-drive.err | head -5; rm -f "$CONF"; exit 1
  fi
  cat <<EOF

================ GUARDA ISTO (só aparece agora) ================
 Palavra-passe de cifra : $pw1
 Palavra-passe 2 (sal)  : $pw2
 Sem elas NÃO consegues abrir as cópias noutra máquina.
 Guarda num gestor de passwords ou numa nota fora da VPS.
 (Na VPS ficam também em $CONF, só legíveis por root.)
=================================================================

EOF
  cmd_instalar
  echo "==> Primeiro envio"
  "$BIN" || true
  cmd_estado
}

cmd_instalar(){
  [ -f "$CONF" ] && grep -q '^\[nexora-cripto\]' "$CONF" || { echo "Drive ainda não configurado; nada a instalar."; return 0; }
  install -m 750 "$(readlink -f "$0")" "$BIN"
  cat > /etc/systemd/system/nexora-backup-drive.service <<EOT
[Unit]
Description=Nexora - enviar cópias de segurança para o Google Drive
After=network-online.target nexora-backup.service
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=$BIN enviar
Nice=15
IOSchedulingClass=idle
TimeoutStartSec=3h
EOT
  cat > /etc/systemd/system/nexora-backup-drive.timer <<'EOT'
[Unit]
Description=Nexora - envio diário para o Google Drive
[Timer]
OnCalendar=*-*-* 05:15:00
RandomizedDelaySec=300
Persistent=true
[Install]
WantedBy=timers.target
EOT
  systemctl daemon-reload
  systemctl enable --now nexora-backup-drive.timer >/dev/null 2>&1
  echo "Timer instalado: todos os dias às 05:15 (depois da cópia das 03:17)."
}

cmd_enviar(){
  exec 9>/run/nexora-backup-drive.lock; flock -n 9 || { echo "Já há um envio a decorrer."; exit 0; }
  command -v rclone >/dev/null 2>&1 || { escrever_estado false 0 0 "rclone não instalado"; echo "rclone não instalado"; exit 1; }
  [ -f "$CONF" ] || { escrever_estado false 0 0 "Drive não configurado"; echo "Drive não configurado."; exit 1; }
  [ -d "$ORIGEM" ] || { escrever_estado false 0 0 "origem $ORIGEM inexistente"; exit 1; }
  local n; n="$(find "$ORIGEM" -maxdepth 1 -name 'diario-*' -type f | wc -l)"
  [ "$n" -gt 0 ] || { escrever_estado false 0 0 "sem cópias diárias em $ORIGEM"; echo "Sem cópias diárias para enviar."; exit 1; }
  local log; log="$(mktemp)"
  echo "==> A enviar $n ficheiro(s) cifrados para o Google Drive"
  if ! nice -n 15 rclone copy "$ORIGEM" "$DESTINO" --include 'diario-*' --transfers 2 --checkers 4 \
        --bwlimit "${NX_BW:-8M}" --retries 3 --low-level-retries 5 --stats-one-line -v >"$log" 2>&1; then
    escrever_estado false 0 0 "$(tail -n 3 "$log")"; tail -n 5 "$log"; rm -f "$log"; exit 1
  fi
  # confirmação: tudo o que existe na origem tem de estar no destino (tamanhos cifrados diferem, por isso compara nomes)
  local falta=0 f
  while IFS= read -r f; do
    rclone lsf "$DESTINO" --include "$f" 2>/dev/null | grep -q . || { echo "  falta no Drive: $f"; falta=$((falta+1)); }
  done < <(find "$ORIGEM" -maxdepth 1 -name 'diario-*' -type f -printf '%f\n')
  if [ "$falta" -gt 0 ]; then escrever_estado false 0 0 "$falta ficheiro(s) em falta no Drive após o envio"; rm -f "$log"; exit 1; fi
  # retenção no Drive (só depois de um envio confirmado; nunca deixa menos de 3 cópias)
  local no; no="$(rclone lsf "$DESTINO" --include 'diario-*.sql.gz' 2>/dev/null | wc -l)"
  if [ "$no" -gt 3 ]; then
    rclone delete "$DESTINO" --include 'diario-*' --min-age "${DIAS}d" -v >>"$log" 2>&1 || true
    [ "$(rclone lsf "$DESTINO" --include 'diario-*.sql.gz' 2>/dev/null | wc -l)" -ge 3 ] || echo "AVISO: retenção deixou poucas cópias; ver Drive."
  fi
  local tot; tot="$(rclone size "$DESTINO" --json 2>/dev/null)"
  local files bytes
  files="$(printf '%s' "$tot" | sed -n 's/.*"count":\([0-9]*\).*/\1/p')"; bytes="$(printf '%s' "$tot" | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')"
  escrever_estado true "${files:-0}" "${bytes:-0}" ""
  echo "OK: Drive tem ${files:-?} ficheiro(s), ${bytes:-?} bytes."
  rm -f "$log"
}

cmd_listar(){ rclone lsl "$DESTINO" 2>&1 | sort -k4; }

cmd_estado(){ [ -f "$ESTADO" ] && cat "$ESTADO" || echo "Ainda sem envios."; }

cmd_testar(){
  P=0; F=0
  echo "== Testes do envio para o Google Drive =="
  command -v rclone >/dev/null 2>&1 && ok "rclone instalado ($(rclone version 2>/dev/null | head -1))" || { ko "rclone não instalado"; echo "RESULTADO: $P passam, $F falham."; exit 1; }
  [ -f "$CONF" ] && ok "configuração presente" || { ko "sem configuração (corre: configurar)"; echo "RESULTADO: $P passam, $F falham."; exit 1; }
  [ "$(stat -c %a "$CONF")" = 600 ] && ok "configuração só legível por root (600)" || ko "permissões de $CONF diferentes de 600"
  local t="_teste-$$.txt" d; d="$(mktemp -d)"
  head -c 2048 /dev/urandom | base64 > "$d/$t"
  if rclone copyto "$d/$t" "${DESTINO}_teste/$t" 2>/dev/null && rclone copyto "${DESTINO}_teste/$t" "$d/volta.txt" 2>/dev/null && cmp -s "$d/$t" "$d/volta.txt"; then
    ok "envio + descarga cifrada idêntica ao original"
  else ko "envio/descarga de teste falhou"; fi
  rclone delete "${DESTINO}_teste" >/dev/null 2>&1; rclone rmdir "${DESTINO}_teste" >/dev/null 2>&1; rm -rf "$d"
  # o conteúdo no Drive não pode ser legível sem a cifra
  if [ -z "${NX_DESTINO:-}" ]; then
    local raw; raw="$(rclone lsf nexora-drive:Nexora-Backups --include 'diario-*' 2>/dev/null | head -1)"
    if [ -n "$raw" ]; then
      rclone cat "nexora-drive:Nexora-Backups/$raw" --count 4 2>/dev/null | head -c 4 | grep -q 'RCLONE' && ok "ficheiros no Drive estão cifrados (cabeçalho RCLONE)" || ko "ficheiro no Drive não parece cifrado"
    fi
  fi
  systemctl is-active nexora-backup-drive.timer >/dev/null 2>&1 && ok "timer diário ativo" || ko "timer nexora-backup-drive.timer inativo (corre: instalar)"
  if [ -f "$ESTADO" ]; then
    grep -q '"ok":true' "$ESTADO" && ok "último envio correto: $(sed -n 's/.*"at":"\([^"]*\)".*/\1/p' "$ESTADO")" || ko "último envio falhou: $(cat "$ESTADO")"
    local idade=$(( $(date +%s) - $(stat -c %Y "$ESTADO") ))
    [ "$idade" -lt 129600 ] && ok "estado com menos de 36 h" || ko "estado com $((idade/3600)) h (envio parado?)"
  else ko "ainda não houve envio (corre: enviar)"; fi
  echo "RESULTADO: $P passam, $F falham."
  [ "$F" = 0 ]
}

case "${1:-}" in
  configurar) cmd_configurar;; enviar) cmd_enviar;; testar) cmd_testar;; listar) cmd_listar;;
  instalar) cmd_instalar;; estado) cmd_estado;;
  *) sed -n '2,10p' "$0"; exit 1;;
esac
