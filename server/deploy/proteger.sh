#!/usr/bin/env bash
# Nexora Auto Pro - proteção da VPS por fases, sem nunca deixar o site offline nem a ficar sem acesso.
# Uso (como root, na VPS):
#   bash deploy/proteger.sh auditar        só lê e mostra o estado (não altera nada)
#   bash deploy/proteger.sh aplicar        firewall, fail2ban, sysctl, PostgreSQL local, nginx (limites + cabeçalhos)
#   bash deploy/proteger.sh nginx          só a fase do nginx (limites, cabeçalhos, /health), mostra o erro se falhar
#   bash deploy/proteger.sh ssh-ativar     desliga a palavra-passe do SSH (só se a chave já entrou; reverte sozinho em 10 min)
#   bash deploy/proteger.sh ssh-confirmar  confirma o SSH só por chave (cancela a reversão automática)
#   bash deploy/proteger.sh ssh-reverter   volta a permitir palavra-passe
#   bash deploy/proteger.sh testar         testes reais (site, HTTPS, login, registo, /health, backups, portas)
# Tudo é idempotente. Antes de mexer guarda cópia em /var/backups/nexora-protecao/DATA.
set -uo pipefail
[ "$(id -u)" = 0 ] || { echo "Corre como root."; exit 1; }
CMD="${1:-auditar}"
DOM="${NX_DOMINIO:-nexora-auto.com}"
NX_PORTAS="${NX_PORTAS:-}"
BK=/var/backups/nexora-protecao
SSHD_DROP=/etc/ssh/sshd_config.d/00-nexora.conf
G="\033[32m"; R="\033[31m"; Y="\033[33m"; N="\033[0m"
ok(){ echo -e "  ${G}[ok]${N} $*"; }; warn(){ echo -e "  ${Y}[!!]${N} $*"; }; bad(){ echo -e "  ${R}[ERRO]${N} $*"; }
have(){ command -v "$1" >/dev/null 2>&1; }

