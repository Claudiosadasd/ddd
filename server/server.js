'use strict';
// Nexora Auto Pro - servidor da VPS: /rest/v1 (API), /auth/v1 (autenticação), /functions/v1 (registo, assistente admin).
const http = require('http');
const { Pool, Client } = require('pg');
const jwt = require('./lib/jwt');
const rest = require('./lib/rest');
const authLib = require('./lib/auth');
const register = require('./lib/register');
const stripe = require('./lib/stripe');
const reviews = require('./lib/reviews');
const pubmkt = require('./lib/publicmkt');
const sysinfo = require('./lib/sysinfo');
const backups = require('./lib/backups');
const monitor = require('./lib/monitor');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '127.0.0.1';
const DATABASE_URL = process.env.DATABASE_URL || 'postgres:///nexora';
const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 32) { console.error('JWT_SECRET em falta ou demasiado curto (mín. 32 caracteres).'); process.exit(1); }

const pool = new Pool({ connectionString: DATABASE_URL, max: 10 });
pool.on('error', (e) => console.error('pool', e.message));
let catalog = null;

// CORS: só o próprio site pode chamar a API a partir de um navegador (antes era '*').
const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS || 'https://nexora-auto.com,https://www.nexora-auto.com').split(',').map((x) => x.trim()).filter(Boolean));
const CORS = {
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, prefer, x-client-info, accept, accept-profile, content-profile, range',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS, HEAD',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'content-range',
};

