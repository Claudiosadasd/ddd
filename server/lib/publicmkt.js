'use strict';
// Área pública de carros: listagem/ficha/contacto sem login (só campos seguros) + fotos dos anúncios (ficheiros no disco).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DIR = process.env.PHOTOS_DIR || '/var/lib/nexora/fotos';
const MAX_PHOTOS = 10, MAX_MAIN = 380 * 1024, MAX_THUMB = 70 * 1024, PAGE = 24;
const FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_t)?\.jpg$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const clean = (s, max) => String(s == null ? '' : s).normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const ipHash = (ip) => crypto.createHash('sha256').update('nx-pm|' + ip).digest('hex').slice(0, 32);
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 160;
const J = (status, body, cache) => ({ status, body, cache });

const photoUrl = (f) => '/functions/v1/public-photo/' + f;

async function limited(pool, ip, bucket, max, windowSec) {
  const k = 'pm-' + bucket + ':' + ipHash(ip).slice(0, 24);
  const c = await pool.query("select count(*)::int n from rate_limits where k = $1 and ts >= now() - ($2 || ' seconds')::interval", [k, String(windowSec)]);
  if (c.rows[0].n >= max) return true;
  await pool.query('insert into rate_limits(k) values ($1)', [k]);
  return false;
}

const SORTS = { recent: 'l.public_at desc nulls last', asc: 'l.price_cents asc', desc: 'l.price_cents desc', km: 'l.km asc nulls last', year: 'l.year desc nulls last' };

async function list(pool, q) {
  const w = ['l.is_public'], a = [];
  const add = (sql, v) => { a.push(v); w.push(sql.replace('?', '$' + a.length)); };
  const s = (k, m) => clean(q.get(k), m);
  if (s('brand', 40)) add('lower(l.brand) = lower(?)', s('brand', 40));
  if (s('model', 60)) add('lower(l.model) = lower(?)', s('model', 60));
  if (s('fuel', 30)) add('lower(l.fuel) = lower(?)', s('fuel', 30));
  if (s('city', 60)) add('lower(st.city) = lower(?)', s('city', 60));
  if (s('stand', 36) && UUID_RE.test(s('stand', 36))) add('l.stand_id = ?::uuid', s('stand', 36));
  const n = (k) => { const v = parseInt(q.get(k), 10); return Number.isFinite(v) && v >= 0 && v < 1e9 ? v : null; };
  if (n('min') != null) add('l.price_cents >= ?', n('min') * 100);
  if (n('max') != null) add('l.price_cents <= ?', n('max') * 100);
  if (n('ymin') != null) add('l.year >= ?', n('ymin'));
  if (n('ymax') != null) add('l.year <= ?', n('ymax'));
  if (n('kmax') != null) add('l.km <= ?', n('kmax'));
  const text = s('q', 60);
  if (text) add("(l.brand || ' ' || l.model || ' ' || coalesce(l.version,'') || ' ' || st.name || ' ' || coalesce(st.city,'')) ilike ?", '%' + text.replace(/[%_\\]/g, ' ') + '%');
  const order = SORTS[q.get('sort')] || SORTS.recent;
  const page = Math.max(1, Math.min(200, parseInt(q.get('page'), 10) || 1));
  const from = 'from public.listings l join public.stands st on st.id = l.stand_id where ' + w.join(' and ');
  const base = 'public.listings l join public.stands st on st.id = l.stand_id';
  const tot = await pool.query('select count(*)::int n from ' + base + ' where ' + w.join(' and '), a);
  const rows = await pool.query(
    `select l.id, l.brand, l.model, l.version, l.year, l.km, l.fuel, l.color, l.price_cents, l.public_at, st.id as stand_id, st.name as stand, st.city,
       (select p.file from public.listing_photos p where p.listing_id = l.id order by p.ord, p.created_at limit 1) as cover,
       (select count(*)::int from public.listing_photos p where p.listing_id = l.id) as photos
     from ${base} where ${w.join(' and ')} order by ${order}, l.id limit ${PAGE} offset ${(page - 1) * PAGE}`, a);
  const body = {
    total: tot.rows[0].n, page, pages: Math.max(1, Math.ceil(tot.rows[0].n / PAGE)),
    items: rows.rows.map((r) => ({ id: r.id, brand: r.brand, model: r.model, version: r.version || '', year: r.year, km: r.km, fuel: r.fuel || '', color: r.color || '', price: Math.round((r.price_cents || 0) / 100), stand: r.stand, standId: r.stand_id, city: r.city || '', photos: r.photos, cover: r.cover ? photoUrl(r.cover.replace(/\.jpg$/, '_t.jpg')) : null, at: r.public_at })),
  };
  if (page === 1 && q.get('facets') === '1') {
    const f = await pool.query(
      `select l.brand, l.fuel, st.city, l.price_cents, l.year from public.listings l join public.stands st on st.id = l.stand_id where l.is_public`);
    const cnt = (k) => { const m = {}; f.rows.forEach((r) => { const v = k(r); if (v) m[v] = (m[v] || 0) + 1; }); return Object.keys(m).sort((x, y) => m[y] - m[x] || x.localeCompare(y)).map((v) => ({ v, n: m[v] })); };
    body.facets = { brands: cnt((r) => r.brand), fuels: cnt((r) => r.fuel), cities: cnt((r) => r.city), total: f.rows.length };
  }
  return J(200, body, 20);
}

