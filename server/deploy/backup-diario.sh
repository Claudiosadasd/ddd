#!/bin/bash
# Nexora - cópia DIÁRIA (03:17). Base de dados + ficheiros (site, servidor, configuração).
# Só aceita a cópia nova depois de a validar; repete até 3 vezes; guarda 14 dias; regista o estado para o painel de admin.
set -u -o pipefail
D=${NX_D:-/var/backups/nexora}; S=${NX_S:-/var/lib/nexora-backup}; R=${NX_ROOT:-/}
FILES=${NX_FILES:-"var/www/nexora opt/nexora/server etc/nexora etc/nginx/sites-enabled etc/nginx/conf.d"}
DUMP=${NX_DUMP:-"runuser -u nexora -- pg_dump nexora"}
install -d -m 700 "$D"; install -d -m 755 "$S"
DIA=$(date +%F)

tentativa() {
  local T; T=$(mktemp -d "$D/.novo.XXXXXX") || return 1
  # shellcheck disable=SC2086
  if $DUMP | gzip -9 > "$T/db.gz" \
     && { tar -czf "$T/f.gz" --exclude=node_modules -C "$R" $FILES 2>/dev/null; [ $? -le 1 ]; } \
     && gzip -t "$T/db.gz" && gzip -t "$T/f.gz" && [ -s "$T/db.gz" ] && [ -s "$T/f.gz" ] \
     && zcat "$T/db.gz" | tail -n 5 | grep -q "PostgreSQL database dump complete"; then
    mv -f "$T/db.gz" "$D/diario-$DIA.sql.gz" && mv -f "$T/f.gz" "$D/diario-$DIA-ficheiros.tar.gz"
    local rc=$?; rm -rf "$T"; return $rc
  fi
  rm -rf "$T"; return 1
}

ok=0
for i in 1 2 3; do
  if tentativa; then ok=1; break; fi
  [ "$i" -lt 3 ] && sleep "${NX_RETRY_SLEEP:-60}"
done

if [ "$ok" = 1 ]; then
  rm -f "$S/erro-diario.txt"
  ls -1 "$D"/diario-*.sql.gz 2>/dev/null | sort | head -n -14 | while read -r f; do rm -f "$f" "${f%.sql.gz}-ficheiros.tar.gz"; done
else
  echo "$(date '+%F %T') A cópia diária falhou 3 vezes; mantidas as cópias anteriores." > "$S/erro-diario.txt"
  echo "$(date '+%F %T') ERRO cópia diária" >&2
fi
"${NX_STATUS:-/usr/local/sbin/nexora-backup-status}" || true
[ "$ok" = 1 ]