ssh_ports(){ ss -ltnpH 2>/dev/null | awk '/"sshd/{n=split($4,a,":"); print a[n]}' | sort -un | tr '\n' ' '; }
ssh_eff(){ sshd -T 2>/dev/null | awk -v k="$1" '$1==k{print $2; exit}'; }
pub_listeners(){ ss -ltnH 2>/dev/null | awk '{print $4}' | grep -vE '^(127\.|\[::1\]|::1)' | sed 's/.*://' | sort -un | tr '\n' ' '; }
api_up(){ curl -fsS -m 5 http://127.0.0.1:3000/health >/dev/null 2>&1; }

fazer_backup(){
  D="$BK/$(date +%Y%m%d-%H%M%S)"; mkdir -p "$D"
  tar -czf "$D/etc.tar.gz" /etc/nginx /etc/ssh /etc/fail2ban /etc/ufw /etc/sysctl.d /etc/sysctl.conf 2>/dev/null
  ufw status verbose >"$D/ufw.txt" 2>&1; ss -ltnp >"$D/portas.txt" 2>&1; sshd -T >"$D/sshd-efetivo.txt" 2>&1
  chmod 700 "$BK" "$D"; echo "$D" >"$BK/ultimo"; ok "cópia das configurações em $D"
}
restaurar_nginx(){
  D="$(cat "$BK/ultimo" 2>/dev/null)"; [ -f "$D/etc.tar.gz" ] || { bad "sem cópia para restaurar o nginx"; return 1; }
  mv /etc/nginx "/etc/nginx.falhou.$(date +%s)" 2>/dev/null; tar -xzf "$D/etc.tar.gz" -C / etc/nginx 2>/dev/null; nginx -t >/dev/null 2>&1 && systemctl reload nginx && ok "nginx restaurado a partir da cópia"
}

# ---------------------------------------------------------------- auditar
auditar(){
  echo "==> AUDITORIA (só leitura)"
  echo "-- Sistema"; echo "  $(. /etc/os-release; echo "$PRETTY_NAME"), $(nproc) vCPU, $(free -m | awk '/Mem:/{print $2}') MB RAM"
  echo "-- Serviços"; for s in nginx nexora-api postgresql fail2ban ssh; do printf "  %-14s %s\n" "$s" "$(systemctl is-active $s 2>&1)"; done
  echo "-- Portas à escuta (fora de localhost)"; ss -ltnpH | awk '$4 !~ /^(127\.|\[::1\])/{print "  "$4"  "$NF}'
  echo "-- SSH efetivo: porta(s) $(ssh_ports) | password=$(ssh_eff passwordauthentication) | root=$(ssh_eff permitrootlogin) | maxauthtries=$(ssh_eff maxauthtries)"
  [ -s /root/.ssh/authorized_keys ] && ok "há $(grep -cE '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys) chave(s) em /root/.ssh/authorized_keys" || warn "sem chaves em /root/.ssh/authorized_keys"
  for f in /etc/ssh/sshd_config.d/*.conf; do [ -f "$f" ] && grep -HiE "PasswordAuthentication|PermitRootLogin" "$f" | sed 's/^/  /'; done
  echo "-- Entradas SSH aceites (últimos 7 dias)"
  journalctl -u ssh -u sshd --since "-7d" --no-pager 2>/dev/null | grep -E "Accepted (password|publickey)" | sed -E 's/.*Accepted (\w+) for (\S+) from (\S+).*/\1 \2 \3/' | sort | uniq -c | sed 's/^/  /' | head -10
  echo "-- Firewall"; ufw status 2>/dev/null | head -12 | sed 's/^/  /'
  echo "-- PostgreSQL: listen_addresses = $(sudo -u postgres psql -Atc 'show listen_addresses' 2>/dev/null || echo '?')"
  echo "-- fail2ban"; fail2ban-client status 2>/dev/null | sed 's/^/  /'
  echo "-- nginx (limites e cabeçalhos)"; grep -rhE "limit_req_zone|limit_conn_zone|server_tokens" /etc/nginx 2>/dev/null | sed 's/^/  /'; ls /etc/nginx/snippets 2>/dev/null | sed 's/^/  snippet: /'
  echo "-- Backups"; systemctl list-timers --no-pager 2>/dev/null | grep -i nexora | sed 's/^/  /'
  echo "-- Atualizações automáticas: $(cat /etc/apt/apt.conf.d/20auto-upgrades 2>/dev/null | tr '\n' ' ')"
}

# ---------------------------------------------------------------- fases
f_firewall(){
  echo "==> Fase: firewall (ufw)"
  have ufw || apt-get install -y -qq ufw >/dev/null 2>&1
  local P; P="$(ssh_ports)"; [ -n "$P" ] || P=22
  local EXTRA=""; for p in $(pub_listeners); do case " $P 80 443 $NX_PORTAS " in *" $p "*) ;; *) EXTRA="$EXTRA $p";; esac; done
  if ! ufw status | grep -q "Status: active" && [ -n "${EXTRA// /}" ] && [ "${NX_FORCAR:-0}" != "1" ]; then
    warn "há portas públicas a escutar que a firewall iria bloquear:${EXTRA}. Não ativei a ufw."
    warn "Se as queres abertas: NX_PORTAS=\"${EXTRA# }\" bash deploy/proteger.sh aplicar   (ou NX_FORCAR=1 para bloquear mesmo assim)"; return
  fi
  for p in $P 80 443 $NX_PORTAS; do ufw allow "$p/tcp" >/dev/null; done
  ufw default deny incoming >/dev/null; ufw default allow outgoing >/dev/null
  ufw --force enable >/dev/null && ok "ufw ativa; abertas: SSH($P) 80 443 $NX_PORTAS"
  ufw status | grep -qE "^($(echo $P | sed 's/ /|/g'))/tcp.*ALLOW" && ok "SSH permitido na firewall" || bad "SSH não aparece permitido: verifica 'ufw status' antes de fechar esta sessão"
}
f_fail2ban(){
  echo "==> Fase: fail2ban"
  have fail2ban-client || apt-get install -y -qq fail2ban >/dev/null 2>&1
  local P; P="$(ssh_ports | awk '{print $1}')"; P="${P:-22}"
  cat >/etc/fail2ban/jail.d/nexora.conf <<EOF
[DEFAULT]
ignoreip = 127.0.0.1/8 ::1 ${NX_IGNORAR:-}
[sshd]
enabled = true
port = $P
maxretry = 4
findtime = 10m
bantime = 1h
EOF
  systemctl enable --now fail2ban >/dev/null 2>&1; systemctl restart fail2ban; sleep 2
  fail2ban-client status sshd >/dev/null 2>&1 && ok "fail2ban ativo (sshd, porta $P, 4 falhas = 1 h)" || bad "fail2ban sshd não arrancou: journalctl -u fail2ban -n 20"
  [ -n "${NX_IGNORAR:-}" ] || warn "dica: NX_IGNORAR=\"O.TEU.IP\" bash deploy/proteger.sh aplicar  evita seres banido por engano"
}
f_sysctl(){
  echo "==> Fase: sysctl (rede)"
  cat >/etc/sysctl.d/99-nexora.conf <<'EOF'
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.icmp_ignore_bogus_error_responses = 1
net.ipv4.tcp_max_syn_backlog = 2048
net.ipv4.tcp_synack_retries = 3
net.core.somaxconn = 1024
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
kernel.dmesg_restrict = 1
EOF
  sysctl -q -p /etc/sysctl.d/99-nexora.conf >/dev/null 2>&1 && ok "parâmetros aplicados" || warn "alguns parâmetros não foram aceites (sem impacto): sysctl -p /etc/sysctl.d/99-nexora.conf"
}
f_postgres(){
  echo "==> Fase: PostgreSQL só em localhost"
  local L; L="$(sudo -u postgres psql -Atc 'show listen_addresses' 2>/dev/null)"
  if [ -z "$L" ]; then warn "não consegui ler listen_addresses"; return; fi
  if echo "$L" | grep -qE '^(localhost|127\.0\.0\.1|::1|127\.0\.0\.1,::1|localhost,127\.0\.0\.1)$'; then ok "listen_addresses = $L"
  else
    warn "listen_addresses = $L: a corrigir para localhost (reinício do PostgreSQL de ~2 s)"
    sudo -u postgres psql -qc "ALTER SYSTEM SET listen_addresses = 'localhost'" && systemctl restart postgresql
    for i in 1 2 3 4 5 6 7 8 9 10; do api_up && break; sleep 1; done
    api_up && ok "PostgreSQL só em localhost e a API voltou a responder" || { bad "a API não respondeu depois do reinício: systemctl restart nexora-api"; systemctl restart nexora-api; }
  fi
  ss -ltnH | awk '{print $4}' | grep -E ':5432$' | grep -vE '^(127\.|\[::1\])' && bad "5432 continua exposta" || ok "5432 não está exposta"
  local H; H="$(grep -vE '^\s*(#|$)' "$(sudo -u postgres psql -Atc 'show hba_file' 2>/dev/null)" 2>/dev/null | grep -E '^host' | grep -vE '127\.0\.0\.1|::1' )"
  [ -n "$H" ] && warn "pg_hba.conf tem regras 'host' fora de localhost (não alterei):\n$H" || ok "pg_hba.conf sem regras remotas"
}
f_nginx(){
  echo "==> Fase: nginx (limites de pedidos, cabeçalhos, /health)"
  have nginx || { bad "nginx não encontrado"; return; }
  local SITE; SITE="$(grep -l "$DOM" /etc/nginx/sites-enabled/* 2>/dev/null | head -1)"; [ -n "$SITE" ] || { bad "não encontrei o site $DOM em /etc/nginx/sites-enabled"; return; }
  SITE="$(readlink -f "$SITE")"; mkdir -p /etc/nginx/snippets
  # zonas de limites (a API já tinha nx_auth e nx_api; acrescenta nx_reg e conexões por IP)
  cat >/etc/nginx/conf.d/nexora-limits.conf <<'EOF'
limit_req_zone $binary_remote_addr zone=nx_auth:10m rate=30r/m;
limit_req_zone $binary_remote_addr zone=nx_api:10m rate=900r/m;
limit_req_zone $binary_remote_addr zone=nx_reg:10m rate=12r/m;
limit_conn_zone $binary_remote_addr zone=nx_conn:10m;
limit_req_status 429;
limit_conn_status 429;
EOF
  # só acrescenta timeouts se ainda não existirem noutro sítio (evita "directive is duplicate")
  local T=/etc/nginx/conf.d/nexora-timeouts.conf; : >"$T"
  for kv in "client_header_timeout 10s" "client_body_timeout 15s" "send_timeout 30s" "reset_timedout_connection on" "client_header_buffer_size 2k" "large_client_header_buffers 4 8k"; do
    k="${kv%% *}"; grep -rqE "^\s*$k\s" /etc/nginx --include=*.conf --exclude=nexora-timeouts.conf --exclude-dir=sites-available 2>/dev/null || echo "$kv;" >>"$T"
  done
  grep -rqE "^\s*server_tokens\s+off" /etc/nginx --include=*.conf 2>/dev/null || echo "server_tokens off;" >>"$T"
  # cabeçalhos de segurança (os que já existiam + 1). Sem CSP: as páginas usam scripts inline e uma CSP estrita partiria o site.
  cat >/etc/nginx/snippets/nexora-sec.conf <<'EOF'
add_header X-Content-Type-Options nosniff always;
add_header X-Frame-Options SAMEORIGIN always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header X-Permitted-Cross-Domain-Policies none always;
limit_conn nx_conn 60;
EOF
  # rotas da API: admin/painel e webhook do Stripe passam para a zona larga (o painel pede estado de 2 em 2 s);
  # registo/acesso rápido por código passam para a zona mais apertada.
  cat >/etc/nginx/snippets/nexora-api.conf <<'EOF'
location ^~ /rest/v1/ {
    limit_req zone=nx_api burst=80 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /auth/v1/ {
    limit_req zone=nx_auth burst=20 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location = /functions/v1/nexora-register {
    limit_req zone=nx_reg burst=10 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /functions/v1/vps- {
    limit_req zone=nx_api burst=80 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location = /functions/v1/admin-audit {
    limit_req zone=nx_api burst=80 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location = /functions/v1/backups {
    limit_req zone=nx_api burst=80 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location = /functions/v1/stripe-webhook {
    limit_req zone=nx_api burst=80 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /functions/v1/ {
    limit_req zone=nx_auth burst=20 nodelay;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location = /health {
    limit_req zone=nx_api burst=20 nodelay;
    access_log off;
    include /etc/nginx/snippets/nexora-proxy.conf;
}
location ^~ /server/ { return 404; }
EOF
  [ -f /etc/nginx/snippets/nexora-proxy.conf ] || { bad "falta /etc/nginx/snippets/nexora-proxy.conf (instalação da API); a restaurar"; restaurar_nginx; return; }
  # ligações no ficheiro do site (uma só vez cada)
  rm -f /etc/nginx/sites-enabled/*.antes-proteger.* /etc/nginx/sites-available/*.antes-proteger.* 2>/dev/null   # restos de versões anteriores: o nginx lê tudo o que está em sites-enabled
  cp -a "$SITE" "$(cat "$BK/ultimo" 2>/dev/null || echo /tmp)/site-antes.conf"
  grep -q 'snippets/nexora-api.conf' "$SITE" || sed -i '0,/^[[:space:]]*location \/ {/s//    include \/etc\/nginx\/snippets\/nexora-api.conf;\n&/' "$SITE"
  grep -q 'snippets/nexora-sec.conf' "$SITE" || sed -i '0,/server_name[^;]*;/s//&\n    include \/etc\/nginx\/snippets\/nexora-sec.conf;/' "$SITE"
  if nginx -t >/tmp/nx-protecao.log 2>&1; then systemctl reload nginx && ok "nginx recarregado com os novos limites e cabeçalhos"; nginx_verificar
  else bad "nginx -t falhou; nada ficou em uso:"; sed 's/^/    /' /tmp/nx-protecao.log; restaurar_nginx; fi
}
nginx_verificar(){
  # confirma na configuração EFETIVA (nginx -T) que as rotas novas estão ativas e não há cópias antigas a ganhar
  local T; T="$(nginx -T 2>/dev/null)"
  echo "$T" | grep -nE "^# configuration file .*(sites-enabled|conf.d)" | sed 's/^/    ficheiro em uso: /' | head -8
  local n1 n2; n1="$(echo "$T" | grep -cE 'location = /health')"; n2="$(echo "$T" | grep -cE 'location \^~ /functions/v1/vps-')"
  [ "$n1" = 1 ] && ok "/health ativo (1 definição)" || warn "/health definido $n1 vez(es) na configuração efetiva"
  [ "$n2" = 1 ] && ok "rotas vps- na zona larga (1 definição)" || warn "rotas vps- definidas $n2 vez(es): há outra configuração do site a ganhar"
  echo "$T" | grep -nE "server_name|listen .*443|location (\^~|=) /(health|functions|rest|auth)" | sed 's/^/    /' | head -40
}
f_updates(){
  echo "==> Fase: atualizações de segurança automáticas"
  apt-get install -y -qq unattended-upgrades >/dev/null 2>&1
  echo 'APT::Periodic::Update-Package-Lists "1"; APT::Periodic::Unattended-Upgrade "1";' >/etc/apt/apt.conf.d/20auto-upgrades
  grep -rq 'Automatic-Reboot "true"' /etc/apt/apt.conf.d 2>/dev/null && warn "reinício automático ativo (pode pôr o site offline): desativa em /etc/apt/apt.conf.d" || ok "ativas, sem reinício automático (o site não cai)"
}
f_perm(){
  echo "==> Fase: ficheiros sensíveis"
  [ -f /etc/nexora/env ] && { chown root:nexora /etc/nexora/env; chmod 640 /etc/nexora/env; ok "/etc/nexora/env 640 root:nexora"; }
  [ -d /var/backups/nexora ] && { chmod 750 /var/backups/nexora 2>/dev/null; ok "/var/backups/nexora 750"; }
}
aplicar(){
  fazer_backup
  # sshd: o ficheiro 99-nexora.conf antigo (harden3.sh) perdia para o 50-cloud-init.conf; fica só o novo 00-
  rm -f /etc/ssh/sshd_config.d/99-nexora.conf
  f_firewall; f_fail2ban; f_sysctl; f_postgres; f_nginx; f_updates; f_perm
  echo; echo "==> Fase aplicada. A correr os testes..."; testar
}

# ---------------------------------------------------------------- SSH
ssh_ativar(){
  echo "==> SSH só por chave (com reversão automática)"
  fazer_backup
  [ -s /root/.ssh/authorized_keys ] && grep -qE '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys || { bad "sem chave em /root/.ssh/authorized_keys. Cria-a NO TEU PC (Windows PowerShell: ssh-keygen -t ed25519) e instala-a: type \$env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh root@IP \"cat >> /root/.ssh/authorized_keys\""; return 1; }
  ssh-keygen -lf /root/.ssh/authorized_keys >/dev/null 2>&1 || { bad "authorized_keys tem uma linha inválida"; return 1; }
  local PK PW
  PK="$(journalctl -u ssh -u sshd --since '-7d' --no-pager 2>/dev/null | grep -c 'Accepted publickey')"
  PW="$(journalctl -u ssh -u sshd --since '-7d' --no-pager 2>/dev/null | grep 'Accepted password' | sed -E 's/.*Accepted password for (\S+) from (\S+).*/\1@\2/' | sort | uniq -c)"
  if [ "$PK" -lt 1 ] && [ "${NX_FORCAR:-0}" != "1" ]; then bad "nenhuma entrada por chave nos últimos 7 dias. Testa a chave (ssh root@IP, sem pedir password) e volta a correr."; return 1; fi
  ok "há $PK entrada(s) por chave nos últimos 7 dias"
  if [ -n "$PW" ] && [ "${NX_FORCAR:-0}" != "1" ]; then
    warn "estas ligações ainda entram com PASSWORD e ficariam bloqueadas (ex.: uma app SSH):"; echo "$PW" | sed 's/^/     /'
    warn "põe a chave nessas apps primeiro. Se tens a certeza: NX_FORCAR=1 bash deploy/proteger.sh ssh-ativar"; return 1
  fi
  cat >"$SSHD_DROP" <<'EOF'
# Nexora - SSH só por chave (00- para ganhar ao 50-cloud-init.conf)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PermitEmptyPasswords no
MaxAuthTries 4
LoginGraceTime 30
X11Forwarding no
EOF
  sshd -t || { bad "sshd -t falhou; a reverter"; rm -f "$SSHD_DROP"; return 1; }
  cat >/usr/local/sbin/nexora-ssh-rollback <<'EOF'
#!/bin/sh
rm -f /etc/ssh/sshd_config.d/00-nexora.conf; sshd -t && (systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null)
logger "nexora: reversão automática do SSH só por chave (não confirmada)"
EOF
  chmod 755 /usr/local/sbin/nexora-ssh-rollback
  systemctl stop nexora-ssh-rollback.timer 2>/dev/null
  systemd-run --quiet --on-active=10m --unit=nexora-ssh-rollback /usr/local/sbin/nexora-ssh-rollback
  systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null
  echo "  efetivo agora: passwordauthentication=$(ssh_eff passwordauthentication)  permitrootlogin=$(ssh_eff permitrootlogin)"
  [ "$(ssh_eff passwordauthentication)" = "no" ] && ok "password desligada" || bad "outra configuração continua a permitir password: grep -ri PasswordAuthentication /etc/ssh"
  echo
  echo "  >>> NÃO FECHES ESTA SESSÃO. Abre OUTRO terminal e entra por chave: ssh root@IP"
  echo "  >>> Se entrar: corre aqui   bash deploy/proteger.sh ssh-confirmar"
  echo "  >>> Se não correres nada, em 10 minutos volta tudo ao anterior sozinho."
}
ssh_confirmar(){ systemctl stop nexora-ssh-rollback.timer nexora-ssh-rollback.service 2>/dev/null; [ -f "$SSHD_DROP" ] && ok "confirmado: SSH só por chave (reversão cancelada)" || warn "o SSH só por chave não está ativo (a reversão já correu?)"; }
ssh_reverter(){ systemctl stop nexora-ssh-rollback.timer 2>/dev/null; rm -f "$SSHD_DROP"; sshd -t && (systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null); ok "password SSH permitida outra vez (passwordauthentication=$(ssh_eff passwordauthentication))"; }

# ---------------------------------------------------------------- testar
PASS=0; FAIL=0
t(){ # t "descrição" comando...
  local d="$1"; shift; local o; o="$("$@" 2>&1)"; local r=$?
  if [ $r -eq 0 ]; then echo -e "  ${G}PASSA${N}  $d${o:+  -> $o}"; PASS=$((PASS+1)); else echo -e "  ${R}FALHA${N}  $d${o:+  -> $o}"; FAIL=$((FAIL+1)); fi
}
code(){ curl -sk -m 10 -o /dev/null -w '%{http_code}' --resolve "$DOM:443:127.0.0.1" "$@"; }
esperar(){ local c; c="$(code "${@:2}")"; case "$c" in $1) echo "HTTP $c"; return 0;; *) echo "HTTP $c (esperado $1)"; return 1;; esac; }
testar(){
  echo "==> TESTES REAIS"
  t "nginx válido (nginx -t)" bash -c 'nginx -t 2>&1 | tail -1 | grep -q successful && echo ok'
  for s in nginx nexora-api postgresql fail2ban ssh; do t "serviço $s ativo" bash -c "[ \"\$(systemctl is-active $s)\" = active ] && echo active"; done
  t "API local /health" bash -c "curl -fsS -m 5 http://127.0.0.1:3000/health"
  t "site online: GET / (nginx local, certificado do domínio validado)" bash -c "curl -fsS -m 10 -o /dev/null -w 'HTTP %{http_code}, ssl_verify=%{ssl_verify_result}' --resolve $DOM:443:127.0.0.1 https://$DOM/ | grep -E 'HTTP 200, ssl_verify=0'"
  t "/health pelo domínio (é o que o UptimeRobot vê)" esperar 200 -H 'Accept: application/json' "https://$DOM/health"
  t "HTTP redireciona para HTTPS (301)" bash -c "curl -s -m 10 -o /dev/null -w '%{http_code}' --resolve $DOM:80:127.0.0.1 http://$DOM/ | grep -q 301 && echo 301"
  t "certificado: dias até expirar (>14)" bash -c "d=\$(echo | openssl s_client -servername $DOM -connect 127.0.0.1:443 2>/dev/null | openssl x509 -noout -enddate | cut -d= -f2); n=\$(( (\$(date -d \"\$d\" +%s) - \$(date +%s)) / 86400 )); echo \"\$n dias\"; [ \$n -gt 14 ]"
  t "páginas: /, /software-para-stands.html, /parcerias.html, /avaliar.html, /robots.txt, /sitemap.xml" bash -c "for p in / /software-para-stands.html /parcerias.html /avaliar.html /robots.txt /sitemap.xml; do c=\$(curl -sk -m 10 -o /dev/null -w '%{http_code}' --resolve $DOM:443:127.0.0.1 https://$DOM\$p); [ \$c = 200 ] || { echo \"\$p=\$c\"; exit 1; }; done; echo todas 200"
  t "login: credenciais erradas respondem 400/401 (não 5xx/403/429)" esperar '40[01]' -X POST -H 'Content-Type: application/json' -H 'apikey: x' -d '{"email":"teste-protecao@invalid.nexora","password":"errada-123"}' "https://$DOM/auth/v1/token?grant_type=password"
  t "registo/acesso rápido: pedido inválido responde 4xx de validação (sem criar nada)" esperar '4[0-2][0-9]' -X POST -H 'Content-Type: application/json' -d '{"action":"teste-protecao"}' "https://$DOM/functions/v1/nexora-register"
  t "painel admin: /functions/v1/vps-status sem sessão responde 401/403 (não 404/5xx)" esperar '40[13]' "https://$DOM/functions/v1/vps-status"
  t "painel admin: 40 pedidos seguidos a vps-status NÃO dão 429 (zona larga)" bash -c "n=0; for i in \$(seq 40); do c=\$(curl -sk -m 5 -o /dev/null -w '%{http_code}' --resolve $DOM:443:127.0.0.1 https://$DOM/functions/v1/vps-status); [ \$c = 429 ] && n=\$((n+1)); done; echo \"\$n x 429\"; [ \$n = 0 ]"
  t "cabeçalhos de segurança na página inicial" bash -c "h=\$(curl -skI -m 10 --resolve $DOM:443:127.0.0.1 https://$DOM/); for k in strict-transport-security x-content-type-options x-frame-options referrer-policy permissions-policy; do echo \"\$h\" | grep -qi \"^\$k:\" || { echo falta \$k; exit 1; }; done; echo 5/5; echo \"\$h\" | grep -qi '^server: nginx/' && { echo ' (versão do nginx visível)'; exit 1; } || true"
  t "limite do login funciona: 80 tentativas rápidas geram 429" bash -c "n=0; for i in \$(seq 80); do c=\$(curl -sk -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' --resolve $DOM:443:127.0.0.1 'https://$DOM/auth/v1/token?grant_type=password'); [ \$c = 429 ] && n=\$((n+1)); done; echo \"\$n x 429\"; [ \$n -gt 0 ]"
  t "PostgreSQL só em localhost (5432)" bash -c "! ss -ltnH | awk '{print \$4}' | grep -E ':5432\$' | grep -vE '^(127\.|\[::1\])'"
  t "API só em localhost (3000)" bash -c "! ss -ltnH | awk '{print \$4}' | grep -E ':3000\$' | grep -vE '^(127\.|\[::1\])'"
  t "portas públicas apenas SSH/80/443 (+NX_PORTAS)" bash -c "for p in $(pub_listeners); do case \" $(ssh_ports) 80 443 $NX_PORTAS \" in *\" \$p \"*) ;; *) echo \"extra: \$p\"; exit 1;; esac; done; echo ok"
  t "ufw ativa" bash -c "ufw status | grep -q 'Status: active' && echo active"
  t "fail2ban com jail sshd" bash -c "fail2ban-client status sshd >/dev/null && echo ok"
  t "SSH: porta(s) $(ssh_ports) | password=$(ssh_eff passwordauthentication)" bash -c "echo informativo"
  t "backups: timers nexora ativos" bash -c "systemctl list-timers --no-pager | grep -ci nexora | awk '{print \$1\" timers\"; exit !(\$1>0)}'"
  t "backups: estado recente (≤ 2 h)" bash -c "f=/var/lib/nexora-backup/status.json; [ -f \$f ] || { echo sem status.json; exit 1; }; a=\$(( (\$(date +%s) - \$(stat -c %Y \$f)) / 60 )); echo \"atualizado há \$a min\"; [ \$a -le 120 ]"
  echo; echo "RESULTADO: $PASS passam, $FAIL falham."
  [ $FAIL -eq 0 ] && echo "Tudo confirmado." || echo "Há falhas acima: não consideres isto concluído até estarem resolvidas."
  echo "Nota: a app Nexora Control por SSH não pode ser testada daqui; confirma na app depois de correr o ssh-ativar."
}

[ "${NX_SOURCE:-0}" = 1 ] && return 0 2>/dev/null
case "$CMD" in
  auditar) auditar;; aplicar) aplicar;; nginx) fazer_backup; f_nginx;; ssh-ativar) ssh_ativar;; ssh-confirmar) ssh_confirmar;; ssh-reverter) ssh_reverter;; testar) testar;;
  *) sed -n 2,12p "$0"; exit 1;;
esac