async function one(pool, id) {
  if (!UUID_RE.test(id)) return J(404, { error: 'Anúncio não encontrado.' });
  const r = await pool.query(
    `select l.id, l.brand, l.model, l.version, l.year, l.km, l.fuel, l.color, l.price_cents, l.notes, l.description, l.public_at, st.id as stand_id, st.name as stand, st.city, (st.phone is not null and st.phone <> '') as has_phone
     from public.listings l join public.stands st on st.id = l.stand_id where l.id = $1 and l.is_public`, [id]);
  const l = r.rows[0];
  if (!l) return J(404, { error: 'Este anúncio já não está disponível.' });
  const ph = await pool.query('select file from public.listing_photos where listing_id = $1 order by ord, created_at', [id]);
  const more = await pool.query('select count(*)::int n from public.listings where stand_id = $1 and is_public', [l.stand_id]);
  return J(200, {
    id: l.id, brand: l.brand, model: l.model, version: l.version || '', year: l.year, km: l.km, fuel: l.fuel || '', color: l.color || '', price: Math.round((l.price_cents || 0) / 100),
    description: l.description || l.notes || '', stand: { id: l.stand_id, name: l.stand, city: l.city || '', hasPhone: l.has_phone, ads: more.rows[0].n }, at: l.public_at,
    photos: ph.rows.map((p) => ({ full: photoUrl(p.file), thumb: photoUrl(p.file.replace(/\.jpg$/, '_t.jpg')) })),
  }, 20);
}

async function phone(pool, b, ip) {
  const id = String((b && b.id) || '');
  if (!UUID_RE.test(id)) return J(404, { error: 'Anúncio não encontrado.' });
  if (await limited(pool, ip, 'ph', 30, 3600)) return J(429, { error: 'Demasiados pedidos. Tente mais tarde.' });
  const r = await pool.query('select st.phone from public.listings l join public.stands st on st.id = l.stand_id where l.id = $1 and l.is_public', [id]);
  if (!r.rows[0]) return J(404, { error: 'Anúncio não encontrado.' });
  return J(200, { phone: r.rows[0].phone || null });
}

async function contact(pool, b, ip) {
  b = b || {};
  if (b.hp) return J(200, { ok: true });
  const id = String(b.id || '');
  if (!UUID_RE.test(id)) return J(404, { error: 'Anúncio não encontrado.' });
  const name = clean(b.name, 80), email = clean(b.email, 160).toLowerCase(), phoneN = clean(b.phone, 30).replace(/[^\d+ ()-]/g, ''), msg = clean(String(b.message || '').replace(/\r/g, ''), 800);
  if (name.length < 2) return J(400, { error: 'Indique o seu nome.' });
  if (!email && phoneN.replace(/\D/g, '').length < 6) return J(400, { error: 'Indique um email ou telefone para o stand lhe responder.' });
  if (email && !okEmail(email)) return J(400, { error: 'Email inválido.' });
  if (msg.length < 5) return J(400, { error: 'Escreva a sua mensagem.' });
  if (b.consent !== true) return J(400, { error: 'Tem de aceitar que o stand receba os seus dados para lhe responder.' });
  if (await limited(pool, ip, 'ct', 5, 3600)) return J(429, { error: 'Demasiados contactos. Tente mais tarde.' });
  const t = await pool.query("select count(*)::int n from public.public_contacts where created_at > now() - interval '1 hour'");
  if (t.rows[0].n >= 300) return J(429, { error: 'Serviço ocupado. Tente mais tarde.' });
  const r = await pool.query('select l.id, l.stand_id, l.brand, l.model, l.year from public.listings l where l.id = $1 and l.is_public', [id]);
  const l = r.rows[0];
  if (!l) return J(404, { error: 'Este anúncio já não está disponível.' });
  await pool.query('insert into public.public_contacts(listing_id, stand_id, vehicle, name, email, phone, message, ip_hash) values ($1,$2,$3,$4,$5,$6,$7,$8)',
    [l.id, l.stand_id, (l.brand + ' ' + l.model + ' ' + (l.year || '')).trim(), name, email || null, phoneN || null, msg, ipHash(ip)]);
  return J(200, { ok: true });
}

