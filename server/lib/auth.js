'use strict';
// Autenticação compatível com o /auth/v1 do Supabase usado pelo site (password + refresh token + logout).
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('./jwt');

const ACCESS_TTL = 3600;
const userView = (u) => ({
  id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
  email_confirmed_at: u.email_confirmed_at, phone: '', app_metadata: u.raw_app_meta_data || {},
  user_metadata: u.raw_user_meta_data || {}, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at,
});
const authErr = (status, code, desc) => ({ status, body: { code: status, error_code: code, error: code, error_description: desc, msg: desc, message: desc } });

function accessToken(u, secret) {
  return jwt.sign({ sub: u.id, role: 'authenticated', aud: 'authenticated', email: u.email, user_metadata: u.raw_user_meta_data || {} }, secret, ACCESS_TTL);
}
async function issue(pool, u, secret) {
  const refresh = crypto.randomBytes(24).toString('base64url');
  await pool.query('insert into auth.refresh_tokens(token, user_id) values ($1, $2)', [refresh, u.id]);
  await pool.query('update auth.users set last_sign_in_at = now() where id = $1', [u.id]);
  return { access_token: accessToken(u, secret), token_type: 'bearer', expires_in: ACCESS_TTL, expires_at: Math.floor(Date.now() / 1000) + ACCESS_TTL, refresh_token: refresh, user: userView(u) };
}

// bloqueio simples de força bruta (em memória): 8 falhas / 10 min por email+IP
const fails = new Map();
function lockedOut(key) {
  const now = Date.now(); const arr = (fails.get(key) || []).filter((t) => now - t < 600000);
  fails.set(key, arr); return arr.length >= 8;
}
function addFail(key) { const arr = fails.get(key) || []; arr.push(Date.now()); fails.set(key, arr); if (fails.size > 5000) fails.clear(); }

async function token(pool, secret, grant, body, ip) {
  if (grant === 'password') {
    const email = String((body && body.email) || '').trim().toLowerCase();
    const password = String((body && body.password) || '');
    if (!email || !password || password.length > 200) return authErr(400, 'validation_failed', 'Invalid login credentials');
    const key = email + '|' + ip;
    if (lockedOut(key)) return authErr(429, 'over_request_rate_limit', 'Too many requests, rate limit exceeded');
    const r = await pool.query('select * from auth.users where lower(email) = $1 and deleted_at is null', [email]);
    const u = r.rows[0];
    // comparação feita sempre (tempo constante aproximado) mesmo sem utilizador
    const hash = (u && u.encrypted_password) || '$2a$10$abcdefghijklmnopqrstuuabcdefghijklmnopqrstuvwxyz01234';
    const ok = await bcrypt.compare(password, hash).catch(() => false);
    if (!u || !ok) { addFail(key); return authErr(400, 'invalid_credentials', 'Invalid login credentials'); }
    if (!u.email_confirmed_at) return authErr(400, 'email_not_confirmed', 'Email not confirmed');
    if (u.banned_until && new Date(u.banned_until) > new Date()) return authErr(400, 'user_banned', 'User is banned');
    fails.delete(key);
    return { status: 200, body: await issue(pool, u, secret) };
  }
  if (grant === 'refresh_token') {
    const rt = String((body && body.refresh_token) || '');
    if (!rt) return authErr(400, 'validation_failed', 'Invalid Refresh Token');
    const r = await pool.query(`update auth.refresh_tokens set revoked = true where token = $1 and not revoked and created_at > now() - interval '60 days' returning user_id`, [rt]);
    if (!r.rows[0]) return authErr(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
    const u = (await pool.query('select * from auth.users where id = $1 and deleted_at is null', [r.rows[0].user_id])).rows[0];
    if (!u) return authErr(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
    return { status: 200, body: await issue(pool, u, secret) };
  }
  return authErr(400, 'unsupported_grant_type', 'Unsupported grant type');
}

async function logout(pool, claims) {
  if (claims && claims.sub) await pool.query('update auth.refresh_tokens set revoked = true where user_id = $1 and not revoked', [claims.sub]);
  return { status: 204, body: null };
}

async function getUser(pool, claims) {
  if (!claims || !claims.sub) return authErr(401, 'bad_jwt', 'invalid claim: missing sub claim');
  const u = (await pool.query('select * from auth.users where id = $1 and deleted_at is null', [claims.sub])).rows[0];
  if (!u) return authErr(404, 'user_not_found', 'User from sub claim in JWT does not exist');
  return { status: 200, body: userView(u) };
}

const hashPassword = (pw) => bcrypt.hash(pw, 10);
module.exports = { issue, token, logout, getUser, hashPassword, userView };
