'use strict';
// Porta da função nexora-register (registo com código de 4 dígitos por email) para Node + Postgres próprio.
const crypto = require('crypto');
const auth = require('./auth');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newCode = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 160;
const J = (status, body) => ({ status, body });

async function loadCfg(pool) {
  const r = await pool.query("select k, v from app_secrets where k in ('BREVO_API_KEY','MAIL_SENDER','REQUIRE_EMAIL_CODE','CODE_MODE')");
  const cfg = { brevo: process.env.BREVO_API_KEY || '', sender: process.env.MAIL_SENDER || '', needCode: process.env.REQUIRE_EMAIL_CODE === '1', manual: false };
  for (const x of r.rows) {
    if (x.k === 'BREVO_API_KEY' && !cfg.brevo) cfg.brevo = x.v;
    if (x.k === 'MAIL_SENDER' && !cfg.sender) cfg.sender = x.v;
    if (x.k === 'CODE_MODE') cfg.manual = x.v === 'manual';
    if (x.k === 'REQUIRE_EMAIL_CODE' && process.env.REQUIRE_EMAIL_CODE === undefined) cfg.needCode = x.v === '1';
  }
  return cfg;
}

async function limited(pool, ip, bucket, max, windowSec) {
  const k = bucket + ':' + sha(ip + ':nx').slice(0, 24);
  const c = await pool.query("select count(*)::int n from rate_limits where k = $1 and ts >= now() - ($2 || ' seconds')::interval", [k, String(windowSec)]);
  if (c.rows[0].n >= max) return true;
  await pool.query('insert into rate_limits(k) values ($1)', [k]);
  if (Math.random() < 0.05) await pool.query("delete from rate_limits where ts < now() - interval '1 day'");
  return false;
}

async function findUser(pool, email) {
  return (await pool.query('select * from auth.users where lower(email) = $1 and deleted_at is null', [email])).rows[0] || null;
}

async function sendCode(pool, cfg, email, name, fetchImpl, stand) {
  const now = new Date();
  const cur = (await pool.query('select * from email_codes where email = $1', [email])).rows[0];
  let count = 1, win = now;
  if (cur && !cfg.manual) {
    if (now - new Date(cur.sent_at) < 45000) return { err: 'Aguarda cerca de 1 minuto antes de pedir novo código.' };
    if (now - new Date(cur.window_start) < 3600000) {
      if (cur.sent_count >= 5) return { err: 'Demasiados códigos pedidos. Tenta novamente daqui a 1 hora.' };
      count = cur.sent_count + 1; win = new Date(cur.window_start);
    }
  }
  const code = newCode();
  if (cfg.manual) {
    await pool.query(`insert into pending_codes(email, code, full_name, stand_name, created_at, expires_at) values ($1, $2, $3, $4, $5, $6)
      on conflict (email) do update set code = excluded.code, full_name = excluded.full_name, stand_name = excluded.stand_name, created_at = excluded.created_at, expires_at = excluded.expires_at`,
      [email, code, String(name || ''), String(stand || ''), now, new Date(now.getTime() + 86400000)]);
    await pool.query(`insert into email_codes(email, code_hash, expires_at, attempts, sent_at, sent_count, window_start)
      values ($1, $2, $3, 0, $4, $5, $6)
      on conflict (email) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at, sent_count = excluded.sent_count, window_start = excluded.window_start`,
      [email, sha(email + ':' + code), new Date(now.getTime() + 86400000), now, count, win]);
    return { ok: true, manual: true };
  }
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0B1630"><h2 style="color:#2A56E0">NEXORA AUTO PRO</h2><p>Olá${name ? ' ' + name.replace(/[<>&"]/g, '') : ''},</p><p>O teu código de confirmação é:</p><p style="font-size:38px;letter-spacing:10px;font-weight:700;background:#F2EFE8;padding:14px 18px;border-radius:10px;text-align:center">${code}</p><p>Introduz este código na janela de confirmação do site da Nexora ou abre a página de confirmação abaixo. Expira em 15 minutos.</p><p style="text-align:center"><a href="https://nexora-auto.com/confirmar.html?email=${encodeURIComponent(email)}" style="display:inline-block;background:#2A56E0;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:10px">Abrir página de confirmação</a></p><p style="color:#5b6578;font-size:13px">Se não criaste esta conta, ignora este email.</p></div>`;
  let ok = false;
  try {
    const r = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': cfg.brevo, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: 'NEXORA AUTO PRO', email: cfg.sender }, to: [{ email }], subject: 'O teu código de confirmação Nexora: ' + code, htmlContent: html }),
    });
    ok = r.ok; if (!ok) console.error('mail fail', r.status);
  } catch (e) { console.error('mail fail', e.message); }
  if (!ok) return { err: 'Não foi possível enviar o email agora. Tenta novamente dentro de instantes.' };
  await pool.query(`insert into email_codes(email, code_hash, expires_at, attempts, sent_at, sent_count, window_start)
    values ($1, $2, $3, 0, $4, $5, $6)
    on conflict (email) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at, sent_count = excluded.sent_count, window_start = excluded.window_start`,
  [email, sha(email + ':' + code), new Date(now.getTime() + 900000), now, count, win]);
  return { ok: true };
}

