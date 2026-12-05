'use strict';
// Stripe: checkout (cartão = subscrição automática; MB WAY = pagamento do período), webhook assinado e portal de faturas.
// Sem dependências: chamadas diretas à API REST do Stripe. A subscrição do stand (tabela subscriptions) é a fonte da verdade.
const crypto = require('crypto');

const PLANS = {
  mensal: { key: 'pro_mensal', cents: 1990, months: 1, interval: 'month', count: 1, label: 'Mensal' },
  trimestral: { key: 'pro_trimestral', cents: 5370, months: 3, interval: 'month', count: 3, label: 'Trimestral' },
  anual: { key: 'pro_anual', cents: 17900, months: 12, interval: 'year', count: 1, label: 'Anual' },
};
const BY_KEY = Object.keys(PLANS).reduce((o, k) => { o[PLANS[k].key] = PLANS[k]; return o; }, {});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed',
  'invoice.paid', 'invoice.payment_failed', 'customer.subscription.updated', 'customer.subscription.deleted'];
const API_VERSION = '2025-10-29.clover'; // fixa o formato da API (MB WAY no Checkout existe desde esta versão)
const J = (status, body) => ({ status, body });

async function loadCfg(pool) {
  const r = await pool.query("select k, v from app_secrets where k in ('STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','STRIPE_PORTAL_CONFIG','APP_URL')");
  const m = {}; r.rows.forEach((x) => { m[x.k] = x.v; });
  const pick = (k) => process.env[k] || m[k] || '';
  return {
    sk: pick('STRIPE_SECRET_KEY'), whsec: pick('STRIPE_WEBHOOK_SECRET'), portalConfig: pick('STRIPE_PORTAL_CONFIG'),
    appUrl: (pick('APP_URL') || 'https://nexora-auto.com').replace(/\/+$/, ''),
    base: process.env.STRIPE_API_BASE || 'https://api.stripe.com',
  };
}

// codifica objetos/arrays aninhados no formato de formulário do Stripe (a[b][0][c]=x)
function enc(v, prefix, out) {
  if (v === null || v === undefined) return out;
  if (Array.isArray(v)) v.forEach((x, i) => enc(x, prefix + '[' + i + ']', out));
  else if (typeof v === 'object') Object.keys(v).forEach((k) => enc(v[k], prefix ? prefix + '[' + k + ']' : k, out));
  else out.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(String(v)));
  return out;
}

async function api(cfg, method, path, params) {
  const headers = { Authorization: 'Bearer ' + cfg.sk, 'Stripe-Version': API_VERSION };
  let url = cfg.base + '/v1' + path, body;
  const qs = enc(params || {}, '', []).join('&');
  if (method === 'GET') { if (qs) url += '?' + qs; } else { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = qs; }
  const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Stripe ' + r.status)); e.stripe = j.error || {}; e.status = r.status; throw e; }
  return j;
}

// ---------------------------------------------------------------- checkout
async function standOf(pool, claims) {
  if (!claims || !claims.sub) return null;
  const r = await pool.query(`select p.stand_id, u.email, s.plan, s.status, s.paid_until::text paid_until, s.discount_pct, s.stripe_customer_id, s.stripe_mode
    from public.profiles p join auth.users u on u.id = p.id left join public.subscriptions s on s.stand_id = p.stand_id where p.id = $1`, [claims.sub]);
  return r.rows[0] || null;
}

