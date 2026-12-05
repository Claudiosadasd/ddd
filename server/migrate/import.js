'use strict';
// Importa um export do Supabase (JSON) para a base de dados da VPS.
// Uso: node migrate/import.js <ficheiro.json> [--force]
// ATENÇÃO: apaga o conteúdo atual das tabelas antes de importar. Recusa-se a correr se já existir /var/lib/nexora/CUTOVER_DONE
// (para nunca apagar dados reais da VPS por engano) a não ser com --force.
const fs = require('fs');
const { Pool } = require('pg');

const file = process.argv[2];
const force = process.argv.includes('--force');
if (!file) { console.error('Uso: node migrate/import.js <ficheiro.json> [--force]'); process.exit(2); }
const FLAG = process.env.CUTOVER_FLAG || '/var/lib/nexora/CUTOVER_DONE';
if (fs.existsSync(FLAG) && !force) { console.error('Já foi feita a mudança definitiva (' + FLAG + '). Importar agora apagaria dados reais. Abortado.'); process.exit(3); }

const dump = JSON.parse(fs.readFileSync(file, 'utf8'));
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres:///nexora', max: 1 });

// ordem respeita as chaves estrangeiras
const ORDER = [
  ['auth.users', 'users'], ['public.stands', 'stands'], ['public.profiles', 'profiles'], ['public.platform_admins', 'platform_admins'],
  ['public.subscriptions', 'subscriptions'], ['public.stand_data', 'stand_data'], ['public.listings', 'listings'], ['public.messages', 'messages'],
  ['public.partners', 'partners'], ['public.support_chats', 'support_chats'], ['public.support_messages', 'support_messages'],
  ['public.tickets', 'tickets'], ['public.valuation_leads', 'valuation_leads'], ['public.app_secrets', 'app_secrets'],
];

(async () => {
  for (const [, k] of ORDER) if (!Array.isArray(dump[k])) throw new Error('Export inválido: falta a tabela ' + k);
  const c = await pool.connect();
  try {
    await c.query('begin');
    // desliga os triggers (criariam stands/subscrições/mensagens duplicadas durante a importação)
    for (const t of ['auth.users', 'public.stands', 'public.support_messages']) await c.query(`alter table ${t} disable trigger user`);
    await c.query('truncate auth.users, public.app_secrets, public.rate_limits, public.email_codes, public.valuation_leads, public.partners, public.platform_admins cascade');
    const counts = {};
    for (const [t, k] of ORDER) {
      const rows = dump[k];
      counts[k] = rows.length;
      if (!rows.length) continue;
      const over = t === 'public.support_messages' ? 'overriding system value ' : '';
      const cols = (await c.query(`select a.attname from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`, [t])).rows.map((r) => '"' + r.attname + '"');
      await c.query(`insert into ${t} (${cols.join(', ')}) ${over}select ${cols.join(', ')} from json_populate_recordset(null::${t}, $1::json)`, [JSON.stringify(rows)]);
    }
    await c.query(`select setval(pg_get_serial_sequence('public.support_messages','id'), greatest((select coalesce(max(id),0) from public.support_messages), 1), (select count(*) > 0 from public.support_messages))`);
    for (const t of ['auth.users', 'public.stands', 'public.support_messages']) await c.query(`alter table ${t} enable trigger user`);
    await c.query('commit');
    console.log('Importação concluída:', JSON.stringify(counts));
  } catch (e) {
    await c.query('rollback').catch(() => {});
    console.error('Importação falhou (nada foi alterado):', e.message); process.exitCode = 1;
  } finally { c.release(); await pool.end(); }
})();
