'use strict';
// Testes do Stripe contra o servidor local (BASE) com uma API Stripe simulada (mock) e a base de dados (DATABASE_URL).
const http = require('http');
const crypto = require('crypto');
const { Pool } = require('pg');
const BASE = process.env.BASE || 'http://127.0.0.1:3100';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  FALHOU:', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };

const seen = [];
const mock = http.createServer((req, res) => {
  const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => {
    const body = Buffer.concat(ch).toString(); const params = {};
    new URLSearchParams(body).forEach((v, k) => { params[k] = v; });
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, params });
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/v1/checkout/sessions')) return res.end(JSON.stringify({ id: 'cs_test_' + seen.length, url: 'https://checkout.stripe.com/c/pay/cs_test_' + seen.length }));
    if (req.url.startsWith('/v1/billing_portal/sessions')) return res.end(JSON.stringify({ url: 'https://billing.stripe.com/p/session/test' }));
    res.statusCode = 404; res.end(JSON.stringify({ error: { message: 'No such thing' } }));
  });
});

async function call(method, path, { token, body, headers, raw } = {}) {
  const h = Object.assign({ apikey: 'sb_publishable_x', 'Content-Type': 'application/json' }, headers || {});
  h.Authorization = 'Bearer ' + (token || 'sb_publishable_x');
  const r = await fetch(BASE + path, { method, headers: h, body: raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body)) });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { j = t; }
  return { s: r.status, j };
}
const WH = 'whsec_testsecret123';
const sign = (raw, t) => { t = t || Math.floor(Date.now() / 1000); return 't=' + t + ',v1=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex'); };
let evn = 0;
async function hook(type, object, opts) {
  opts = opts || {}; const raw = JSON.stringify({ id: opts.id || 'evt_' + (++evn) + '_' + type, type, data: { object } });
  return call('POST', '/functions/v1/stripe-webhook', { raw, headers: { 'Stripe-Signature': opts.sig || sign(raw, opts.t) } });
}
const sub = async (sid) => (await pool.query('select plan, status, paid_until::text pu, (paid_until - current_date) days, stripe_customer_id cus, stripe_subscription_id sid, stripe_mode mode from public.subscriptions where stand_id = $1', [sid])).rows[0];

