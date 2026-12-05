'use strict';
// Estado da VPS em tempo real (só para o admin da plataforma): CPU, memória, disco, rede, base de dados e serviços.
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');

const run = (cmd, args, ms) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: ms || 2500 }, (e, out) => resolve(e ? '' : String(out).trim()));
});

let lastNet = null;
function netRates() {
  try {
    const t = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2);
    let rx = 0, tx = 0;
    for (const l of t) {
      const m = l.trim().match(/^([^:]+):\s*(\d+)(?:\s+\d+){7}\s+(\d+)/);
      if (!m || m[1] === 'lo') continue;
      rx += Number(m[2]); tx += Number(m[3]);
    }
    const now = Date.now(); let out = { rx_bytes: rx, tx_bytes: tx, rx_bps: null, tx_bps: null };
    if (lastNet && now > lastNet.t) { const dt = (now - lastNet.t) / 1000; out.rx_bps = Math.max(0, (rx - lastNet.rx) / dt); out.tx_bps = Math.max(0, (tx - lastNet.tx) / dt); }
    lastNet = { t: now, rx, tx };
    return out;
  } catch (e) { return null; }
}

function disk(p) {
  try { const s = fs.statfsSync(p); const total = s.blocks * s.bsize, free = s.bavail * s.bsize; return { path: p, total, free, used: total - free, pct: total ? Math.round((total - free) / total * 1000) / 10 : 0, inodes_free_pct: s.files ? Math.round(s.ffree / s.files * 1000) / 10 : null }; }
  catch (e) { return null; }
}

function cpuPct() {
  // percentagem de CPU numa janela curta (amostra de 250 ms)
  const snap = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
  const a = snap();
  return new Promise((r) => setTimeout(() => { const b = snap(); const d = b.all - a.all; r(d > 0 ? Math.round((1 - (b.idle - a.idle) / d) * 1000) / 10 : 0); }, 250));
}

function memInfo() {
  let avail = os.freemem();
  try { const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/); if (m) avail = Number(m[1]) * 1024; } catch (e) { /* usa freemem */ }
  const total = os.totalmem();
  let swapT = 0, swapF = 0;
  try { const t = fs.readFileSync('/proc/meminfo', 'utf8'); swapT = Number((t.match(/SwapTotal:\s+(\d+)/) || [0, 0])[1]) * 1024; swapF = Number((t.match(/SwapFree:\s+(\d+)/) || [0, 0])[1]) * 1024; } catch (e) { /* sem swap */ }
  return { total, available: avail, used: total - avail, pct: Math.round((total - avail) / total * 1000) / 10, swap_total: swapT, swap_used: swapT - swapF };
}

async function services() {
  const names = ['nginx', 'nexora-api', 'postgresql', 'fail2ban', 'ufw', 'postfix', 'dovecot'];
  const out = {};
  await Promise.all(names.map(async (n) => { const r = await run('systemctl', ['is-active', n]); out[n] = r || 'desconhecido'; }));
  return out;
}

async function certExpiry() {
  const t = await run('openssl', ['x509', '-enddate', '-noout', '-in', '/etc/letsencrypt/live/nexora-auto.com/cert.pem']);
  const m = t.match(/notAfter=(.*)/);
  if (!m) return null;
  const d = new Date(m[1]); if (isNaN(d)) return null;
  return { expires: d.toISOString(), days_left: Math.floor((d - Date.now()) / 86400000) };
}

async function snapshot(pool) {
  const t0 = Date.now();
  let db = { ok: false };
  try {
    await pool.query('select 1'); const lat = Date.now() - t0;
    const r = await pool.query("select pg_database_size(current_database())::bigint size, (select count(*) from pg_stat_activity where datname = current_database())::int conns, (select count(*) from pg_stat_activity where datname = current_database() and state = 'active')::int active, (select setting::int from pg_settings where name = 'max_connections') maxc, (select count(*) from auth.users)::int users, (select count(*) from public.stands)::int stands, pg_postmaster_start_time() started");
    const x = r.rows[0];
    db = { ok: true, latency_ms: lat, size_bytes: Number(x.size), connections: x.conns, active: x.active, max_connections: x.maxc, users: x.users, stands: x.stands, started: x.started };
  } catch (e) { db = { ok: false, error: String(e.message).slice(0, 120) }; }
  const [cpu, svc, cert, kernel] = await Promise.all([cpuPct(), services(), certExpiry(), run('uname', ['-r'])]);
  const la = os.loadavg();
  const pm = process.memoryUsage();
  return {
    at: new Date().toISOString(),
    host: os.hostname(), os: (fs.existsSync('/etc/os-release') ? (fs.readFileSync('/etc/os-release', 'utf8').match(/PRETTY_NAME="?([^"\n]+)/) || [])[1] : os.type()) || os.type(), kernel,
    uptime_s: Math.floor(os.uptime()), cpu_count: os.cpus().length, cpu_pct: cpu, load: la.map((v) => Math.round(v * 100) / 100),
    mem: memInfo(), disk: disk('/'), disk_data: disk('/var/lib/postgresql') || null, net: netRates(),
    db, services: svc, cert, node: process.version, api: { rss: pm.rss, heap_used: pm.heapUsed, uptime_s: Math.floor(process.uptime()) },
  };
}

module.exports = { snapshot };
