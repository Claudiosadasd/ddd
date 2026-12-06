#!/usr/bin/env node
'use strict';
// Escreve /var/lib/nexora-backup/status.json: as últimas 5 cópias diárias (verificadas de novo agora) + a cópia de 5 em 5 min.
const fs = require('fs'), cp = require('child_process'), path = require('path');
const D = process.env.NX_D || '/var/backups/nexora', L = process.env.NX_L || '/var/backups/nexora-ultimo', S = process.env.NX_S || '/var/lib/nexora-backup';
const st = (f) => { try { return fs.statSync(f); } catch (e) { return null; } };
const rd = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { return null; } };
const gz = (f) => { const s = st(f); return !!(s && s.size > 0 && cp.spawnSync('gzip', ['-t', f]).status === 0); };
const names = fs.existsSync(D) ? fs.readdirSync(D) : [];
const daily = names.filter((n) => /^diario-\d{4}-\d{2}-\d{2}\.sql\.gz$/.test(n)).sort().reverse().slice(0, 5).map((n) => {
  const day = n.slice(7, 17), fn = `diario-${day}-ficheiros.tar.gz`;
  const a = st(path.join(D, n)), b = st(path.join(D, fn));
  return { day, created: a ? a.mtime.toISOString() : null, db_bytes: a ? a.size : 0, files_bytes: b ? b.size : 0,
    ok: !!(a && b && gz(path.join(D, n)) && gz(path.join(D, fn))) };
});
const lf = ['base-de-dados.sql.gz', 'ficheiros.tar.gz'].map((n) => ({ name: n, bytes: (st(path.join(L, n)) || { size: 0 }).size }));
const ld = st(path.join(L, 'base-de-dados.sql.gz'));
const latest = { created: ld ? ld.mtime.toISOString() : null, files: lf, ok: lf.every((x) => x.bytes > 0) };
let disk = null;
try { const s = fs.statfsSync('/'); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch (e) { /* sem disco */ }
const out = { updated: new Date().toISOString(), daily, latest, disk, error_daily: rd(path.join(S, 'erro-diario.txt')), error_5min: rd(path.join(S, 'erro-5min.txt')) };
fs.mkdirSync(S, { recursive: true, mode: 0o755 });
const tmp = path.join(S, '.status.tmp');
fs.writeFileSync(tmp, JSON.stringify(out)); fs.chmodSync(tmp, 0o644); fs.renameSync(tmp, path.join(S, 'status.json'));
