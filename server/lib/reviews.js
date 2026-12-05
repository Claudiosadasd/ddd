'use strict';
// Opiniões dos clientes: leitura pública das aprovadas, envio (fica pendente) e moderação pelo admin da plataforma.
const crypto = require('crypto');

const clean = (s, max) => String(s == null ? '' : s).normalize('NFC').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const ipHash = (ip) => crypto.createHash('sha256').update('nx-rv|' + ip).digest('hex').slice(0, 32);

async function list(pool) {
  const r = await pool.query("select id, name, stand, stars, body, created_at from public.site_reviews where status = 'approved' order by created_at desc limit 30");
  const s = await pool.query("select count(*)::int n, coalesce(round(avg(stars)::numeric, 1), 0)::float avg from public.site_reviews where status = 'approved'");
  return { status: 200, body: { count: s.rows[0].n, avg: s.rows[0].avg, items: r.rows.map((x) => ({ name: x.name, stand: x.stand, stars: x.stars, text: x.body, at: x.created_at })) } };
}

async function submit(pool, b, ip) {
  b = b || {};
  if (b.hp) return { status: 200, body: { ok: true } };            // isco anti-robô: finge sucesso
  const name = clean(b.name, 60), stand = clean(b.stand, 60), body = clean(b.text, 600), stars = parseInt(b.stars, 10);
  if (name.length < 2) return { status: 400, body: { error: 'Indique o seu nome.' } };
  if (body.length < 5) return { status: 400, body: { error: 'Escreva a sua opinião (mínimo 5 caracteres).' } };
  if (!(stars >= 1 && stars <= 5)) return { status: 400, body: { error: 'Escolha de 1 a 5 estrelas.' } };
  const h = ipHash(ip);
  const c = await pool.query("select count(*)::int n from public.site_reviews where ip_hash = $1 and created_at > now() - interval '1 hour'", [h]);
  if (c.rows[0].n >= 3) return { status: 429, body: { error: 'Demasiados envios. Tente mais tarde.' } };
  const t = await pool.query("select count(*)::int n from public.site_reviews where created_at > now() - interval '1 hour'");
  if (t.rows[0].n >= 60) return { status: 429, body: { error: 'Serviço ocupado. Tente mais tarde.' } };
  await pool.query('insert into public.site_reviews(name, stand, stars, body, ip_hash) values ($1,$2,$3,$4,$5)', [name, stand || null, stars, body, h]);
  return { status: 200, body: { ok: true, message: 'Obrigado! A sua opinião aparece no site depois de validada pela nossa equipa.' } };
}

async function adminList(pool) {
  const r = await pool.query("select id, name, stand, stars, body, status, created_at from public.site_reviews order by (status = 'pending') desc, created_at desc limit 200");
  return { status: 200, body: { items: r.rows } };
}

async function adminAct(pool, b) {
  const id = parseInt(b && b.id, 10), act = String((b && b.action) || '');
  if (!(id > 0)) return { status: 400, body: { error: 'id inválido' } };
  if (act === 'delete') { await pool.query('delete from public.site_reviews where id = $1', [id]); return { status: 200, body: { ok: true } }; }
  const st = { approve: 'approved', reject: 'rejected', pending: 'pending' }[act];
  if (!st) return { status: 400, body: { error: 'ação inválida' } };
  await pool.query('update public.site_reviews set status = $2 where id = $1', [id, st]);
  return { status: 200, body: { ok: true } };
}

module.exports = { list, submit, adminList, adminAct, clean };