async function handle(pool, b, ip, fetchImpl, secret) {
  if (!b || typeof b !== 'object') return J(400, { error: 'Pedido inválido.' });
  const cfg = await loadCfg(pool);
  const action = String(b.action || '');
  if (action === 'quick') {
    if (await limited(pool, ip, 'qk', 10, 600)) return J(429, { error: 'Demasiadas tentativas. Tenta novamente daqui a 10 minutos.' });
    const qc = String(b.code || '').replace(/\D/g, '');
    if (qc.length !== 8) return J(400, { error: 'O código de acesso rápido tem 8 dígitos.' });
    const q = (await pool.query('select user_id from quick_codes where code_hash = $1', [sha('quick:' + qc)])).rows[0];
    const qu = q && (await pool.query('select * from auth.users where id = $1 and deleted_at is null and email_confirmed_at is not null', [q.user_id])).rows[0];
    if (!qu || (qu.banned_until && new Date(qu.banned_until) > new Date())) return J(400, { error: 'Código de acesso rápido inválido.' });
    return { status: 200, body: await auth.issue(pool, qu, secret) };
  }
  const email = String(b.email || '').trim().toLowerCase();
  if (!okEmail(email)) return J(400, { error: 'Email inválido.' });

  if (action === 'register') {
    if (cfg.needCode && !cfg.manual && (!cfg.brevo || !cfg.sender)) return J(503, { error: 'O envio de emails ainda não está configurado.' });
    const password = String(b.password || '');
    if (password.length < 8 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return J(400, { error: 'A palavra-passe deve ter entre 8 e 72 caracteres, com pelo menos uma letra e um número.' });
    const name = String(b.full_name || '').replace(/[<>]/g, '').slice(0, 80), stand = String(b.stand_name || '').replace(/[<>]/g, '').slice(0, 80);
    const meta = { full_name: name, stand_name: stand };
    const hash = await auth.hashPassword(password);
    let created = false;
    const existing = await findUser(pool, email);
    if (!existing) {
      try {
        await pool.query('insert into auth.users(email, encrypted_password, email_confirmed_at, raw_user_meta_data) values ($1, $2, $3, $4)',
          [email, hash, cfg.needCode ? null : new Date(), JSON.stringify(meta)]);
        created = true;
      } catch (e) {
        if (e.code !== '23505') { console.error('register', e.message); return J(400, { error: 'Não foi possível criar a conta.' }); }
      }
    }
    if (!created) {
      const u = existing || await findUser(pool, email);
      if (!u) return J(400, { error: 'Não foi possível criar a conta.' });
      if (u.email_confirmed_at) return J(409, { error: 'Já existe uma conta com este email. Entra com a tua palavra-passe.' });
      await pool.query('update auth.users set encrypted_password = $2, raw_user_meta_data = $3, email_confirmed_at = $4 where id = $1',
        [u.id, hash, JSON.stringify(meta), cfg.needCode ? null : new Date()]);
    }
    if (!cfg.needCode) return J(200, { ok: true, confirmed: true });
    const s = await sendCode(pool, cfg, email, name, fetchImpl, stand);
    if (s.err) return J(429, { error: s.err, pending: !created });
    return J(200, { ok: true, manual: cfg.manual });
  }

  if (action === 'resend') {
    if (!cfg.needCode) return J(200, { ok: true });
    if (!cfg.manual && (!cfg.brevo || !cfg.sender)) return J(503, { error: 'O envio de emails ainda não está configurado.' });
    const u = await findUser(pool, email);
    if (!u || u.email_confirmed_at) return J(200, { ok: true });
    const s = await sendCode(pool, cfg, email, String((u.raw_user_meta_data || {}).full_name || ''), fetchImpl, String((u.raw_user_meta_data || {}).stand_name || ''));
    if (s.err) return J(429, { error: s.err });
    return J(200, { ok: true, manual: !!s.manual });
  }

  if (action === 'show') {
    if (!cfg.manual) return J(200, { ok: true, manual: false });
    const u = await findUser(pool, email);
    if (!u || u.email_confirmed_at) return J(200, { ok: true, manual: true, none: true });
    let row = (await pool.query('select code from pending_codes where email = $1 and expires_at > now()', [email])).rows[0];
    if (!row) {
      const s = await sendCode(pool, cfg, email, String((u.raw_user_meta_data || {}).full_name || ''), fetchImpl, String((u.raw_user_meta_data || {}).stand_name || ''));
      if (s.err) return J(429, { error: s.err });
      row = (await pool.query('select code from pending_codes where email = $1', [email])).rows[0];
    }
    return J(200, { ok: true, manual: true, code: row ? row.code : null });
  }

  if (action === 'verify') {
    if (await limited(pool, ip, 'ver', 40, 3600)) return J(429, { error: 'Demasiadas tentativas. Tenta mais tarde.' });
    const code = String(b.code || '').trim();
    if (!/^\d{4}$/.test(code)) return J(400, { error: 'Introduz os 4 dígitos.' });
    const cur = (await pool.query('select * from email_codes where email = $1', [email])).rows[0];
    if (!cur || new Date(cur.expires_at).getTime() < Date.now()) return J(400, { error: 'Código expirado. Pede um novo código.', expired: true });
    if (cur.attempts >= 5) return J(429, { error: 'Demasiadas tentativas. Pede um novo código.', expired: true });
    const a = Buffer.from(sha(email + ':' + code)), c = Buffer.from(cur.code_hash);
    if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) {
      await pool.query('update email_codes set attempts = attempts + 1 where email = $1', [email]);
      const left = 4 - cur.attempts;
      return J(400, { error: left > 0 ? `Código errado. Tens mais ${left} tentativa${left === 1 ? '' : 's'}.` : 'Código errado. Pede um novo código.', wrong: true });
    }
    const u = await findUser(pool, email);
    if (!u) return J(404, { error: 'Conta não encontrada.' });
    await pool.query('update auth.users set email_confirmed_at = now() where id = $1', [u.id]);
    await pool.query('delete from email_codes where email = $1', [email]);
    await pool.query('delete from pending_codes where email = $1', [email]);
    let quick = null;
    for (let t = 0; t < 5 && !quick; t++) {
      const qc = String(crypto.randomInt(0, 100000000)).padStart(8, '0');
      try { await pool.query('insert into quick_codes(user_id, code_hash) values ($1, $2) on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now()', [u.id, sha('quick:' + qc)]); quick = qc; } catch (e) { if (e.code !== '23505') throw e; }
    }
    return J(200, { ok: true, quick: quick ? quick.slice(0, 4) + '-' + quick.slice(4) : null });
  }
  return J(400, { error: 'Ação inválida.' });
}

module.exports = { handle };
