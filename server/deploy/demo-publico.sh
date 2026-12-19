#!/usr/bin/env bash
# Publica 9 viaturas de exemplo BMW e Toyota (fotos reais e ficha completa) no stand virtual,
# a partir da conta demo (demo@nexora.pt). Seguro de repetir: atualiza em vez de duplicar.
# Para retirar: bash demo-publico.sh --retirar
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
DIR="${PHOTOS_DIR:-/var/lib/nexora/fotos}"
PSQL() { sudo -u postgres psql -d nexora -v ON_ERROR_STOP=1 -X -q -t -A "$@"; }
SID=$(PSQL -c "select p.stand_id from public.profiles p join auth.users u on u.id=p.id where lower(u.email)='demo@nexora.pt' limit 1")
[ -n "$SID" ] || { echo "Conta demo@nexora.pt não encontrada."; exit 1; }
install -d -m 750 -o nexora -g nexora "$DIR"
# remove as demos antigas deste script (fotos incluídas)
for F in $(PSQL -c "select p.file from public.listing_photos p join public.listings l on l.id=p.listing_id where l.stand_id='$SID' and l.vehicle_ref like 'demo-pub-%'"); do rm -f "$DIR/$F" "$DIR/${F%.jpg}_t.jpg"; done
PSQL -c "delete from public.listings where stand_id='$SID' and vehicle_ref like 'demo-pub-%'"
if [ "${1:-}" = "--retirar" ]; then echo "Exemplos retirados."; exit 0; fi
python3 - "$D" "$SID" "$DIR" <<'PY'
import json,sys,uuid,shutil,subprocess,os
D,SID,DIR=sys.argv[1:4]
cars=json.load(open(D+'/demo-fotos/cars.json'))
def q(s): return "'"+str(s).replace("'","''")+"'"
sql=['begin;']
for i,c in enumerate(cars):
    lid=str(uuid.uuid4())
    sql.append(f"insert into public.listings(id,stand_id,brand,model,version,plate,year,km,fuel,color,price_cents,notes,vehicle_ref,is_public,description,created_at) values ('{lid}','{SID}',{q(c['marca'])},{q(c['modelo'])},{q(c['versao'])},{q('DM-%02d-XX'%(i+1))},{c['ano']},{c['km']},{q(c['comb'])},{q(c['cor'])},{c['preco']},{q(c['desc'][:290])},{q(c['ref'])},true,{q(c['desc'])},now()-interval '{i} minutes');")
    for k in range(1,c["fotos"]+1):
        fid=str(uuid.uuid4())
        for suf in ('','_t'):
            shutil.copyfile(f"{D}/demo-fotos/{c['ref']}-{k}{suf}.jpg", f"{DIR}/{fid}{suf}.jpg")
        sql.append(f"insert into public.listing_photos(listing_id,stand_id,file,ord) values ('{lid}','{SID}','{fid}.jpg',{k-1});")
sql.append('commit;')
subprocess.run(['sudo','-u','postgres','psql','-d','nexora','-v','ON_ERROR_STOP=1','-X','-q'],input='\n'.join(sql).encode(),check=True)
PY
chown -R nexora:nexora "$DIR"; chmod 640 "$DIR"/*.jpg
echo "OK: $(PSQL -c "select count(*) from public.listings where stand_id='$SID' and is_public") anúncios públicos. Abra https://nexora-auto.com/carros.html?sort=recent"
