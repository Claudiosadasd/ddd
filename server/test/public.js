'use strict';
// Testes da área pública de carros (contra servidor a correr + BD).
const { Pool } = require('pg'); const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:3100';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) pass++; else { fail++; console.log('  FALHOU:', m, x !== undefined ? JSON.stringify(x).slice(0, 300) : ''); } };
async function call(method, path, { token, body, prefer } = {}) {
  const h = { apikey: 'sb_publishable_x', 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || 'sb_publishable_x') }; if (prefer) h.Prefer = prefer;
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { j = t; }
  return { s: r.status, j, h: r.headers, raw: t };
}
const main = fs.readFileSync('/tmp/t_main.jpg').toString('base64'), th = fs.readFileSync('/tmp/t_th.jpg').toString('base64');
(async () => {
  await pool.query("delete from public.public_contacts; delete from public.public_reports; delete from public.rate_limits where k like 'pm-%'");
  const reg = async (e, n) => { await call('POST', '/functions/v1/nexora-register', { body: { action: 'register', email: e, password: 'Segredo123', full_name: n, stand_name: 'Stand ' + n } }); const r = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: e, password: 'Segredo123' } }); return r.j.access_token; };
  const tA = await reg('pa@teste.pt', 'PA'), tB = await reg('pb@teste.pt', 'PB');
  const sA = (await call('GET', '/rest/v1/profiles?select=stand_id', { token: tA })).j[0].stand_id;
  await call('PATCH', '/rest/v1/stands?id=eq.' + sA, { token: tA, body: { city: 'Porto', phone: '912345678' } });
  let r = await call('POST', '/rest/v1/listings?select=*', { token: tA, prefer: 'return=representation', body: { stand_id: sA, brand: 'BMW', model: '320d', version: 'M Sport', plate: 'AA-11-BB', year: 2019, km: 90000, fuel: 'Diesel', color: 'Preto', price_cents: 2250000, notes: 'Único dono', vehicle_ref: 'v1' } });
  ok(r.s === 201 || r.s === 200, 'criar anúncio', r); const L = (Array.isArray(r.j) ? r.j[0] : r.j);
  r = await call('GET', '/functions/v1/public-cars');
  ok(r.s === 200 && r.j.total === 0, 'não público por defeito', r.j);
  r = await call('PATCH', '/rest/v1/listings?id=eq.' + L.id, { token: tA, body: { is_public: true } });
  r = await call('GET', '/functions/v1/public-cars?facets=1');
  ok(r.j.total === 1 && r.j.items[0].brand === 'BMW' && r.j.facets.brands[0].v === 'BMW', 'listagem pública', r.j);
  ok(!r.raw.includes('AA-11-BB') && !r.raw.includes('912345678'), 'matrícula e telefone não vazam na lista');
  ok(r.j.items[0].city === 'Porto' && r.j.items[0].price === 22500, 'campos da lista', r.j.items[0]);
  r = await call('GET', '/functions/v1/public-cars?brand=audi'); ok(r.j.total === 0, 'filtro marca');
  r = await call('GET', '/functions/v1/public-cars?max=20000'); ok(r.j.total === 0, 'filtro preço max');
  r = await call('GET', '/functions/v1/public-cars?q=m%20sport&fuel=diesel&min=20000&ymin=2018&kmax=100000&sort=asc'); ok(r.j.total === 1, 'filtros combinados', r.j);
  r = await call('GET', "/functions/v1/public-cars?q=%27%3B%20drop%20table%20x%3B--"); ok(r.s === 200 && r.j.total === 0, 'injeção SQL inofensiva', r);
  r = await call('GET', '/functions/v1/public-car?id=' + L.id);
  ok(r.s === 200 && r.j.stand.hasPhone === true && !r.raw.includes('AA-11-BB') && !r.raw.includes('912345678') && r.j.description === 'Único dono', 'ficha sem dados sensíveis', r.j);
  r = await call('GET', '/functions/v1/public-car?id=nope'); ok(r.s === 404, 'id inválido 404');
  // fotos
  r = await call('POST', '/functions/v1/public-photo-add', { token: tB, body: { listing_id: L.id, main, thumb: th } }); ok(r.s === 403, 'B não carrega fotos em anúncio de A', r);
  r = await call('POST', '/functions/v1/public-photo-add', { body: { listing_id: L.id, main, thumb: th } }); ok(r.s === 401, 'anon não carrega fotos', r);
  r = await call('POST', '/functions/v1/public-photo-add', { token: tA, body: { listing_id: L.id, main: Buffer.from('<?php evil ?>').toString('base64'), thumb: th } }); ok(r.s === 400, 'não-JPEG recusado', r);
  r = await call('POST', '/functions/v1/public-photo-add', { token: tA, body: { listing_id: L.id, main, thumb: th } }); ok(r.s === 200 && r.j.full, 'A carrega foto', r);
  const ph = r.j;
  const f = await fetch(BASE + ph.full); ok(f.status === 200 && f.headers.get('content-type') === 'image/jpeg' && f.headers.get('x-content-type-options') === 'nosniff', 'serve foto', f.status);
  ok((await fetch(BASE + '/functions/v1/public-photo/..%2F..%2Fetc%2Fpasswd')).status === 404, 'path traversal bloqueado');
  ok((await fetch(BASE + '/functions/v1/public-photo/x.jpg')).status === 404, 'nome inválido 404');
  r = await call('GET', '/functions/v1/public-cars'); ok(r.j.items[0].cover && r.j.items[0].photos === 1, 'capa na lista', r.j.items[0]);
  r = await call('GET', '/functions/v1/public-car?id=' + L.id); ok(r.j.photos.length === 1, 'fotos na ficha');
  // telefone
  r = await call('POST', '/functions/v1/public-phone', { body: { id: L.id } }); ok(r.s === 200 && r.j.phone === '912345678', 'revelar telefone', r);
  // contacto
  r = await call('POST', '/functions/v1/public-contact', { body: { id: L.id, name: 'João', email: 'joao@x.pt', message: 'Ainda disponível?' } }); ok(r.s === 400, 'sem consentimento recusado', r);
  r = await call('POST', '/functions/v1/public-contact', { body: { id: L.id, name: 'João', email: 'mau', message: 'Ainda disponível?', consent: true } }); ok(r.s === 400, 'email inválido', r);
  r = await call('POST', '/functions/v1/public-contact', { body: { id: L.id, name: 'João', message: 'Ainda disponível?', consent: true } }); ok(r.s === 400, 'sem contacto recusado', r);
  r = await call('POST', '/functions/v1/public-contact', { body: { id: L.id, name: 'Bot', email: 'b@b.pt', message: 'spam spam', consent: true, hp: 'x' } }); ok(r.s === 200, 'honeypot finge ok');
  r = await call('POST', '/functions/v1/public-contact', { body: { id: L.id, name: 'João', email: 'joao@x.pt', phone: '+351 912 000 000', message: 'Ainda disponível?', consent: true } }); ok(r.s === 200, 'contacto ok', r);
  let c = await call('GET', '/rest/v1/public_contacts?select=*', { token: tA }); ok(c.j.length === 1 && c.j[0].name === 'João' && c.j[0].vehicle.startsWith('BMW'), 'A recebe o pedido', c.j);
  c = await call('GET', '/rest/v1/public_contacts?select=*', { token: tB }); ok(c.j.length === 0, 'B não vê pedidos de A', c.j);
  c = await call('GET', '/rest/v1/public_contacts?select=*'); ok(c.s === 401 || c.s === 403, 'anon não lê pedidos', c.s);
  for (let i = 0; i < 6; i++) r = await call('POST', '/functions/v1/public-contact', { body: { id: L.id, name: 'João', email: 'joao@x.pt', message: 'Olá de novo ' + i, consent: true } });
  ok(r.s === 429, 'limite de contactos por IP', r.s);
  r = await call('POST', '/functions/v1/public-report', { body: { id: L.id, reason: 'Preço falso' } }); ok(r.s === 200, 'denúncia');
  // apagar foto: B não, A sim
  r = await call('POST', '/functions/v1/public-photo-del', { token: tB, body: { id: ph.id } }); r = await call('GET', '/functions/v1/public-car?id=' + L.id); ok(r.j.photos.length === 1, 'B não apaga foto de A');
  r = await call('POST', '/functions/v1/public-photo-del', { token: tA, body: { id: ph.id } }); r = await call('GET', '/functions/v1/public-car?id=' + L.id); ok(r.j.photos.length === 0, 'A apaga foto');
  ok((await fetch(BASE + ph.full)).status === 404, 'ficheiro removido do disco');
  // retirar do público
  await call('PATCH', '/rest/v1/listings?id=eq.' + L.id, { token: tA, body: { is_public: false } });
  r = await call('GET', '/functions/v1/public-car?id=' + L.id); ok(r.s === 404, 'retirado => 404');
  r = await call('POST', '/functions/v1/public-phone', { body: { id: L.id } }); ok(r.s === 404, 'telefone de anúncio privado 404');
  // limite de fotos
  await call('PATCH', '/rest/v1/listings?id=eq.' + L.id, { token: tA, body: { is_public: true } });
  let last; for (let i = 0; i < 11; i++) last = await call('POST', '/functions/v1/public-photo-add', { token: tA, body: { listing_id: L.id, main, thumb: th } });
  ok(last.s === 400, 'máx 10 fotos', last);
  await call('DELETE', '/rest/v1/listings?id=eq.' + L.id, { token: tA });
  const left = await pool.query('select count(*)::int n from public.listing_photos'); ok(left.rows[0].n === 0, 'fotos em cascata ao apagar anúncio', left.rows);
  console.log(`\n${pass} ok, ${fail} falhas`); await pool.end(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
