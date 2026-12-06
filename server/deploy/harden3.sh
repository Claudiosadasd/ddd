#!/usr/bin/env bash
# Nexora Auto Pro - endurecimento da VPS (idempotente). Uso (root): bash harden3.sh
set -uo pipefail
ok(){ echo "  [ok] $*"; }; warn(){ echo "  [!!] $*"; }
echo "==> Firewall (ufw): só SSH, HTTP, HTTPS e correio"
if command -v ufw >/dev/null; then
  ufw default deny incoming >/dev/null; ufw default allow outgoing >/dev/null
  for p in 22/tcp 80/tcp 443/tcp 25/tcp 465/tcp 587/tcp 993/tcp 143/tcp; do ufw allow "$p" >/dev/null; done
  ufw --force enable >/dev/null && ok "ufw ativa"
else apt-get install -y -qq ufw >/dev/null && warn "ufw instalada: volte a correr este script"; fi
echo "==> SSH: sem palavra-passe, sem root por palavra-passe"
cat >/etc/ssh/sshd_config.d/99-nexora.conf <<'C'
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
MaxAuthTries 3
LoginGraceTime 20
C
if [ "${HARDEN_SSH:-0}" != "1" ]; then warn "SSH não alterado (para desligar a palavra-passe: HARDEN_SSH=1 bash harden3.sh, só depois de testar o login por chave)"; rm -f /etc/ssh/sshd_config.d/99-nexora.conf
elif [ -s /root/.ssh/authorized_keys ]; then sshd -t && systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null; ok "SSH só por chave"
else rm -f /etc/ssh/sshd_config.d/99-nexora.conf; warn "sem chave SSH em /root/.ssh/authorized_keys: NÃO desliguei a palavra-passe (ficaria sem acesso)"; fi
echo "==> fail2ban e atualizações automáticas"
apt-get install -y -qq fail2ban unattended-upgrades >/dev/null 2>&1
printf '[sshd]\nenabled = true\nmaxretry = 4\nbantime = 1h\n' >/etc/fail2ban/jail.d/nexora.conf
systemctl enable --now fail2ban >/dev/null 2>&1 && ok "fail2ban ativo"
echo 'APT::Periodic::Update-Package-Lists "1"; APT::Periodic::Unattended-Upgrade "1";' >/etc/apt/apt.conf.d/20auto-upgrades; ok "atualizações de segurança automáticas"
echo "==> nginx: cabeçalhos de segurança, sem versão, /webmail"
mkdir -p /etc/nginx/snippets
cat >/etc/nginx/snippets/nexora-sec.conf <<'C'
add_header X-Content-Type-Options nosniff always;
add_header X-Frame-Options SAMEORIGIN always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
C
grep -q 'server_tokens off' /etc/nginx/nginx.conf || sed -i '0,/http {/s//http {\n    server_tokens off;/' /etc/nginx/nginx.conf
SITE=$(grep -l 'nexora-auto.com' /etc/nginx/sites-enabled/* 2>/dev/null | head -1)
if [ -n "$SITE" ]; then
  grep -q nexora-sec "$SITE" || sed -i '0,/server_name[^;]*;/s//&\n    include \/etc\/nginx\/snippets\/nexora-sec.conf;/' "$SITE"
  grep -q 'location = /webmail' "$SITE" || sed -i '0,/server_name[^;]*;/s//&\n    location ~ ^\/webmail { return 302 https:\/\/webmail.nexora-auto.com\/; }/' "$SITE"
  nginx -t 2>&1 | tail -1 && systemctl reload nginx && ok "nginx recarregado"
else warn "não encontrei o ficheiro nginx do site"; fi
echo "==> Leitura do certificado pelo painel VPS (só leitura)"
if command -v setfacl >/dev/null || apt-get install -y -qq acl >/dev/null 2>&1; then
  setfacl -m u:nexora:rx /etc/letsencrypt /etc/letsencrypt/live /etc/letsencrypt/archive 2>/dev/null
  setfacl -m u:nexora:r /etc/letsencrypt/live/nexora-auto.com/cert.pem 2>/dev/null; ok "ACL aplicada"; fi
echo "==> Ficheiros sensíveis"
chmod 600 /etc/nexora/env 2>/dev/null && chown root:nexora /etc/nexora/env 2>/dev/null && chmod 640 /etc/nexora/env && ok "/etc/nexora/env 640 root:nexora"
ss -ltn | awk 'NR>1{print $4}' | grep -E ':(3000|5432)$' | grep -vE '^(127\.0\.0\.1|\[::1\])' && warn "porta 3000/5432 exposta!" || ok "API e PostgreSQL só em localhost"
echo "==> Cópia de segurança diária da base de dados (local, 14 dias)"
install -d -m 700 -o postgres -g postgres /var/backups/nexora
cat >/etc/cron.d/nexora-backup <<'C'
30 3 * * * postgres pg_dump -Fc nexora > /var/backups/nexora/nexora-$(date +\%Y\%m\%d).dump 2>/dev/null && find /var/backups/nexora -name 'nexora-*.dump' -mtime +14 -delete
C
chmod 644 /etc/cron.d/nexora-backup; ok "backup diário às 03:30 em /var/backups/nexora (copie-o também para fora da VPS)"
echo "HARDENING CONCLUÍDO."