async function checkout(pool, claims, body) {
  const cfg = await loadCfg(pool);
  if (!cfg.sk) return J(503, { error: 'Os pagamentos ainda não estão configurados. Contacta o suporte Nexora.' });
  const st = await standOf(pool, claims);
  if (!st || !st.stand_id) return J(403, { error: 'Conta sem stand associado.' });
  const plan = PLANS[String((body && body.billing) || '')];
  const method = String((body && body.method) || 'cartao');
  if (!plan) return J(400, { error: 'Plano inválido.' });
  if (method !== 'cartao' && method !== 'mbway') return J(400, { error: 'Método de pagamento inválido.' });
  if (st.stripe_mode === 'subscription' && st.plan && st.plan !== 'free' && st.status !== 'cancelled')
    return J(409, { error: 'Já tens uma subscrição ativa. Para a alterar ou cancelar usa "Gerir subscrição e faturas".' });
  const disc = Math.min(100, Math.max(0, st.discount_pct | 0));
  const cents = Math.round(plan.cents * (100 - disc) / 100);
  const meta = { stand_id: st.stand_id, plan: plan.key, method };
  const price = { currency: 'eur', unit_amount: cents, product_data: { name: 'Nexora Auto Pro · ' + plan.label, description: 'Viaturas e vendedores ilimitados · 30 GB de anexos' } };
  const params = {
    mode: method === 'cartao' ? 'subscription' : 'payment',
    payment_method_types: [method === 'cartao' ? 'card' : 'mb_way'],
    line_items: [{ quantity: 1, price_data: method === 'cartao' ? Object.assign(price, { recurring: { interval: plan.interval, interval_count: plan.count } }) : price }],
    client_reference_id: st.stand_id, metadata: meta, locale: 'pt',
    success_url: cfg.appUrl + '/?stripe=ok#planos', cancel_url: cfg.appUrl + '/?stripe=cancel#planos',
    billing_address_collection: 'auto',
  };
  if (st.stripe_customer_id) params.customer = st.stripe_customer_id; else if (method === 'cartao') params.customer_email = st.email; else { params.customer_email = st.email; params.customer_creation = 'always'; }
  if (method === 'cartao') params.subscription_data = { metadata: meta }; else params.payment_intent_data = { metadata: meta };
  try {
    const s = await api(cfg, 'POST', '/checkout/sessions', params);
    return J(200, { url: s.url, id: s.id });
  } catch (e) {
    console.error('stripe checkout', e.message);
    if (method === 'mbway' && /mb_way|payment method/i.test(e.message)) return J(502, { error: 'O MB WAY ainda não está ativo na conta Stripe. Escolhe pagamento por cartão ou contacta o suporte.' });
    return J(502, { error: 'Não foi possível abrir o pagamento. Tenta novamente dentro de instantes.' });
  }
}

async function portal(pool, claims) {
  const cfg = await loadCfg(pool);
  if (!cfg.sk) return J(503, { error: 'Os pagamentos ainda não estão configurados.' });
  const st = await standOf(pool, claims);
  if (!st || !st.stripe_customer_id) return J(404, { error: 'Ainda não existe nenhum pagamento Stripe nesta conta.' });
  const p = { customer: st.stripe_customer_id, return_url: cfg.appUrl + '/#planos' };
  if (cfg.portalConfig) p.configuration = cfg.portalConfig;
  try { const s = await api(cfg, 'POST', '/billing_portal/sessions', p); return J(200, { url: s.url }); }
  catch (e) { console.error('stripe portal', e.message); return J(502, { error: 'O portal de faturas não está disponível neste momento.' }); }
}

// ---------------------------------------------------------------- webhook
function verify(raw, header, secret, nowSec) {
  if (!secret || !header) return false;
  const parts = String(header).split(',').map((s) => s.trim().split('='));
  const t = (parts.find((p) => p[0] === 't') || [])[1];
  const sigs = parts.filter((p) => p[0] === 'v1').map((p) => p[1]);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs((nowSec || Math.floor(Date.now() / 1000)) - parseInt(t, 10)) > 300) return false;
  const exp = crypto.createHmac('sha256', secret).update(t + '.').update(raw).digest('hex');
  const eb = Buffer.from(exp);
  return sigs.some((s) => { const sb = Buffer.from(String(s)); return sb.length === eb.length && crypto.timingSafeEqual(sb, eb); });
}

const subIdOf = (inv) => inv.subscription || (inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription) || null;
const periodEnd = (inv) => { let m = 0; ((inv.lines && inv.lines.data) || []).forEach((l) => { const e = l.period && l.period.end; if (e > m) m = e; }); return m || null; };

