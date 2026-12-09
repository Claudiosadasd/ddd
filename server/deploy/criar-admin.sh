#!/usr/bin/env bash
# Nexora - cria (ou repõe a palavra-passe de) um administrador do painel, com login próprio.
# Uso (como root):  bash criar-admin.sh claudio      |   bash criar-admin.sh ricardo
# A palavra-passe é pedida no terminal (não fica em histórico nem em ficheiros). Mínimo 10 caracteres.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Correr como root."; exit 1; }
U="${1:-}"
[[ "$U" =~ ^[a-z0-9._-]{3,30}$ ]] || { echo "Uso: bash criar-admin.sh <utilizador>  (3-30 letras minúsculas/números . _ -)"; exit 1; }
read -r -s -p "Palavra-passe para '$U' (min. 10): " P1; echo
read -r -s -p "Repetir: " P2; echo
[ "$P1" = "$P2" ] || { echo "Não coincidem."; exit 1; }
[ "${#P1}" -ge 10 ] || { echo "Demasiado curta."; exit 1; }
HASH=$(cd /opt/nexora/server && NXPW="$P1" node -e "require('bcryptjs').hash(process.env.NXPW,10).then(h=>process.stdout.write(h))")
runuser -u nexora -- psql -d nexora -v ON_ERROR_STOP=1 -q -v u="$U" -v h="$HASH" <<'SQL'
\set em :u '@admin.nexora.invalid'
with x as (
  insert into auth.users(email, encrypted_password, email_confirmed_at)
  values (:'em', :'h', now())
  on conflict (lower(email)) do update set encrypted_password = excluded.encrypted_password, banned_until = null, deleted_at = null
  returning id)
insert into public.platform_admins(user_id, username) select id, :'u' from x
on conflict (user_id) do update set username = excluded.username;
SQL
echo "OK: administrador '$U' pronto. Entra no painel com o utilizador '$U' e essa palavra-passe."
