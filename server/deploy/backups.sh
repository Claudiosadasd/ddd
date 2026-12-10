#!/usr/bin/env bash
# Nexora - instala/atualiza as cópias de segurança: diária (03:17, 14 dias) + de 5 em 5 min (só a última) + estado para o painel de admin.
# Uso (root):  bash backups.sh     (idempotente; o update.sh chama-o)
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
install -m 750 "$H/backup-diario.sh" /usr/local/sbin/nexora-backup
install -m 750 "$H/backup-5min.sh"   /usr/local/sbin/nexora-backup-5min
install -m 750 "$H/backup-status.js" /usr/local/sbin/nexora-backup-status
install -d -m 755 /var/lib/nexora-backup; install -d -m 700 /var/backups/nexora /var/backups/nexora-ultimo
# remove as agendas antigas que se atropelavam (mesmo nome de ficheiro) e a versão provisória do script de 5 min
rm -f /etc/cron.d/nexora-backup /usr/local/bin/nexora-backup.sh
echo '*/5 * * * * root flock -n /run/nexora-backup-5min.lock /usr/local/sbin/nexora-backup-5min >> /var/log/nexora-backup.log 2>&1' > /etc/cron.d/nexora-backup-5min
chmod 644 /etc/cron.d/nexora-backup-5min
cat > /etc/systemd/system/nexora-backup.service <<'EOT'
[Unit]
Description=Nexora - cópia de segurança diária
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/nexora-backup
EOT
cat > /etc/systemd/system/nexora-backup.timer <<'EOT'
[Unit]
Description=Nexora - cópia de segurança diária
[Timer]
OnCalendar=*-*-* 03:17:00
Persistent=true
[Install]
WantedBy=timers.target
EOT
# limpeza semanal (terça-feira 04:30) das cópias antigas
install -m 750 "$H/limpar-backups.sh" /usr/local/sbin/nexora-limpar-backups
cat > /etc/systemd/system/nexora-limpar-backups.service <<'EOT'
[Unit]
Description=Nexora - apagar cópias de segurança antigas
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/nexora-limpar-backups
EOT
cat > /etc/systemd/system/nexora-limpar-backups.timer <<'EOT'
[Unit]
Description=Nexora - limpeza de cópias antigas (terças-feiras)
[Timer]
OnCalendar=Tue *-*-* 04:30:00
Persistent=true
[Install]
WantedBy=timers.target
EOT
systemctl daemon-reload; systemctl enable --now nexora-backup.timer nexora-limpar-backups.timer >/dev/null 2>&1
# primeira passagem: 5 min já; diária só se ainda não houver a de hoje
/usr/local/sbin/nexora-backup-5min || echo "AVISO: cópia de 5 min falhou (ver /var/lib/nexora-backup/erro-5min.txt)"
[ -f "/var/backups/nexora/diario-$(date +%F).sql.gz" ] || /usr/local/sbin/nexora-backup || echo "AVISO: cópia diária falhou (ver /var/lib/nexora-backup/erro-diario.txt)"
/usr/local/sbin/nexora-backup-status
echo "BACKUPS OK · diária 03:17 (14 dias) em /var/backups/nexora · 5 min em /var/backups/nexora-ultimo"
