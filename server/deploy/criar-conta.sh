#!/usr/bin/env bash
# Nexora - cria uma conta de cliente (já confirmada) com um nome de stand e gera o código de ACESSO RÁPIDO (8 dígitos).
# Uso (como root):  bash criar-conta.sh "Kassula" kassula@nexora-auto.com
# A palavra-passe é gerada aleatoriamente e o código é mostrado UMA vez no terminal (na base de dados só fica o hash).
# Se a conta já existir, repõe a palavra-passe e gera um código novo.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Correr como root."; exit 1; }
NAME="${1:-}"; EM="$(echo "${2:-}" | tr 'A-Z' 'a-z')"
[ -n "$NAME" ] && [[ "$EM" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$ ]] || { echo "Uso: bash criar-conta.sh \"Nome\" email@dominio.com"; exit 1; }
cd /opt/nexora/server
PW="$(node -e "const c=require('crypto');const a='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';let s='';for(let i=0;i<14;i++)s+=a[c.randomInt(a.length)];process.stdout.write(s+'7')")"
HASH="$(NXPW="$PW" node -e "require('bcryptjs').hash(process.env.NXPW,10).then(h=>process.stdout.write(h))")"
CODE="$(node -e "process.stdout.write(String(require('crypto').randomInt(0,100000000)).padStart(8,'0'))")"
CH="$(printf 'quick:%s' "$CODE" | sha256sum | cut -d' ' -f1)"
META="$(NXN="$NAME" node -e "process.stdout.write(JSON.stringify({full_name:process.env.NXN,stand_name:process.env.NXN}))")"
runuser -u nexora -- psql -d nexora -v ON_ERROR_STOP=1 -q -v em="$EM" -v h="$HASH" -v m="$META" -v ch="$CH" <<'SQL'
with u as (
  insert into auth.users(email, encrypted_password, email_confirmed_at, raw_user_meta_data)
  values (:'em', :'h', now(), :'m'::jsonb)
  on conflict (lower(email)) do update set encrypted_password = excluded.encrypted_password, email_confirmed_at = coalesce(auth.users.email_confirmed_at, now()), banned_until = null, deleted_at = null
  returning id)
insert into public.quick_codes(user_id, code_hash) select id, :'ch' from u
on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now();
SQL
echo
echo "Conta pronta:  $NAME  <$EM>"
echo "Acesso rápido (8 dígitos): ${CODE:0:4}-${CODE:4}"
echo "Palavra-passe (login normal): $PW"
echo "Guarda isto agora: o código e a palavra-passe não voltam a ser mostrados."
