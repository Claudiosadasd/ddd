#!/usr/bin/env bash
# Remove da VPS tudo o que é webmail / servidor de correio do domínio (postfix, dovecot, roundcube, opendkim, spamassassin...).
# Idempotente: se já não existir nada, não faz nada. NÃO mexe no envio de códigos por Brevo (API, não é servidor de mail).
# Antes de apagar, guarda uma cópia das configurações e caixas de correio em /var/backups/mail-removido-DATA.tar.gz
# (apaga-a quando tiveres a certeza que não precisas).
set -uo pipefail
[ "$(id -u)" = 0 ] || { echo "Corre como root."; exit 1; }
ok(){ echo "  ok: $*"; }
PKGS_RE='^(postfix|postfix-.*|dovecot-.*|roundcube.*|opendkim.*|spamassassin|spamd|spamass-milter|amavisd-new|opendmarc|postgrey|mailutils|bsd-mailx|exim4.*|sendmail.*|rainloop|squirrelmail|mlmmj|sasl2-bin)$'
SVCS="postfix dovecot opendkim opendmarc spamassassin spamd amavis exim4 sendmail postgrey"
DIRS="/etc/postfix /etc/dovecot /etc/roundcube /etc/opendkim /usr/share/roundcube /var/lib/roundcube /var/lib/dovecot /var/spool/postfix /var/vmail /var/mail /var/www/roundcube /var/www/webmail /var/www/rainloop"

INST=$(dpkg-query -W -f='${Package} ${Status}\n' 2>/dev/null | awk '$NF=="installed"||$(NF)=="half-configured"{print $1}' | grep -E "$PKGS_RE" || true)
EXIST=""; for d in $DIRS; do [ -e "$d" ] && EXIST="$EXIST $d"; done
NGX=$(grep -rlE "roundcube|webmail|rainloop|squirrelmail" /etc/nginx 2>/dev/null || true)
if [ -z "$INST" ] && [ -z "$EXIST" ] && [ -z "$NGX" ]; then echo "==> Correio/webmail: nada para remover."; exit 0; fi

echo "==> A remover correio/webmail"
TAR=/var/backups/mail-removido-$(date +%Y%m%d-%H%M).tar.gz
if [ -n "$EXIST" ]; then
  mkdir -p /var/backups && tar -czf "$TAR" $EXIST 2>/dev/null; chmod 600 "$TAR" 2>/dev/null && ok "cópia de segurança em $TAR (apaga quando quiseres)"
fi
for s in $SVCS; do systemctl list-unit-files "$s.service" 2>/dev/null | grep -q "$s" && { systemctl disable --now "$s" >/dev/null 2>&1; ok "serviço $s parado e desativado"; }; done
if [ -n "$INST" ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get purge -y -qq $INST >/dev/null 2>&1 && ok "programas removidos: $(echo $INST | tr '\n' ' ')" || echo "  AVISO: apt não removeu tudo; vê: dpkg -l | grep -E 'postfix|dovecot|roundcube'"
  apt-get autoremove -y -qq >/dev/null 2>&1 || true
fi
for d in $DIRS; do [ -e "$d" ] && rm -rf "$d" && ok "apagado $d"; done
# nginx: tira ficheiros/blocos de webmail
if [ -n "$NGX" ]; then
  for f in $NGX; do
    case "$f" in
      */sites-enabled/*|*/conf.d/*|*/snippets/*) if grep -qiE "^\s*server_name.*(mail|webmail)" "$f" && ! grep -q "nexora-auto.com" "$f"; then rm -f "$f" "${f/sites-enabled/sites-available}"; ok "removido vhost $f"; else sed -i '/roundcube\|webmail\|rainloop\|squirrelmail/d' "$f"; ok "linhas de webmail tiradas de $f"; fi ;;
    esac
  done
  if nginx -t >/dev/null 2>&1; then systemctl reload nginx && ok "nginx recarregado"; else echo "  AVISO: nginx -t falhou; confirma: nginx -t"; fi
fi
# firewall: fecha portas de correio
if command -v ufw >/dev/null; then
  for p in 25 110 143 465 587 993 995; do ufw delete allow "$p/tcp" >/dev/null 2>&1; done; ok "portas de correio fechadas na firewall (25,110,143,465,587,993,995)"
fi
echo "==> Feito. O envio dos códigos de confirmação (Brevo) não foi tocado."
