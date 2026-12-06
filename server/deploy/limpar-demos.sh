#!/usr/bin/env bash
# Apaga TODAS as contas demo exceto a oficial (demo@nexora.pt / "Auto Norte, Lda. (Demo)").
# Sem argumentos = só mostra. Para apagar: bash limpar-demos.sh --apagar
set -euo pipefail
PSQL() { sudo -u postgres psql -d nexora -v ON_ERROR_STOP=1 -X "$@"; }
read -r -d '' SEL <<'SQL' || true
create temp table _demos as
select s.id as stand_id, s.name from public.stands s
where (s.is_demo or s.name ilike '%demo%'
       or exists (select 1 from public.profiles p join auth.users u on u.id=p.id where p.stand_id=s.id and u.email ilike '%demo%'))
  and s.name <> 'Auto Norte, Lda. (Demo)'
  and not exists (select 1 from public.profiles p join auth.users u on u.id=p.id where p.stand_id=s.id and lower(u.email)='demo@nexora.pt')
  and not exists (select 1 from public.profiles p join public.platform_admins a on a.user_id=p.id where p.stand_id=s.id);
SQL
echo "== Contas demo a apagar (a oficial 'Auto Norte, Lda. (Demo)' fica) =="
PSQL -c "$SEL" -c "select d.name as stand, (select string_agg(u.email, ', ') from public.profiles p join auth.users u on u.id=p.id where p.stand_id=d.stand_id) as utilizadores from _demos d order by 1;" -c "select count(*) as total from _demos;" -c "select name as fica_a_oficial from public.stands where name='Auto Norte, Lda. (Demo)';"
if [ "${1:-}" != "--apagar" ]; then echo; echo "Nada foi apagado. Para apagar: bash $0 --apagar"; exit 0; fi
read -r -p "Escreva APAGAR para eliminar definitivamente as contas demo acima: " R
[ "$R" = "APAGAR" ] || { echo "Cancelado."; exit 1; }
install -d -m 700 /var/backups/nexora
F="/var/backups/nexora/antes-limpeza-demos-$(date +%F-%H%M).sql.gz"
sudo -u postgres pg_dump nexora | gzip > "$F"; gzip -t "$F"; echo "Cópia de segurança antes de apagar: $F"
PSQL <<SQL
begin;
$SEL
create temp table _du as select p.id from public.profiles p where p.stand_id in (select stand_id from _demos);
delete from public.support_chats where stand_id in (select stand_id from _demos);
delete from public.tickets where stand_id in (select stand_id from _demos) or user_id in (select id from _du);
delete from public.stands where id in (select stand_id from _demos);
delete from auth.users where id in (select id from _du);
select count(*) as demos_apagadas from _demos;
commit;
SQL
echo "Concluído."
