#!/bin/bash
# Nexora - cópia de 5 em 5 minutos. Guarda SÓ a última: a anterior só é substituída depois de a nova ser validada.
set -u -o pipefail
D=${NX_L:-/var/backups/nexora-ultimo}; S=${NX_S:-/var/lib/nexora-backup}; R=${NX_ROOT:-/}
FILES=${NX_FILES:-"var/www/nexora opt/nexora/server etc/nexora etc/nginx/sites-enabled etc/nginx/conf.d"}
DUMP=${NX_DUMP:-"runuser -u nexora -- pg_dump nexora"}
install -d -m 700 "$D"; install -d -m 755 "$S"
T=$(mktemp -d "$D/.novo.XXXXXX"); trap 'rm -rf "$T"' EXIT
ok=1
# shellcheck disable=SC2086
$DUMP | gzip -9 > "$T/base-de-dados.sql.gz" || ok=0
# shellcheck disable=SC2086
tar -czf "$T/ficheiros.tar.gz" --exclude=node_modules -C "$R" $FILES 2>/dev/null; [ $? -le 1 ] || ok=0
for f in "$T"/*.gz; do gzip -t "$f" 2>/dev/null && [ -s "$f" ] || ok=0; done
zcat "$T/base-de-dados.sql.gz" 2>/dev/null | tail -n 5 | grep -q "PostgreSQL database dump complete" || ok=0
if [ "$ok" = 1 ]; then
  for f in "$T"/*.gz; do mv -f "$f" "$D/$(basename "$f")"; done
  date '+%F %T' > "$D/ULTIMO-BACKUP.txt"; rm -f "$S/erro-5min.txt"
else
  echo "$(date '+%F %T') A cópia de 5 em 5 min falhou; mantida a cópia anterior." > "$S/erro-5min.txt"
fi
"${NX_STATUS:-/usr/local/sbin/nexora-backup-status}" || true
[ "$ok" = 1 ]
