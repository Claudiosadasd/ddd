'use strict';
// Monitorização da VPS: amostras por minuto (histórico 48 h), alertas por WhatsApp (CallMeBot),
// reinício de serviços (via ajudante root, ver deploy/ctl.sh) e registo de ações dos administradores.
const net = require('net');
const fs = require('fs');
const sysinfo = require('./sysinfo');
const backups = require('./backups');

const CTL = process.env.NX_CTL_DIR || '/var/lib/nexora-ctl';
const RESTARTABLE = ['nginx', 'nexora-api', 'postgresql', 'fail2ban', 'postfix', 'dovecot'];
const CRITICAL = ['nginx', 'postgresql', 'fail2ban'];       // se pararem, avisa (a API só pode avisar se estiver viva)
const RESEND_MS = 6 * 3600e3;                                // repete o mesmo aviso no máximo de 6 em 6 h
const KEEP_H = 48;

async function init(pool) {
  await pool.query(`create table if not exists public.vps_metrics (
    ts timestamptz primary key default now(), cpu real, mem real, disk real, db_ms integer, net_ms integer)`);
  await pool.query(`create table if not exists public.vps_alerts (
    id bigserial primary key, ts timestamptz not null default now(), kind text not null, msg text not null, sent boolean not null default false)`);
  await pool.query(`create table if not exists public.admin_audit (
    id bigserial primary key, ts timestamptz not null default now(), admin text, action text not null, detail text)`);
  await pool.query('alter table public.vps_metrics enable row level security');
  await pool.query('alter table public.vps_alerts enable row level security');
  await pool.query('alter table public.admin_audit enable row level security');
}

// latência VPS -> internet: tempo de ligação TCP a um servidor DNS público (sem enviar dados)
function tcpPing(host, port, ms) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let done = false;
    const s = net.connect({ host, port, timeout: ms || 2000 });
    const end = (v) => { if (done) return; done = true; s.destroy(); resolve(v); };
    s.on('connect', () => end(Date.now() - t0));
    s.on('timeout', () => end(null));
    s.on('error', () => end(null));
  });
}
async function internetMs() {
  const a = await tcpPing('1.1.1.1', 443); if (a != null) return a;
  return tcpPing('8.8.8.8', 443);
}

async function audit(pool, admin, action, detail) {
  try { await pool.query('insert into public.admin_audit(admin, action, detail) values ($1, $2, $3)', [String(admin || '').slice(0, 120), String(action).slice(0, 80), String(detail || '').slice(0, 500)]); }
  catch (e) { console.error('audit', e.message); }
}

async function notify(pool, txt, fetchImpl) {
  try {
    const r = await pool.query("select k, v from app_secrets where k in ('callmebot_key','callmebot_phone')");
    const cfg = {}; r.rows.forEach((x) => { cfg[x.k] = x.v; });
    if (!cfg.callmebot_key || !cfg.callmebot_phone) return false;
    const f = fetchImpl || fetch;
    const res = await f('https://api.callmebot.com/whatsapp.php?phone=' + encodeURIComponent(cfg.callmebot_phone) + '&text=' + encodeURIComponent(txt) + '&apikey=' + encodeURIComponent(cfg.callmebot_key));
    return !!(res && res.ok);
  } catch (e) { console.error('whatsapp', e.message); return false; }
}

