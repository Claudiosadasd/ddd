'use strict';
// Estado das cópias de segurança para o painel de admin (só leitura de /var/lib/nexora-backup/status.json,
// escrito pelos scripts de cópia). Calcula se está tudo em dia e diz o que está mal, se estiver.
const fs = require('fs');
const FILE = process.env.NX_STATUS_FILE || '/var/lib/nexora-backup/status.json';
const DAILY_MAX_H = 26;      // a diária corre às 03:17; passadas 26 h está atrasada
const FIVE_MAX_MIN = 12;     // a de 5 em 5 min; passados 12 min está atrasada
const STATUS_MAX_MIN = 12;   // o próprio ficheiro de estado tem de ser recente

function snapshot(now) {
  now = now || Date.now();
  let s;
  try { s = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch (e) { return { available: false, ok: false, problems: ['Ainda não há estado das cópias de segurança (correr: bash /opt/nexora/server/deploy/backups.sh).'], now: new Date(now).toISOString(), daily: [], latest: null }; }
  const problems = [];
  const age = (iso) => (iso ? now - Date.parse(iso) : Infinity);
  if (age(s.updated) > STATUS_MAX_MIN * 60e3) problems.push('O estado das cópias não é atualizado há mais de ' + STATUS_MAX_MIN + ' min (o agendamento pode ter parado).');
  const d0 = s.daily && s.daily[0];
  if (!d0) problems.push('Ainda não existe nenhuma cópia diária.');
  else {
    if (age(d0.created) > DAILY_MAX_H * 3600e3) problems.push('A última cópia diária tem mais de ' + DAILY_MAX_H + ' h.');
    (s.daily || []).forEach((d) => { if (!d.ok) problems.push('A cópia diária de ' + d.day + ' não passou na verificação.'); });
  }
  if (!s.latest || !s.latest.ok) problems.push('A cópia de 5 em 5 min está incompleta.');
  else if (age(s.latest.created) > FIVE_MAX_MIN * 60e3) problems.push('A cópia de 5 em 5 min tem mais de ' + FIVE_MAX_MIN + ' min.');
  if (s.error_daily) problems.push(s.error_daily);
  if (s.error_5min) problems.push(s.error_5min);
  return { available: true, ok: problems.length === 0, problems, now: new Date(now).toISOString(), updated: s.updated, daily: s.daily || [], latest: s.latest, disk: s.disk };
}
module.exports = { snapshot };