async function report(pool, b, ip) {
  b = b || {};
  const id = String(b.id || ''), reason = clean(b.reason, 300);
  if (!UUID_RE.test(id)) return J(404, { error: 'Anúncio não encontrado.' });
  if (reason.length < 3) return J(400, { error: 'Indique o motivo.' });
  if (await limited(pool, ip, 'rp', 5, 3600)) return J(429, { error: 'Demasiados pedidos. Tente mais tarde.' });
  await pool.query('insert into public.public_reports(listing_id, reason, ip_hash) values ($1,$2,$3)', [id, reason, ipHash(ip)]);
  return J(200, { ok: true });
}

// ---- fotos (autenticado; só o stand dono do anúncio)
const isJpeg = (buf) => buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
const b64 = (s) => (typeof s === 'string' && /^[A-Za-z0-9+/=]+$/.test(s) ? Buffer.from(s, 'base64') : null);

async function myStand(pool, claims) {
  const r = await pool.query('select stand_id from public.profiles where id = $1', [claims && claims.sub]);
  return r.rows[0] && r.rows[0].stand_id;
}

async function photoAdd(pool, claims, b) {
  const sid = await myStand(pool, claims);
  if (!sid) return J(403, { error: 'Conta sem stand.' });
  const lid = String((b && b.listing_id) || '');
  if (!UUID_RE.test(lid)) return J(400, { error: 'Anúncio inválido.' });
  const l = (await pool.query('select id from public.listings where id = $1 and stand_id = $2', [lid, sid])).rows[0];
  if (!l) return J(403, { error: 'Só o stand que publicou pode adicionar fotos.' });
  const n = (await pool.query('select count(*)::int n from public.listing_photos where listing_id = $1', [lid])).rows[0].n;
  if (n >= MAX_PHOTOS) return J(400, { error: 'Máximo de ' + MAX_PHOTOS + ' fotos por anúncio.' });
  const main = b64(b.main), thumb = b64(b.thumb);
  if (!main || !thumb || !isJpeg(main) || !isJpeg(thumb)) return J(400, { error: 'Imagem inválida (só JPEG).' });
  if (main.length > MAX_MAIN || thumb.length > MAX_THUMB) return J(413, { error: 'Imagem demasiado grande.' });
  const tot = (await pool.query('select count(*)::int n from public.listing_photos where stand_id = $1', [sid])).rows[0].n;
  if (tot >= 400) return J(400, { error: 'Limite de fotos do stand atingido.' });
  const id = crypto.randomUUID(), file = id + '.jpg';
  fs.mkdirSync(DIR, { recursive: true, mode: 0o750 });
  fs.writeFileSync(path.join(DIR, file), main, { mode: 0o640 });
  fs.writeFileSync(path.join(DIR, id + '_t.jpg'), thumb, { mode: 0o640 });
  const ord = Math.max(0, Math.min(99, parseInt(b.ord, 10) || n));
  await pool.query('insert into public.listing_photos(id, listing_id, stand_id, file, ord) values ($1,$2,$3,$4,$5)', [id, lid, sid, file, ord]);
  return J(200, { ok: true, id, full: photoUrl(file), thumb: photoUrl(id + '_t.jpg') });
}

function rmFiles(file) {
  [file, file.replace(/\.jpg$/, '_t.jpg')].forEach((f) => { if (FILE_RE.test(f)) fs.unlink(path.join(DIR, f), () => {}); });
}

async function photoDel(pool, claims, b) {
  const sid = await myStand(pool, claims);
  if (!sid) return J(403, { error: 'Conta sem stand.' });
  const id = String((b && b.id) || '');
  if (!UUID_RE.test(id)) return J(400, { error: 'Foto inválida.' });
  const r = await pool.query('delete from public.listing_photos where id = $1 and stand_id = $2 returning file', [id, sid]);
  if (r.rows[0]) rmFiles(r.rows[0].file);
  return J(200, { ok: true });
}

// apaga ficheiros sem registo (anúncio apagado, stand apagado)
async function sweep(pool) {
  try {
    const have = new Set((await pool.query('select file from public.listing_photos')).rows.map((r) => r.file));
    const now = Date.now();
    for (const f of fs.readdirSync(DIR)) {
      if (!FILE_RE.test(f)) continue;
      const base = f.replace(/_t\.jpg$/, '.jpg');
      if (have.has(base)) continue;
      const st = fs.statSync(path.join(DIR, f));
      if (now - st.mtimeMs > 3600 * 1000) fs.unlinkSync(path.join(DIR, f));
    }
  } catch (e) { if (e.code !== 'ENOENT') console.error('sweep fotos', e.message); }
}

function servePhoto(res, name, send) {
  if (!FILE_RE.test(name)) return send(res, 404, { error: 'Não encontrado.' });
  fs.readFile(path.join(DIR, name), (err, buf) => {
    if (err) return send(res, 404, { error: 'Não encontrado.' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    res.end(buf);
  });
}

module.exports = { list, one, phone, contact, report, photoAdd, photoDel, sweep, servePhoto, FILE_RE };