// Avaliação das condições de alerta a partir de uma amostra. Função pura (testável).
function conditions(snap, bk, now) {
  const out = [];
  const d = snap.disk;
  if (d && d.pct > 80) out.push({ key: 'disk', need: 1, msg: 'Disco a ' + d.pct.toFixed(0) + '% (limite 80%).' });
  const m = snap.mem;
  if (m && m.pct > 85) out.push({ key: 'mem', need: 3, msg: 'Memória a ' + m.pct.toFixed(0) + '% (limite 85%).' });
  if (snap.db && snap.db.ok === false) out.push({ key: 'db', need: 2, msg: 'A base de dados não responde.' });
  Object.keys(snap.services || {}).forEach((k) => {
    if (CRITICAL.includes(k) && snap.services[k] !== 'active') out.push({ key: 'svc-' + k, need: 2, msg: 'O serviço ' + k + ' está ' + snap.services[k] + '.' });
  });
  if (snap.cert && snap.cert.days_left < 10) out.push({ key: 'cert', need: 1, msg: 'O certificado HTTPS expira em ' + snap.cert.days_left + ' dias.' });
  if (bk && bk.available) {
    const t = bk.latest && bk.latest.created ? Date.parse(bk.latest.created) : (bk.daily && bk.daily[0] ? Date.parse(bk.daily[0].created) : 0);
    if (!t || now - t > 2 * 3600e3) out.push({ key: 'backup', need: 1, msg: 'A última cópia de segurança tem mais de 2 h' + (t ? ' (' + new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC).' : '.') });
  } else if (bk && !bk.available) out.push({ key: 'backup', need: 3, msg: 'Não há estado das cópias de segurança.' });
  return out;
}

const state = new Map(); // key -> { n, active, lastSent }
async function evaluate(pool, snap, bk, now, fetchImpl) {
  const conds = conditions(snap, bk, now);
  const seen = new Set();
  for (const c of conds) {
    seen.add(c.key);
    const s = state.get(c.key) || { n: 0, active: false, lastSent: 0 };
    s.n++;
    if (s.n >= c.need && (!s.active || now - s.lastSent > RESEND_MS)) {
      const sent = await notify(pool, 'NEXORA VPS - ALERTA: ' + c.msg, fetchImpl);
      await pool.query('insert into public.vps_alerts(kind, msg, sent) values ($1, $2, $3)', [c.key, c.msg, sent]).catch(() => {});
      s.active = true; s.lastSent = now;
    }
    state.set(c.key, s);
  }
  for (const [k, s] of state) {
    if (seen.has(k)) continue;
    if (s.active) {
      const sent = await notify(pool, 'NEXORA VPS - recuperado: ' + k, fetchImpl);
      await pool.query('insert into public.vps_alerts(kind, msg, sent) values ($1, $2, $3)', [k, 'Recuperado: ' + k, sent]).catch(() => {});
    }
    state.delete(k);
  }
  return conds;
}

async function sampleOnce(pool, fetchImpl) {
  const [snap, nms] = await Promise.all([sysinfo.snapshot(pool), internetMs()]);
  const now = Date.now();
  await pool.query('insert into public.vps_metrics(ts, cpu, mem, disk, db_ms, net_ms) values (now(), $1, $2, $3, $4, $5) on conflict (ts) do nothing',
    [snap.cpu_pct, snap.mem && snap.mem.pct, snap.disk && snap.disk.pct, snap.db && snap.db.ok ? snap.db.latency_ms : null, nms]);
  await evaluate(pool, snap, backups.snapshot(now), now, fetchImpl);
  return snap;
}

let timer = null, cleanT = null;
async function start(pool) {
  await init(pool);
  const tick = () => sampleOnce(pool).catch((e) => console.error('monitor', e.message));
  tick(); timer = setInterval(tick, 60e3); timer.unref();
  const clean = () => {
    pool.query("delete from public.vps_metrics where ts < now() - make_interval(hours => $1)", [KEEP_H]).catch(() => {});
    pool.query("delete from public.vps_alerts where ts < now() - interval '30 days'").catch(() => {});
    pool.query("delete from public.admin_audit where ts < now() - interval '365 days'").catch(() => {});
  };
  clean(); cleanT = setInterval(clean, 6 * 3600e3); cleanT.unref();
}

async function history(pool, hours) {
  const h = Math.max(1, Math.min(48, Number(hours) || 24));
  const bucket = h <= 6 ? 60 : h <= 24 ? 300 : 600;
  const r = await pool.query(`select extract(epoch from to_timestamp(floor(extract(epoch from ts) / $1::int) * $1::int))::bigint t,
      round(avg(cpu)::numeric, 1)::float cpu, round(avg(mem)::numeric, 1)::float mem, round(avg(disk)::numeric, 1)::float disk,
      round(avg(db_ms)::numeric, 0)::float db_ms, round(avg(net_ms)::numeric, 0)::float net_ms
    from public.vps_metrics where ts > now() - make_interval(hours => $2::int) group by 1 order by 1`, [bucket, h]);
  const al = await pool.query('select ts, kind, msg, sent from public.vps_alerts order by id desc limit 15');
  return { hours: h, bucket_s: bucket, points: r.rows, alerts: al.rows };
}

// Reinício de um serviço: o ajudante root (nexora-ctl) lê o pedido, valida o nome e executa.
async function restartService(pool, admin, name) {
  if (!RESTARTABLE.includes(name)) return { status: 400, body: { error: 'Serviço não permitido.' } };
  if (!fs.existsSync(CTL + '/in')) return { status: 503, body: { error: 'O ajudante de reinício não está instalado. Corra: bash /opt/nexora/server/deploy/ctl.sh' } };
  const req = CTL + '/in/request', res = CTL + '/result.json';
  const id = String(Date.now());
  fs.writeFileSync(req + '.tmp', JSON.stringify({ id, service: name }), { mode: 0o640 });
  fs.renameSync(req + '.tmp', req);
  await audit(pool, admin, 'reiniciar-servico', name);
  if (name === 'nexora-api') return { status: 202, body: { ok: true, pending: true, message: 'A API vai reiniciar; volta a estar online em alguns segundos.' } };
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { const j = JSON.parse(fs.readFileSync(res, 'utf8')); if (j.id === id) return { status: j.ok ? 200 : 500, body: { ok: !!j.ok, service: name, state: j.state, error: j.ok ? undefined : 'Falhou: ' + String(j.out || '').slice(0, 200) } }; } catch (e) { /* ainda não */ }
  }
  return { status: 504, body: { error: 'O ajudante não respondeu a tempo (verifique: systemctl status nexora-ctl.path).' } };
}

async function auditList(pool) {
  const r = await pool.query('select ts, admin, action, detail from public.admin_audit order by id desc limit 200');
  return r.rows;
}

module.exports = { internetMs, init, start, sampleOnce, history, restartService, audit, auditList, notify, conditions, evaluate, RESTARTABLE, _state: state };
