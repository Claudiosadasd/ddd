'use strict';
const crypto = require('crypto');
const b64u = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const unb64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function sign(payload, secret, ttlSec) {
  const now = Math.floor(Date.now() / 1000);
  const body = Object.assign({ iat: now, exp: now + ttlSec }, payload);
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64u(JSON.stringify(body));
  const s = b64u(crypto.createHmac('sha256', secret).update(h + '.' + p).digest());
  return h + '.' + p + '.' + s;
}

// devolve {ok:true, claims} | {ok:false, reason:'format'|'sig'|'expired'}
function verify(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return { ok: false, reason: 'format' };
  let head;
  try { head = JSON.parse(unb64u(parts[0]).toString()); } catch (e) { return { ok: false, reason: 'format' }; }
  if (!head || head.alg !== 'HS256') return { ok: false, reason: 'format' };
  const want = crypto.createHmac('sha256', secret).update(parts[0] + '.' + parts[1]).digest();
  const got = unb64u(parts[2]);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return { ok: false, reason: 'sig' };
  let claims;
  try { claims = JSON.parse(unb64u(parts[1]).toString()); } catch (e) { return { ok: false, reason: 'format' }; }
  if (typeof claims.exp === 'number' && claims.exp < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired' };
  return { ok: true, claims };
}
module.exports = { sign, verify };
