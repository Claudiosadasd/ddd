#!/usr/bin/env bash
# Nexora - MUDANÇA DEFINITIVA: copia os dados do Supabase para a base da VPS e liga o site à API própria.
# Uso (como root):  bash /opt/nexora/server/deploy/cutover.sh '<URL-de-exportação>'
# Só pode ser feito UMA vez (cria /var/lib/nexora/CUTOVER_DONE). O Supabase não é alterado nem apagado (serve de plano B).
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Execute como root."; exit 1; }
URL="${1:-}"; [ -n "$URL" ] || { echo "Falta o endereço de exportação."; exit 1; }
FLAG=/var/lib/nexora/CUTOVER_DONE
WEB=/var/www/nexora
OLDHOST='https://qpythmevcmyogvertqba.supabase.co'
NEWHOST='https://nexora-auto.com'
[ ! -f "$FLAG" ] || { echo "A mudança definitiva já foi feita. Nada a fazer."; exit 0; }
cd /tmp

echo "==> 1/5 Cópia de segurança da base atual da VPS"
/usr/local/sbin/nexora-backup

echo "==> 2/5 A descarregar os dados do Supabase"
DUMP="$(mktemp /tmp/nexora-export.XXXXXX)"; chmod 600 "$DUMP"; chown nexora "$DUMP"
trap 'shred -u "$DUMP" 2>/dev/null || rm -f "$DUMP"' EXIT
runuser -u nexora -- curl -fsS --max-time 120 "$URL" -o "$DUMP"
runuser -u nexora -- node -e "const d=JSON.parse(require('fs').readFileSync('$DUMP','utf8'));console.log('    utilizadores:',d.users.length,'| stands:',d.stands.length,'| dados de stands:',d.stand_data.length)"

echo "==> 3/5 A importar para a base da VPS"
systemctl stop nexora-api
if ! runuser -u nexora -- env DATABASE_URL='postgres://nexora@/nexora?host=/var/run/postgresql' node /opt/nexora/server/migrate/import.js "$DUMP"; then
  systemctl start nexora-api; echo "ERRO: importação falhou. Nada foi alterado."; exit 1
fi
mkdir -p /var/lib/nexora; touch "$FLAG"
systemctl start nexora-api
sleep 2; curl -fsS http://127.0.0.1:3000/health >/dev/null

echo "==> 4/5 A ligar o site à API da VPS"
for f in index.html admin.html avaliar.html parcerias.html chat.js; do
  [ -f "$WEB/$f" ] && sed -i "s#$OLDHOST#$NEWHOST#g" "$WEB/$f"
done
grep -l "$OLDHOST" "$WEB"/*.html "$WEB"/*.js 2>/dev/null && echo "AVISO: ainda há ficheiros com o endereço antigo" || echo "    site ligado a $NEWHOST"

echo "==> 5/5 Verificação"
echo -n "    estatísticas públicas: "; curl -fsS -XPOST "$NEWHOST/rest/v1/rpc/public_stats" -H 'Content-Type: application/json' -d '{}'; echo
echo
echo "Concluído. Pode entrar em $NEWHOST com as contas de sempre."