async function activate(c, s) {
  const standId = s.client_reference_id || (s.metadata && s.metadata.stand_id);
  const plan = BY_KEY[s.metadata && s.metadata.plan];
  if (!UUID.test(String(standId || '')) || !plan) { console.error('stripe: sessão sem stand/plano', s.id); return; }
  if (s.mode === 'subscription') {
    if (s.payment_status === 'unpaid') return;
    await c.query(`update public.subscriptions set plan = $2, status = 'active', paid_until = current_date + ($3 || ' months')::interval,
      stripe_customer_id = $4, stripe_subscription_id = $5, stripe_mode = 'subscription', updated_at = now() where stand_id = $1`,
      [standId, plan.key, String(plan.months), s.customer || null, s.subscription || null]);
  } else if (s.mode === 'payment') {
    if (s.payment_status !== 'paid') return; // MB WAY pendente: espera pelo async_payment_succeeded
    await c.query(`update public.subscriptions set
      paid_until = (case when plan <> 'free' and status = 'active' and stripe_mode = 'payment' and paid_until >= current_date then paid_until else current_date end) + ($3 || ' months')::interval,
      plan = $2, status = 'active', stripe_customer_id = coalesce($4, stripe_customer_id), stripe_mode = 'payment', updated_at = now() where stand_id = $1`,
      [standId, plan.key, String(plan.months), s.customer || null]);
  }
}

async function apply(c, ev) {
  const o = ev.data && ev.data.object; if (!o) return;
  switch (ev.type) {
    case 'checkout.session.completed': case 'checkout.session.async_payment_succeeded': return activate(c, o);
    case 'invoice.paid': {
      const sid = subIdOf(o); const end = periodEnd(o); if (!sid) return;
      await c.query(`update public.subscriptions set status = 'active', paid_until = coalesce(to_timestamp($2)::date, paid_until), updated_at = now() where stripe_subscription_id = $1 and plan <> 'free'`, [sid, end]);
      return;
    }
    case 'invoice.payment_failed': {
      const sid = subIdOf(o); if (!sid) return;
      await c.query(`update public.subscriptions set status = 'unpaid', updated_at = now() where stripe_subscription_id = $1 and plan <> 'free'`, [sid]);
      return;
    }
    case 'customer.subscription.updated': case 'customer.subscription.deleted': {
      const st = o.status;
      if (ev.type === 'customer.subscription.deleted' || st === 'canceled' || st === 'unpaid' || st === 'incomplete_expired')
        await c.query(`update public.subscriptions set plan = 'free', status = 'cancelled', updated_at = now() where stripe_subscription_id = $1`, [o.id]);
      else if (st === 'past_due')
        await c.query(`update public.subscriptions set status = 'unpaid', updated_at = now() where stripe_subscription_id = $1 and plan <> 'free'`, [o.id]);
      return;
    }
    default: return;
  }
}

async function webhook(pool, raw, header) {
  const cfg = await loadCfg(pool);
  if (!cfg.whsec) return J(503, { error: 'webhook não configurado' });
  if (!verify(raw, header, cfg.whsec)) return J(400, { error: 'assinatura inválida' });
  let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch (e) { return J(400, { error: 'json inválido' }); }
  if (!ev || !ev.id || !ev.type) return J(400, { error: 'evento inválido' });
  const c = await pool.connect();
  try {
    await c.query('begin');
    const ins = await c.query('insert into public.stripe_events(id, type) values ($1, $2) on conflict do nothing returning id', [ev.id, ev.type]);
    if (ins.rowCount) await apply(c, ev);
    await c.query('commit');
    return J(200, { received: true, duplicate: !ins.rowCount });
  } catch (e) {
    await c.query('rollback').catch(() => {});
    console.error('stripe webhook', ev.type, e.message);
    return J(500, { error: 'erro ao processar' }); // o Stripe repete
  } finally { c.release(); }
}

// MB WAY é pago por período: quando passa a data, o stand volta ao plano Free
async function sweep(pool) {
  const r = await pool.query(`update public.subscriptions set plan = 'free', status = 'active', paid_until = null, updated_at = now()
    where stripe_mode = 'payment' and plan <> 'free' and paid_until < current_date`);
  return r.rowCount;
}

module.exports = { API_VERSION, PLANS, EVENTS, loadCfg, api, enc, checkout, portal, webhook, verify, sweep };