(async () => {
  await new Promise((r) => mock.listen(3199, '127.0.0.1', r));
  await pool.query("truncate auth.users cascade; truncate public.app_secrets, public.rate_limits, public.email_codes, public.stripe_events");
  const reg = (e, n) => call('POST', '/functions/v1/nexora-register', { body: { action: 'register', email: e, password: 'Segredo123', full_name: n, stand_name: 'Stand ' + n } });
  await reg('a@teste.pt', 'A'); await reg('b@teste.pt', 'B');
  const lg = async (e) => (await call('POST', '/auth/v1/token?grant_type=password', { body: { email: e, password: 'Segredo123' } })).j.access_token;
  const tA = await lg('a@teste.pt'), tB = await lg('b@teste.pt');
  const sA = (await call('GET', '/rest/v1/profiles?select=stand_id', { token: tA })).j[0].stand_id;
  const sB = (await call('GET', '/rest/v1/profiles?select=stand_id', { token: tB })).j[0].stand_id;

  console.log('sem configuração / sem sessão');
  let r = await call('POST', '/functions/v1/stripe-checkout', { body: { billing: 'mensal', method: 'cartao' } });
  ok(r.s === 401, 'checkout sem sessão => 401', r);
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'mensal', method: 'cartao' } });
  ok(r.s === 503, 'sem chave => 503', r);
  r = await hook('invoice.paid', {});
  ok(r.s === 503, 'webhook sem segredo => 503', r);
  await pool.query("insert into public.app_secrets(k, v) values ('STRIPE_SECRET_KEY','sk_test_mock'),('STRIPE_WEBHOOK_SECRET',$1),('APP_URL','https://nexora-auto.com')", [WH]);
  process.env.STRIPE_API_BASE = ''; // o servidor lê STRIPE_API_BASE do seu próprio ambiente (definido ao arrancar)

  console.log('checkout');
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'xx', method: 'cartao' } });
  ok(r.s === 400, 'plano inválido => 400', r);
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'mensal', method: 'paypal' } });
  ok(r.s === 400, 'método inválido => 400', r);
  seen.length = 0;
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'mensal', method: 'cartao', stand_id: sB } });
  ok(r.s === 200 && /^https:\/\/checkout\.stripe\.com\//.test(r.j.url), 'checkout mensal cartão', r);
  let p = (seen[0] || {}).params || {};
  ok(seen[0] && seen[0].auth === 'Bearer sk_test_mock', 'chave enviada ao Stripe');
  ok(p.mode === 'subscription' && p['payment_method_types[0]'] === 'card', 'modo subscrição + cartão', p);
  ok(p['line_items[0][price_data][unit_amount]'] === '1990' && p['line_items[0][price_data][currency]'] === 'eur', 'valor 19,90 €', p);
  ok(p['line_items[0][price_data][recurring][interval]'] === 'month' && p['line_items[0][price_data][recurring][interval_count]'] === '1', 'recorrência mensal', p);
  ok(p.client_reference_id === sA && p['metadata[stand_id]'] === sA && p['metadata[plan]'] === 'pro_mensal', 'stand vem da sessão e não do pedido', p);
  ok(p.customer_email === 'a@teste.pt' && p['subscription_data[metadata][stand_id]'] === sA, 'email e metadata da subscrição', p);
  ok(/stripe=ok/.test(p.success_url) && /stripe=cancel/.test(p.cancel_url), 'URLs de retorno', p);
  seen.length = 0;
  await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'trimestral', method: 'cartao' } });
  p = seen[0].params; ok(p['line_items[0][price_data][unit_amount]'] === '5370' && p['line_items[0][price_data][recurring][interval_count]'] === '3' && p['line_items[0][price_data][recurring][interval]'] === 'month', 'trimestral 53,70 € / 3 meses', p);
  seen.length = 0;
  await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'anual', method: 'cartao' } });
  p = seen[0].params; ok(p['line_items[0][price_data][unit_amount]'] === '17900' && p['line_items[0][price_data][recurring][interval]'] === 'year', 'anual 179 € / ano', p);
  seen.length = 0;
  await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'anual', method: 'mbway' } });
  p = seen[0].params; ok(p.mode === 'payment' && p['payment_method_types[0]'] === 'mb_way' && p.customer_creation === 'always' && !p['line_items[0][price_data][recurring][interval]'] && p['payment_intent_data[metadata][plan]'] === 'pro_anual', 'MB WAY = pagamento único do período', p);
  await pool.query("update public.subscriptions set discount_pct = 10 where stand_id = $1", [sA]);
  seen.length = 0;
  await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'mensal', method: 'cartao' } });
  ok(seen[0].params['line_items[0][price_data][unit_amount]'] === '1791', 'desconto de parceiro aplicado (10%)', seen[0].params);
  await pool.query("update public.subscriptions set discount_pct = 0 where stand_id = $1", [sA]);

  console.log('webhook: assinatura');
  const body0 = JSON.stringify({ id: 'evt_x', type: 'invoice.paid', data: { object: {} } });
  r = await call('POST', '/functions/v1/stripe-webhook', { raw: body0 });
  ok(r.s === 400, 'sem assinatura => 400', r);
  r = await call('POST', '/functions/v1/stripe-webhook', { raw: body0, headers: { 'Stripe-Signature': 't=' + Math.floor(Date.now() / 1000) + ',v1=' + 'a'.repeat(64) } });
  ok(r.s === 400, 'assinatura falsa => 400', r);
  r = await call('POST', '/functions/v1/stripe-webhook', { raw: body0, headers: { 'Stripe-Signature': sign(body0, Math.floor(Date.now() / 1000) - 4000) } });
  ok(r.s === 400, 'assinatura antiga (replay) => 400', r);
  r = await call('POST', '/functions/v1/stripe-webhook', { raw: body0 + ' ', headers: { 'Stripe-Signature': sign(body0) } });
  ok(r.s === 400, 'corpo adulterado => 400', r);
  r = await call('GET', '/functions/v1/stripe-webhook');
  ok(r.s === 405, 'GET => 405', r);

  console.log('subscrição por cartão');
  const S = { id: 'cs_1', mode: 'subscription', payment_status: 'paid', client_reference_id: sA, customer: 'cus_A', subscription: 'sub_A', metadata: { stand_id: sA, plan: 'pro_trimestral', method: 'cartao' } };
  r = await hook('checkout.session.completed', S, { id: 'evt_dup' });
  ok(r.s === 200 && r.j.received && !r.j.duplicate, 'checkout.session.completed', r);
  let x = await sub(sA);
  ok(x.plan === 'pro_trimestral' && x.status === 'active' && x.cus === 'cus_A' && x.sid === 'sub_A' && x.mode === 'subscription' && x.days >= 88 && x.days <= 93, 'plano ativado', x);
  ok((await sub(sB)).plan === 'free', 'outro stand não é afetado');
  await pool.query("update public.subscriptions set paid_until = current_date + 5 where stand_id = $1", [sA]);
  r = await hook('checkout.session.completed', S, { id: 'evt_dup' });
  ok(r.s === 200 && r.j.duplicate === true && (await sub(sA)).days === 5, 'evento repetido é ignorado (idempotente)');
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'mensal', method: 'cartao' } });
  ok(r.s === 409, 'com subscrição ativa não deixa pagar de novo => 409', r);
  const end = Math.floor(Date.now() / 1000) + 31 * 86400;
  r = await hook('invoice.paid', { subscription: 'sub_A', lines: { data: [{ period: { start: end - 2678400, end } }] } });
  x = await sub(sA); ok(r.s === 200 && x.days >= 30 && x.days <= 32 && x.status === 'active', 'invoice.paid (formato antigo) renova paid_until', x);
  r = await hook('invoice.payment_failed', { parent: { subscription_details: { subscription: 'sub_A' } } });
  x = await sub(sA); ok(x.status === 'unpaid' && x.plan === 'pro_trimestral', 'pagamento falhado => unpaid (mantém plano)', x);
  const end2 = Math.floor(Date.now() / 1000) + 92 * 86400;
  r = await hook('invoice.paid', { parent: { subscription_details: { subscription: 'sub_A' } }, lines: { data: [{ period: { end: end2 } }] } });
  x = await sub(sA); ok(x.status === 'active' && x.days >= 91 && x.days <= 93, 'invoice.paid (formato novo) volta a ativo', x);
  r = await hook('customer.subscription.updated', { id: 'sub_A', status: 'past_due' });
  ok((await sub(sA)).status === 'unpaid', 'subscription.updated past_due => unpaid');
  r = await hook('customer.subscription.deleted', { id: 'sub_A', status: 'canceled' });
  x = await sub(sA); ok(x.plan === 'free' && x.status === 'cancelled', 'subscrição cancelada => Free', x);
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tA, body: { billing: 'mensal', method: 'cartao' } });
  ok(r.s === 200, 'depois de cancelar pode subscrever outra vez', r);

  console.log('MB WAY');
  const M = { id: 'cs_2', mode: 'payment', payment_status: 'unpaid', client_reference_id: sB, customer: 'cus_B', metadata: { stand_id: sB, plan: 'pro_trimestral', method: 'mbway' } };
  await hook('checkout.session.completed', M);
  ok((await sub(sB)).plan === 'free', 'MB WAY pendente não ativa');
  await hook('checkout.session.async_payment_succeeded', Object.assign({}, M, { payment_status: 'paid' }));
  x = await sub(sB); ok(x.plan === 'pro_trimestral' && x.mode === 'payment' && x.days >= 88 && x.days <= 93 && x.cus === 'cus_B', 'MB WAY pago ativa 3 meses', x);
  await hook('checkout.session.completed', Object.assign({}, M, { id: 'cs_3', payment_status: 'paid' }));
  x = await sub(sB); ok(x.days >= 178 && x.days <= 186, 'novo pagamento antes de acabar prolonga o período', x);
  r = await call('POST', '/functions/v1/stripe-checkout', { token: tB, body: { billing: 'mensal', method: 'mbway' } });
  ok(r.s === 200, 'MB WAY pode ser renovado', r);
  await pool.query("update public.subscriptions set paid_until = current_date - 1 where stand_id = $1", [sB]);
  await new Promise((r2) => setTimeout(r2, 100));
  const sw = await require('../lib/stripe').sweep(pool);
  x = await sub(sB); ok(sw === 1 && x.plan === 'free' && x.pu === null, 'período MB WAY terminado => volta a Free', x);
  await pool.query("update public.subscriptions set plan = 'pro_anual', paid_until = current_date - 10, stripe_mode = null where stand_id = $1", [sB]);
  await require('../lib/stripe').sweep(pool);
  ok((await sub(sB)).plan === 'pro_anual', 'planos atribuídos pelo admin não expiram sozinhos');

  console.log('portal e permissões');
  r = await call('POST', '/functions/v1/stripe-portal', { token: tA });
  ok(r.s === 200 && /billing\.stripe\.com/.test(r.j.url), 'portal com cliente Stripe', r);
  ok(/customer=cus_A/.test(JSON.stringify(seen.slice(-1)[0].params)) || seen.slice(-1)[0].params.customer === 'cus_A', 'portal usa o cliente certo', seen.slice(-1)[0]);
  await pool.query("update public.subscriptions set stripe_customer_id = null where stand_id = $1", [sA]);
  r = await call('POST', '/functions/v1/stripe-portal', { token: tA });
  ok(r.s === 404, 'portal sem pagamentos => 404', r);
  r = await call('GET', '/rest/v1/subscriptions?select=plan,status,paid_until', { token: tA });
  ok(r.s === 200 && r.j.length === 1, 'utilizador lê a sua subscrição', r);
  r = await call('PATCH', '/rest/v1/subscriptions?stand_id=eq.' + sA, { token: tA, body: { plan: 'pro_anual' }, headers: { Prefer: 'return=representation' } });
  x = await sub(sA); ok(x.plan === 'free', 'utilizador NÃO consegue dar-se o plano Pro', { r, x });
  r = await call('GET', '/rest/v1/stripe_events?select=*', { token: tA });
  ok(r.s !== 200 || (Array.isArray(r.j) && r.j.length === 0), 'stripe_events inacessível', r);

  console.log(fail ? 'FALHARAM ' + fail + ' (passaram ' + pass + ')' : 'OK: ' + pass + ' testes Stripe');
  mock.close(); await pool.end(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERRO', e); process.exit(1); });
