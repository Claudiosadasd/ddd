'use strict';
// Configura o Stripe na VPS: guarda a chave, cria (ou recria) o webhook, o portal de faturas e testa o checkout.
// Uso:  echo "sk_live_..." | node scripts/stripe-setup.js      (DATABASE_URL vem de /etc/nexora/env)
const { Pool } = require('pg');
const stripe = require('../lib/stripe');

const out = (s) => console.log(s);
(async () => {
  const sk = await new Promise((res) => { let b = ''; process.stdin.on('data', (c) => { b += c; }); process.stdin.on('end', () => res(b.trim().split(/\s+/)[0] || '')); });
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{20,}$/.test(sk)) { out('ERRO: chave inválida (tem de começar por sk_live_, rk_live_, sk_test_ ou rk_test_).'); process.exit(2); }
  const live = /_live_/.test(sk);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const put = (k, v) => pool.query('insert into app_secrets(k, v) values ($1, $2) on conflict (k) do update set v = excluded.v', [k, v]);
  const cfg = Object.assign(await stripe.loadCfg(pool), { sk });
  const APP = cfg.appUrl; const HOOK = APP + '/functions/v1/stripe-webhook';
  out('Modo: ' + (live ? 'REAL (live)' : 'teste'));

  const acc = await stripe.api(cfg, 'GET', '/account').catch((e) => { out('ERRO: a chave foi recusada pelo Stripe: ' + e.message); process.exit(3); });
  out('Conta Stripe: ' + acc.id + (acc.business_profile && acc.business_profile.name ? ' (' + acc.business_profile.name + ')' : '') + ' · cobranças ' + (acc.charges_enabled ? 'ATIVAS' : 'NÃO ativas ainda') + ' · país ' + acc.country);
  if (!acc.charges_enabled) out('AVISO: a conta ainda não pode cobrar; conclui a verificação da conta no dashboard do Stripe.');

  // webhook: o segredo só é mostrado na criação, por isso recria-se o endpoint se existir
  const list = await stripe.api(cfg, 'GET', '/webhook_endpoints', { limit: 100 });
  for (const w of list.data.filter((x) => x.url === HOOK)) { await stripe.api(cfg, 'DELETE', '/webhook_endpoints/' + w.id); out('Webhook antigo removido: ' + w.id); }
  const wh = await stripe.api(cfg, 'POST', '/webhook_endpoints', { url: HOOK, enabled_events: stripe.EVENTS, api_version: stripe.API_VERSION, description: 'Nexora Auto Pro: ativação de planos' });
  await put('STRIPE_SECRET_KEY', sk); await put('STRIPE_WEBHOOK_SECRET', wh.secret); await put('APP_URL', APP);
  out('Webhook criado: ' + wh.id + ' -> ' + HOOK);

  // portal do cliente (faturas, cartão, cancelar)
  try {
    const pc = await stripe.api(cfg, 'POST', '/billing_portal/configurations', {
      business_profile: { headline: 'Nexora Auto Pro · gerir subscrição' },
      features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, customer_update: { enabled: true, allowed_updates: ['email', 'name', 'address', 'phone', 'tax_id'] },
        subscription_cancel: { enabled: true, mode: 'at_period_end' } },
    });
    await put('STRIPE_PORTAL_CONFIG', pc.id); out('Portal de faturas: OK (' + pc.id + ')');
  } catch (e) { out('Portal de faturas: não configurado (' + e.message + '). Ativa-o em Stripe > Definições > Faturação > Portal do cliente.'); }

  // teste do checkout (sessões não pagas, expiram sozinhas)
  const base = { client_reference_id: '00000000-0000-0000-0000-000000000000', success_url: APP + '/?stripe=ok#planos', cancel_url: APP + '/?stripe=cancel#planos', locale: 'pt', customer_email: 'teste@nexora-auto.com' };
  const item = (extra) => [{ quantity: 1, price_data: Object.assign({ currency: 'eur', unit_amount: 1990, product_data: { name: 'Teste Nexora' } }, extra || {}) }];
  try { await stripe.api(cfg, 'POST', '/checkout/sessions', Object.assign({ mode: 'subscription', payment_method_types: ['card'], line_items: item({ recurring: { interval: 'month' } }) }, base)); out('Checkout cartão (subscrição): OK'); }
  catch (e) { out('Checkout cartão: ERRO ' + e.message); }
  try { await stripe.api(cfg, 'POST', '/checkout/sessions', Object.assign({ mode: 'payment', payment_method_types: ['mb_way'], line_items: item() }, base)); out('Checkout MB WAY: OK'); }
  catch (e) { out('Checkout MB WAY: NÃO disponível (' + e.message + '). Ativa o MB WAY em Stripe > Definições > Métodos de pagamento; até lá só o cartão funciona.'); }
  await pool.end();
  out('CONCLUÍDO. Reinicia o serviço para aplicar: systemctl restart nexora-api');
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