function send(res, status, body, extra) {
  const h = Object.assign({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Vary': 'Origin' }, CORS, extra || {});
  if (res.nxOrigin) h['Access-Control-Allow-Origin'] = res.nxOrigin;
  if (body === null || body === undefined || status === 204) { res.writeHead(status, h); return res.end(); }
  h['Content-Type'] = 'application/json; charset=utf-8';
  res.writeHead(status, h); res.end(JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new rest.HttpErr(413, 'PGRST000', 'Pedido demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new rest.HttpErr(413, 'PGRST000', 'Pedido demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Identifica quem pede: JWT válido => authenticated; qualquer outra coisa (chave pública) => anon.
function identify(req) {
  const h = String(req.headers.authorization || '');
  const t = h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
  if (t) {
    const v = jwt.verify(t, JWT_SECRET);
    if (v.ok) {
      const role = v.claims.role === 'authenticated' ? 'authenticated' : 'anon';
      return { role, claims: role === 'authenticated' ? v.claims : { role: 'anon' } };
    }
    if (v.reason === 'expired') return { expired: true };
    if (v.reason === 'sig' && t.split('.').length === 3) return { invalid: true };
  }
  return { role: 'anon', claims: { role: 'anon' } };
}

const clientIp = (req) => {
  const xr = String(req.headers['x-real-ip'] || '').trim();
  if (xr) return xr;
  const xf = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return xf[xf.length - 1] || req.socket.remoteAddress || 'unknown';
};

async function requireAdmin(req) {
  const a = identify(req);
  if (a.expired || a.invalid || a.role !== 'authenticated') return false;
  const chk = await rest.handleRpc(pool, catalog, { name: 'is_platform_admin', body: {}, auth: a, method: 'POST', params: new URLSearchParams() }).catch(() => null);
  return !!(chk && chk.json === true);
}

async function adminAi(req, body) {
  if (!(await requireAdmin(req))) return { status: 403, body: { message: 'forbidden' } };
  let key = process.env.OPENAI_API_KEY || '';
  if (!key) { const r = await pool.query("select v from app_secrets where k = 'OPENAI_API_KEY'"); key = (r.rows[0] && r.rows[0].v) || ''; }
  if (!key) return { status: 503, body: { message: 'OPENAI_API_KEY não configurada' } };
  const q = String((body && body.question) || '').slice(0, 1500);
  if (!q) return { status: 400, body: { message: 'pergunta vazia' } };
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini', max_tokens: 600, messages: [
      { role: 'system', content: 'És o assistente de gestão da NEXORA AUTO PRO (software para stands automóveis em Portugal). Responde em português de Portugal, de forma curta e prática, usando apenas os números fornecidos. Se faltar informação, diz que não sabes.' },
      { role: 'user', content: 'Números atuais: ' + JSON.stringify((body && body.context) || {}) + '\n\nPergunta: ' + q }] }),
  });
  if (!r.ok) return { status: 502, body: { message: 'Erro da OpenAI (' + r.status + ')' } };
  const j = await r.json();
  return { status: 200, body: { answer: (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '' } };
}

async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const org = String(req.headers.origin || '');
  if (org && ALLOWED_ORIGINS.has(org)) res.nxOrigin = org;
  if (req.method === 'OPTIONS') return send(res, 204, null);
  if (p === '/health') { await pool.query('select 1'); return send(res, 200, { ok: true }); }

  if (p.startsWith('/auth/v1/')) {
    const sub = p.slice(9);
    if (sub === 'token' && req.method === 'POST') {
      const raw = await readBody(req, 8000); let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) { return send(res, 400, { msg: 'Pedido inválido' }); }
      const out = await authLib.token(pool, JWT_SECRET, url.searchParams.get('grant_type'), b, clientIp(req));
      return send(res, out.status, out.body);
    }
    if (sub === 'logout' && req.method === 'POST') {
      const a = identify(req); const out = await authLib.logout(pool, a.claims); return send(res, out.status, out.body);
    }
    if (sub === 'user' && req.method === 'GET') {
      const a = identify(req); if (a.expired || a.invalid || a.role !== 'authenticated') return send(res, 401, { msg: 'invalid JWT' });
      const out = await authLib.getUser(pool, a.claims); return send(res, out.status, out.body);
    }
    return send(res, 404, { msg: 'Não encontrado' });
  }

  if (p === '/functions/v1/nexora-register') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    let b; try { const raw = await readBody(req, 4000); b = JSON.parse(raw); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
    const out = await register.handle(pool, b, clientIp(req), fetch, JWT_SECRET);
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/stripe-webhook') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    const raw = await readRaw(req, 1024 * 1024);
    const out = await stripe.webhook(pool, raw, req.headers['stripe-signature']);
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/stripe-checkout' || p === '/functions/v1/stripe-portal') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    const a = identify(req);
    if (a.expired || a.invalid || a.role !== 'authenticated') return send(res, 401, { error: 'Sessão inválida. Entra novamente.' });
    let b = {}; try { b = JSON.parse((await readBody(req, 4000)) || '{}'); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
    const out = p.endsWith('checkout') ? await stripe.checkout(pool, a.claims, b) : await stripe.portal(pool, a.claims);
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/public-cars' && req.method === 'GET') { const out = await pubmkt.list(pool, url.searchParams); return send(res, out.status, out.body, { 'Cache-Control': 'public, max-age=' + (out.cache || 0) }); }
  if (p === '/functions/v1/public-car' && req.method === 'GET') { const out = await pubmkt.one(pool, String(url.searchParams.get('id') || '')); return send(res, out.status, out.body, { 'Cache-Control': 'public, max-age=' + (out.cache || 0) }); }
  if (p.startsWith('/functions/v1/public-photo/') && req.method === 'GET') return pubmkt.servePhoto(res, p.slice(27), send);
  if (p === '/functions/v1/public-phone' || p === '/functions/v1/public-contact' || p === '/functions/v1/public-report') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    let b; try { b = JSON.parse((await readBody(req, 4000)) || '{}'); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
    const fn = p.endsWith('phone') ? pubmkt.phone : p.endsWith('contact') ? pubmkt.contact : pubmkt.report;
    const out = await fn(pool, b, clientIp(req));
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/public-photo-add' || p === '/functions/v1/public-photo-del') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    const a = identify(req);
    if (a.expired || a.invalid || a.role !== 'authenticated') return send(res, 401, { error: 'Sessão inválida.' });
    let b; try { b = JSON.parse((await readBody(req, 900 * 1024)) || '{}'); } catch (e) { return send(res, e.status === 413 ? 413 : 400, { error: e.status === 413 ? 'Imagem demasiado grande.' : 'Pedido inválido.' }); }
    const out = p.endsWith('add') ? await pubmkt.photoAdd(pool, a.claims, b) : await pubmkt.photoDel(pool, a.claims, b);
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/reviews') {
    if (req.method === 'GET') { const out = await reviews.list(pool); return send(res, out.status, out.body, { 'Cache-Control': 'public, max-age=30' }); }
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    let b; try { b = JSON.parse((await readBody(req, 3000)) || '{}'); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
    const out = await reviews.submit(pool, b, clientIp(req));
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/reviews-admin') {
    if (!(await requireAdmin(req))) return send(res, 403, { error: 'forbidden' });
    if (req.method === 'GET') { const out = await reviews.adminList(pool); return send(res, out.status, out.body); }
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    let b; try { b = JSON.parse((await readBody(req, 2000)) || '{}'); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
    const out = await reviews.adminAct(pool, b);
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/backups') {
    if (!(await requireAdmin(req))) return send(res, 403, { error: 'forbidden' });
    return send(res, 200, backups.snapshot());
  }
  if (p === '/functions/v1/vps-status') {
    if (!(await requireAdmin(req))) return send(res, 403, { error: 'forbidden' });
    const [snap, inet] = await Promise.all([sysinfo.snapshot(pool), monitor.internetMs()]);
    const bk = backups.snapshot();
    snap.internet_ms = inet;
    snap.backup = { ok: bk.ok, latest: bk.latest && bk.latest.created || null, daily: bk.daily && bk.daily[0] && bk.daily[0].created || null, problems: bk.problems || [] };
    return send(res, 200, snap);
  }
  if (p === '/functions/v1/vps-history' && req.method === 'GET') {
    if (!(await requireAdmin(req))) return send(res, 403, { error: 'forbidden' });
    return send(res, 200, await monitor.history(pool, url.searchParams.get('hours')));
  }
  if (p === '/functions/v1/vps-action') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Método inválido.' });
    if (!(await requireAdmin(req))) return send(res, 403, { error: 'forbidden' });
    let b = {}; try { b = JSON.parse((await readBody(req, 1000)) || '{}'); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
    if (b.action !== 'restart') return send(res, 400, { error: 'Ação inválida.' });
    const out = await monitor.restartService(pool, identify(req).claims.email, String(b.service || ''));
    return send(res, out.status, out.body);
  }
  if (p === '/functions/v1/admin-audit') {
    if (!(await requireAdmin(req))) return send(res, 403, { error: 'forbidden' });
    if (req.method === 'POST') {
      let b = {}; try { b = JSON.parse((await readBody(req, 1000)) || '{}'); } catch (e) { return send(res, 400, { error: 'Pedido inválido.' }); }
      const act = String(b.action || '').replace(/[^a-z0-9-]/g, '').slice(0, 40);
      if (!act) return send(res, 400, { error: 'Ação inválida.' });
      await monitor.audit(pool, identify(req).claims.email, act, b.detail);
      return send(res, 200, { ok: true });
    }
    return send(res, 200, { items: await monitor.auditList(pool) });
  }
  if (p === '/functions/v1/admin-ai') {
    if (req.method !== 'POST') return send(res, 405, { message: 'Método inválido' });
    let b = {}; try { b = JSON.parse((await readBody(req, 20000)) || '{}'); } catch (e) {}
    const out = await adminAi(req, b);
    return send(res, out.status, out.body);
  }

  if (p.startsWith('/rest/v1/')) {
    const a = identify(req);
    if (a.expired) return send(res, 401, { code: 'PGRST301', message: 'JWT expired', details: null, hint: null });
    if (a.invalid) return send(res, 401, { code: 'PGRST301', message: 'JWT inválido', details: null, hint: null });
    const rel = p.slice(9);
    const prefer = rest.parsePrefer(req.headers.prefer);
    let body = null;
    if (req.method === 'POST' || req.method === 'PATCH') {
      const raw = await readBody(req, 2 * 1024 * 1024);
      if (raw) { try { body = JSON.parse(raw); } catch (e) { return send(res, 400, { code: 'PGRST102', message: 'JSON inválido' }); } }
    }
    let out;
    try {
      if (rel.startsWith('rpc/')) out = await rest.handleRpc(pool, catalog, { name: decodeURIComponent(rel.slice(4)), body, auth: a, method: req.method, params: url.searchParams });
      else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(rel)) out = await rest.handleTable(pool, catalog, { method: req.method, table: rel, params: url.searchParams, body, prefer, auth: a });
      else return send(res, 404, { code: 'PGRST125', message: 'Caminho inválido' });
    } catch (e) {
      const m = rest.mapPgError(e, a.role);
      if (m.status >= 500 || !(e instanceof rest.HttpErr) && !e.code) console.error('rest', e.message);
      return send(res, m.status, m.body);
    }
    if (out.json === null) return send(res, out.status, null);
    return send(res, out.status, out.json);
  }
  return send(res, 404, { message: 'Não encontrado' });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    if (e instanceof rest.HttpErr) return send(res, e.status, { code: e.code, message: e.message });
    console.error('erro', req.method, req.url.split('?')[0], e.message);
    if (!res.headersSent) send(res, 500, { message: 'Erro interno.' }); else res.end();
  });
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;

// Aviso por WhatsApp (CallMeBot) quando um cliente escreve no chat de suporte.
async function startListener() {
  const c = new Client({ connectionString: DATABASE_URL });
  c.on('error', (e) => { console.error('listener', e.message); setTimeout(startListener, 5000); });
  await c.connect();
  await c.query('listen nexora_chat');
  c.on('notification', async (n) => {
    try {
      const m = JSON.parse(n.payload);
      const r = await pool.query("select k, v from app_secrets where k in ('callmebot_key','callmebot_phone')");
      const cfg = {}; r.rows.forEach((x) => { cfg[x.k] = x.v; });
      if (!cfg.callmebot_key || !cfg.callmebot_phone) return;
      const txt = 'NEXORA chat - ' + (m.name || 'cliente') + ': ' + String(m.body || '').replace(/\s+/g, ' ');
      await fetch('https://api.callmebot.com/whatsapp.php?phone=' + encodeURIComponent(cfg.callmebot_phone) + '&text=' + encodeURIComponent(txt) + '&apikey=' + encodeURIComponent(cfg.callmebot_key));
    } catch (e) { console.error('whatsapp', e.message); }
  });
}

(async () => {
  catalog = await rest.loadCatalog(pool);
  server.listen(PORT, HOST, () => console.log(`Nexora server em ${HOST}:${PORT} (${Object.keys(catalog.tables).length} tabelas, ${Object.keys(catalog.functions).length} funções)`));
  monitor.start(pool).catch((e) => console.error('monitor', e.message));
  startListener().catch((e) => console.error('listener', e.message));
  const sweepStripe = () => stripe.sweep(pool).then((n) => { if (n) console.log('planos MB WAY expirados:', n); }).catch((e) => console.error('sweep', e.message));
  sweepStripe(); setInterval(sweepStripe, 3600 * 1000).unref();
  pubmkt.sweep(pool); setInterval(() => pubmkt.sweep(pool), 3600 * 1000).unref();
  setInterval(() => pool.query("delete from auth.refresh_tokens where created_at < now() - interval '90 days'").catch(() => {}), 6 * 3600 * 1000).unref();
})().catch((e) => { console.error('arranque falhou:', e.message); process.exit(1); });
