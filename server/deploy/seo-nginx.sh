#!/usr/bin/env bash
# Nexora - SEO/velocidade no nginx: compressão (gzip), cache de ficheiros estáticos e diagnóstico dos redirecionamentos.
# Seguro: valida com "nginx -t" e, se falhar, desfaz tudo sozinho. Idempotente. Uso (root): bash seo-nginx.sh
set -u
DOM=${NX_DOMAIN:-nexora-auto.com}
SITE=/etc/nginx/sites-available/nexora
CONF=/etc/nginx/conf.d/nexora-seo.conf
SNIP=/etc/nginx/snippets/nexora-seo.conf
[ "$(id -u)" = 0 ] || { echo "Correr como root."; exit 1; }
command -v nginx >/dev/null || { echo "nginx não encontrado."; exit 1; }
[ -f "$SITE" ] || { echo "Falta $SITE."; exit 1; }
mkdir -p /etc/nginx/snippets
BK=$(mktemp -d); cp -a "$SITE" "$BK/site"; [ -f "$CONF" ] && cp -a "$CONF" "$BK/conf"; [ -f "$SNIP" ] && cp -a "$SNIP" "$BK/snip"
desfaz() {
  cp -a "$BK/site" "$SITE"
  if [ -f "$BK/conf" ]; then cp -a "$BK/conf" "$CONF"; else rm -f "$CONF"; fi
  if [ -f "$BK/snip" ]; then cp -a "$BK/snip" "$SNIP"; else rm -f "$SNIP"; fi
}
# a cache (map) é sempre escrita; a compressão tenta 3 variantes, da completa à mínima, até o nginx aceitar
ON=""; grep -rEq '^\s*gzip\s+on\s*;' /etc/nginx --include='*' 2>/dev/null && ON=ja
V1='gzip_vary on;
gzip_comp_level 5;
gzip_min_length 512;
gzip_types text/plain text/css text/xml application/json application/javascript application/xml image/svg+xml;'
V2='gzip_types text/plain text/css text/xml application/json application/javascript application/xml image/svg+xml;'
escreve() {
cat > "$CONF" <<EOT
# gerado por deploy/seo-nginx.sh
$1
map \$sent_http_content_type \$nx_expires {
    default off;
    ~^image/ 30d;
    ~^font/ 30d;
    text/css 7d;
    application/javascript 7d;
    video/mp4 30d;
}
EOT
}
cat > "$SNIP" <<'EOT'
expires $nx_expires;
EOT
if ! grep -q 'snippets/nexora-seo.conf' "$SITE"; then
  sed -i '0,/^[[:space:]]*location \/ {/s//    include \/etc\/nginx\/snippets\/nexora-seo.conf;\n&/' "$SITE"
  grep -q 'snippets/nexora-seo.conf' "$SITE" || { echo "Não consegui inserir a cache no site; nada alterado."; desfaz; exit 1; }
fi
# remove o nosso ficheiro antes de procurar gzip "noutros" sítios
rm -f "$CONF"; ON=""; grep -rEq '^\s*gzip\s+on\s*;' /etc/nginx 2>/dev/null && ON=ja
OK=""
for v in "$V1" "$V2" ""; do
  if [ -z "$ON" ] && [ -n "$v" ]; then c="gzip on;
$v"; else c="$v"; fi
  escreve "$c"
  if nginx -t 2>"$BK/t.log"; then OK=1; break; fi
done
[ -n "$OK" ] || { echo "ERRO no nginx (desfeito):"; cat "$BK/t.log"; desfaz; nginx -t >/dev/null 2>&1 && systemctl reload nginx; exit 1; }
systemctl reload nginx && echo "OK: cache ativa; compressão: $( [ -n "$c" ] && echo configurada || echo 'já existente/não alterada')."
echo; echo "== Diagnóstico de endereços (deve haver UM só endereço final: https://$DOM)"
IP=$(hostname -I | awk '{print $1}')
for u in "http://$DOM/" "http://www.$DOM/" "https://www.$DOM/" "http://$IP/" "https://$IP/"; do
  r=$(curl -ksI -m 8 -o /dev/null -w '%{http_code} %{redirect_url}' "$u" 2>/dev/null); echo "$u  ->  ${r:-sem resposta}"
done
echo "Esperado: http://... e www... => 301 para https://$DOM/ ; o IP => 301 ou recusado (não 200)."
echo "== robots/sitemap"; for f in robots.txt sitemap.xml software-para-stands.html; do echo "$f: $(curl -s -m 8 -o /dev/null -w '%{http_code}' https://$DOM/$f)"; done
echo "== compressão"; curl -s -m 8 -H 'Accept-Encoding: gzip' -I "https://$DOM/" | grep -i '^content-encoding' || echo "(sem content-encoding)"
