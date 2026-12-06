#!/usr/bin/env bash
# Apaga contas (stands + utilizadores) sem atividade há mais de N dias (por omissão 14).
# Sem argumentos = SÓ MOSTRA o que seria apagado. Para apagar: bash limpar-contas.sh --apagar [dias]
# Nunca apaga: contas pagas/ativas, demos, administradores da plataforma.
set -euo pipefail
APAGAR=0; DIAS=14
for a in "$@"; do case "$a" in --apagar) APAGAR=1;; ''|*[!0-9]*) ;; *) DIAS="$a";; esac; done
# Contas PROTEGIDAS (nunca apagadas): estes emails, qualquer email/stand com "demo",
# e os emails que acrescentar (um por linha) em /etc/nexora/proteger-contas.txt
PROT="'claudio.estarola@gmail.com','ricardoadsimoes@gmail.com'"
if [ -f /etc/nexora/proteger-contas.txt ]; then
  while IFS= read -r l; do l="${l//\'/}"; l="$(echo "$l" | tr -d '\r' | xargs)"; [ -n "$l" ] && PROT="$PROT,'${l,,}'"; done < /etc/nexora/proteger-contas.txt
fi
PSQL() { sudo -u postgres psql -d nexora -v ON_ERROR_STOP=1 -X "$@"; }

# Última atividade de uma conta = a mais recente entre: criação, último login, sessões, dados guardados
read -r -d '' CTE <<SQL || true
create temp table _inativas as
select s.id as stand_id, s.name,
  greatest(s.created_at,
    coalesce((select max(u.last_sign_in_at) from public.profiles p join auth.users u on u.id=p.id where p.stand_id=s.id), s.created_at),
    coalesce((select max(r.created_at) from public.profiles p join auth.refresh_tokens r on r.user_id=p.id where p.stand_id=s.id), s.created_at),
    coalesce((select max(u.created_at) from public.profiles p join auth.users u on u.id=p.id where p.stand_id=s.id), s.created_at),
    coalesce((select d.updated_at from public.stand_data d where d.stand_id=s.id), s.created_at)
  ) as ultima
from public.stands s
left join public.subscriptions sb on sb.stand_id=s.id
where not s.is_demo
  and coalesce(sb.plan,'free')='free'
  and s.name not ilike '%demo%'
  and not exists (select 1 from public.profiles p join auth.users u on u.id=p.id where p.stand_id=s.id and (lower(u.email) in ($PROT) or u.email ilike '%demo%'))
  and not exists (select 1 from public.profiles p join public.platform_admins a on a.user_id=p.id where p.stand_id=s.id);
delete from _inativas where ultima > now() - interval '$DIAS days';
SQL

echo "== Contas gratuitas sem atividade há mais de $DIAS dias =="
PSQL -c "$CTE" -c "select name as stand, to_char(ultima,'YYYY-MM-DD HH24:MI') as ultima_atividade,
  (select string_agg(u.email, ', ') from public.profiles p join auth.users u on u.id=p.id where p.stand_id=i.stand_id) as utilizadores
  from _inativas i order by ultima;" -c "select count(*) as total from _inativas;"

if [ "$APAGAR" != 1 ]; then
  echo; echo "Nada foi apagado (modo de simulação). Para apagar mesmo: bash $0 --apagar $DIAS"; exit 0
fi

read -r -p "Escreva APAGAR para eliminar definitivamente as contas acima: " R
[ "$R" = "APAGAR" ] || { echo "Cancelado."; exit 1; }

install -d -m 700 /var/backups/nexora
F="/var/backups/nexora/antes-limpeza-$(date +%F-%H%M).sql.gz"
sudo -u postgres pg_dump nexora | gzip > "$F"; gzip -t "$F"; echo "Cópia de segurança antes de apagar: $F"

PSQL <<SQL
begin;
$CTE
create temp table _users as select p.id from public.profiles p where p.stand_id in (select stand_id from _inativas);
delete from public.support_chats where stand_id in (select stand_id from _inativas);
delete from public.tickets where stand_id in (select stand_id from _inativas);
delete from public.stands where id in (select stand_id from _inativas);
delete from auth.users where id in (select id from _users);
select count(*) as contas_apagadas from _inativas;
commit;
SQL
echo "Concluído."
