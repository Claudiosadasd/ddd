#!/usr/bin/env bash
# Nexora - apaga cópias de segurança antigas. Corre toda a terça-feira às 04:30 (nexora-limpar-backups.timer).
# Regras de segurança: apaga só ficheiros de cópias com mais de NX_DIAS dias (omissão 14) e NUNCA deixa
# menos de NX_MIN (omissão 3) cópias diárias; não toca na cópia de 5 em 5 min (/var/backups/nexora-ultimo).
set -u
D=${NX_D:-/var/backups/nexora}; S=${NX_S:-/var/lib/nexora-backup}
DIAS=${NX_DIAS:-14}; MIN=${NX_MIN:-3}
[[ "$DIAS" =~ ^[0-9]+$ ]] && [ "$DIAS" -ge 3 ] || { echo "NX_DIAS inválido"; exit 1; }
[ -d "$D" ] || { echo "Sem pasta $D"; exit 0; }
n=0; livre0=$(df -B1 --output=avail "$D" 2>/dev/null | tail -1)
# restos de cópias interrompidas (pastas temporárias com mais de 1 dia)
find "$D" -maxdepth 1 -name '.novo.*' -mtime +1 -exec rm -rf {} + 2>/dev/null
# cópias diárias: ordena pela data do nome, protege as MIN mais recentes
mapfile -t TODAS < <(ls -1 "$D"/diario-*.sql.gz 2>/dev/null | sort)
total=${#TODAS[@]}
for f in "${TODAS[@]}"; do
  [ $((total - n)) -gt "$MIN" ] || break
  if [ -n "$(find "$f" -mtime +"$DIAS" -print 2>/dev/null)" ]; then
    rm -f "$f" "${f%.sql.gz}-ficheiros.tar.gz"; n=$((n+1))
  fi
done
# cópias do formato antigo (nexora-AAAAMMDD-HHMM.sql.gz)
o=$(find "$D" -maxdepth 1 -name 'nexora-*.sql.gz' -mtime +"$DIAS" -print -delete 2>/dev/null | wc -l)
livre1=$(df -B1 --output=avail "$D" 2>/dev/null | tail -1)
msg="$(date '+%F %T') limpeza: $n cópias diárias e $o antigas apagadas (>${DIAS} dias, mínimo ${MIN} mantidas); ficaram $((total-n)) diárias; espaço libertado: $(( (${livre1:-0}-${livre0:-0})/1048576 )) MB"
echo "$msg"; install -d -m 755 "$S" 2>/dev/null && echo "$msg" > "$S/ultima-limpeza.txt"
exit 0
