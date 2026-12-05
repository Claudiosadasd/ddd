'use strict';
// Camada REST compatível com o subconjunto de PostgREST usado pelo site:
// filtros (eq, neq, gt, gte, lt, lte, like, ilike, is, in, not.), select com embeds (FK), order, limit, offset,
// POST/PATCH/DELETE com Prefer: return=minimal|representation, upsert (on_conflict) e /rpc/<função>.
// Cada pedido corre numa transação com SET LOCAL ROLE (anon|authenticated) para a RLS aplicar-se.

const q = (id) => '"' + String(id).replace(/"/g, '""') + '"';

class HttpErr extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details || null; }
}

async function loadCatalog(pool) {
  const cols = await pool.query(`
    select c.relname t, a.attname col, format_type(a.atttypid, a.atttypmod) typ, a.attidentity ident, a.attgenerated gen
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') and a.attnum > 0 and not a.attisdropped`);
  const tables = {};
  for (const r of cols.rows) {
    (tables[r.t] = tables[r.t] || { cols: {} }).cols[r.col] = { typ: r.typ, ident: r.ident, gen: r.gen };
  }
  const fk = await pool.query(`
    select con.conname name, sc.relname src, tc.relname tgt,
      (select array_agg(a.attname::text order by k.ord) from unnest(con.conkey) with ordinality k(n, ord) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.n) scols,
      (select array_agg(a.attname::text order by k.ord) from unnest(con.confkey) with ordinality k(n, ord) join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.n) tcols
    from pg_constraint con join pg_class sc on sc.oid = con.conrelid join pg_class tc on tc.oid = con.confrelid
    where con.contype = 'f' and sc.relnamespace = 'public'::regnamespace and tc.relnamespace = 'public'::regnamespace`);
  const fns = await pool.query(`
    select p.proname name, p.proretset retset, format_type(p.prorettype, null) ret,
      coalesce(p.proargnames, '{}') names,
      coalesce((select array_agg(format_type(t, null) order by o) from unnest(p.proargtypes::oid[]) with ordinality u(t, o)), '{}') types,
      p.pronargdefaults ndef, p.pronargs nargs
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`);
  const functions = {};
  for (const f of fns.rows) functions[f.name] = f;
  return { tables, fks: fk.rows, functions };
}

// ------------------------------------------------------------------ select
function splitTop(s, sep) {
  const out = []; let d = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') d++;
    if (ch === ')') d--;
    if (ch === sep && d === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim() !== '') out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x !== '');
}

function parseSelect(str) {
  if (!str) return [{ star: true }];
  return splitTop(str, ',').map((it) => {
    if (it === '*') return { star: true };
    let alias = null, rest = it;
    const m = it.match(/^([A-Za-z_][A-Za-z0-9_]*):(.*)$/);
    if (m) { alias = m[1]; rest = m[2]; }
    const e = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:!([A-Za-z_][A-Za-z0-9_]*))?\((.*)\)$/s);
    if (e) return { embed: e[1], hint: e[2] || null, alias: alias || e[1], items: parseSelect(e[3] === '' ? '*' : e[3]) };
    const c = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:::[A-Za-z0-9_ ]+)?$/);
    if (!c) throw new HttpErr(400, 'PGRST100', 'select inválido: ' + it);
    return { col: c[1], alias: alias || c[1] };
  });
}

function findRel(cat, src, tgt, hint) {
  const out = [];
  for (const f of cat.fks) {
    if (f.src === src && f.tgt === tgt && (!hint || hint === f.name || f.scols.includes(hint))) out.push({ kind: 'one', fk: f });
    if (f.src === tgt && f.tgt === src && (!hint || hint === f.name || f.scols.includes(hint))) out.push({ kind: 'many', fk: f });
  }
  if (!out.length) throw new HttpErr(400, 'PGRST200', `Não existe relação entre '${src}' e '${tgt}'`);
  return out[0];
}

// gera a lista de colunas SQL para uma tabela com alias de relação `rel`
function buildSelectList(cat, table, rel, items, depth) {
  const t = cat.tables[table];
  const parts = [];
  for (const it of items) {
    if (it.star) { parts.push(`${rel}.*`); continue; }
    if (it.col) {
      if (!t.cols[it.col]) throw new HttpErr(400, '42703', `coluna '${it.col}' não existe em '${table}'`);
      parts.push(`${rel}.${q(it.col)}${it.alias !== it.col ? ' as ' + q(it.alias) : ''}`);
      continue;
    }
    if (!cat.tables[it.embed]) throw new HttpErr(400, 'PGRST200', `tabela '${it.embed}' desconhecida`);
    if (depth > 3) throw new HttpErr(400, 'PGRST100', 'embeds demasiado profundos');
    const r = findRel(cat, table, it.embed, it.hint);
    const ea = 'e' + depth + '_' + parts.length;
    const inner = buildSelectList(cat, it.embed, ea, it.items, depth + 1);
    const join = r.fk.scols.map((c, i) => r.kind === 'one'
      ? `${ea}.${q(r.fk.tcols[i])} = ${rel}.${q(c)}`
      : `${ea}.${q(c)} = ${rel}.${q(r.fk.tcols[i])}`).join(' and ');
    if (r.kind === 'one') parts.push(`(select to_jsonb(x) from (select ${inner} from public.${q(it.embed)} ${ea} where ${join}) x) as ${q(it.alias)}`);
    else parts.push(`(select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (select ${inner} from public.${q(it.embed)} ${ea} where ${join}) x) as ${q(it.alias)}`);
  }
  return parts.join(', ');
}

// ------------------------------------------------------------------ filtros
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' };
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'apikey']);

function buildWhere(cat, table, rel, params, args) {
  const t = cat.tables[table];
  const conds = [];
  for (const [k, v] of params) {
    if (RESERVED.has(k)) continue;
    if (k === 'or' || k === 'and') throw new HttpErr(400, 'PGRST100', `Filtro '${k}' não suportado`);
    if (!t.cols[k]) throw new HttpErr(400, '42703', `coluna '${k}' não existe em '${table}'`);
    let op = v, neg = false;
    if (op.startsWith('not.')) { neg = true; op = op.slice(4); }
    const dot = op.indexOf('.');
    if (dot < 0) throw new HttpErr(400, 'PGRST100', `filtro inválido para '${k}'`);
    const name = op.slice(0, dot), val = op.slice(dot + 1);
    const col = `${rel}.${q(k)}`, typ = t.cols[k].typ;
    let c;
    if (name === 'is') {
      const lv = val.toLowerCase();
      if (lv === 'null') c = `${col} is null`;
      else if (lv === 'true') c = `${col} is true`;
      else if (lv === 'false') c = `${col} is false`;
      else throw new HttpErr(400, 'PGRST100', 'is: valor inválido');
    } else if (name === 'in') {
      const m = val.match(/^\((.*)\)$/s);
      if (!m) throw new HttpErr(400, 'PGRST100', 'in: formato inválido');
      const list = m[1] === '' ? [] : splitTop(m[1], ',').map((s) => s.replace(/^"(.*)"$/, '$1'));
      args.push(list); c = `${col} = any($${args.length}::${typ}[])`;
    } else if (OPS[name]) {
      args.push(name === 'like' || name === 'ilike' ? val.replace(/\*/g, '%') : val);
      c = `${col} ${OPS[name]} $${args.length}::${typ === 'text' || /^(character|varchar)/.test(typ) || name.includes('like') ? 'text' : typ}`;
    } else throw new HttpErr(400, 'PGRST100', `operador '${name}' não suportado`);
    conds.push(neg ? `not (${c})` : c);
  }
  return conds.length ? ' where ' + conds.join(' and ') : '';
}

function buildOrder(cat, table, rel, order) {
  if (!order) return '';
  const t = cat.tables[table];
  const parts = splitTop(order, ',').map((p) => {
    const [col, ...mods] = p.split('.');
    if (!t.cols[col]) throw new HttpErr(400, '42703', `coluna '${col}' não existe em '${table}'`);
    let s = `${rel}.${q(col)}`;
    for (const m of mods) {
      if (m === 'asc') s += ' asc'; else if (m === 'desc') s += ' desc';
      else if (m === 'nullsfirst') s += ' nulls first'; else if (m === 'nullslast') s += ' nulls last';
      else throw new HttpErr(400, 'PGRST100', 'order inválido');
    }
    return s;
  });
  return ' order by ' + parts.join(', ');
}

function intParam(v, name) {
  if (v == null || v === '') return null;
  if (!/^\d{1,9}$/.test(v)) throw new HttpErr(400, 'PGRST100', `${name} inválido`);
  return parseInt(v, 10);
}

function parsePrefer(h) {
  const o = {};
  String(h || '').split(',').forEach((p) => { const [k, v] = p.split('=').map((s) => s.trim()); if (k) o[k] = v === undefined ? true : v; });
  return o;
}

function mapPgError(e, role) {
  if (e instanceof HttpErr) return { status: e.status, body: { code: e.code, message: e.message, details: e.details, hint: null } };
  const code = e.code || '';
  let status = 400;
  if (code === '42501') status = role === 'anon' ? 401 : 403;
  else if (code === '23505') status = 409;
  else if (code === '23503') status = 409;
  else if (code === '57014') status = 408;
  else if (code === '42P01' || code === '42883') status = 404;
  return { status, body: { code, message: e.message, details: e.detail || null, hint: e.hint || null } };
}

// ------------------------------------------------------------------ execução
async function withRole(pool, auth, fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`set local role ${auth.role === 'authenticated' ? 'authenticated' : 'anon'}`);
    await client.query("set local statement_timeout = '10s'");
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(auth.claims)]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    try { await client.query('rollback'); } catch (_) {}
    throw e;
  } finally { client.release(); }
}

async function handleTable(pool, cat, ctx) {
  const { method, table, params, body, prefer, auth } = ctx;
  const t = cat.tables[table];
  if (!t) throw new HttpErr(404, '42P01', `Tabela '${table}' não existe`);
  const items = parseSelect(params.get('select'));
  const wantRows = prefer.return === 'representation';

  return withRole(pool, auth, async (c) => {
    if (method === 'GET' || method === 'HEAD') {
      const args = [];
      const list = buildSelectList(cat, table, 'r', items, 0);
      const where = buildWhere(cat, table, 'r', params, args);
      const order = buildOrder(cat, table, 'r', params.get('order'));
      const lim = intParam(params.get('limit'), 'limit'), off = intParam(params.get('offset'), 'offset');
      const sql = `select coalesce(json_agg(z), '[]'::json) as j from (select ${list} from public.${q(table)} r${where}${order}${lim != null ? ' limit ' + lim : ''}${off != null ? ' offset ' + off : ''}) z`;
      const r = await c.query(sql, args);
      return { status: 200, json: r.rows[0].j };
    }

    if (method === 'POST') {
      let rows = Array.isArray(body) ? body : [body];
      if (!rows.length || rows.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) throw new HttpErr(400, 'PGRST102', 'Corpo inválido');
      const colset = new Set();
      rows.forEach((x) => Object.keys(x).forEach((k) => { if (!t.cols[k]) throw new HttpErr(400, 'PGRST204', `Coluna '${k}' não existe em '${table}'`); colset.add(k); }));
      const cols = [...colset];
      const args = [];
      const values = rows.map((x) => '(' + (cols.length ? cols.map((k) => {
        const v = x[k];
        if (v === undefined) return 'default';
        args.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
        return `$${args.length}::${t.cols[k].typ}`;
      }).join(', ') : '') + ')').join(', ');
      let sql = cols.length
        ? `insert into public.${q(table)} (${cols.map(q).join(', ')}) ${cols.some((k) => t.cols[k].ident === 'a') ? 'overriding system value ' : ''}values ${values}`
        : `insert into public.${q(table)} default values`;
      const oc = params.get('on_conflict');
      if (oc || prefer.resolution) {
        const ocols = (oc ? oc.split(',') : []).map((s) => s.trim()).filter(Boolean);
        ocols.forEach((k) => { if (!t.cols[k]) throw new HttpErr(400, 'PGRST204', `Coluna '${k}' inexistente`); });
        const target = ocols.length ? `(${ocols.map(q).join(', ')})` : '';
        if (prefer.resolution === 'ignore-duplicates') sql += ` on conflict ${target} do nothing`;
        else if (prefer.resolution === 'merge-duplicates') {
          if (!ocols.length) throw new HttpErr(400, 'PGRST100', 'merge-duplicates requer on_conflict');
          const up = cols.filter((k) => !ocols.includes(k));
          sql += up.length ? ` on conflict ${target} do update set ${up.map((k) => `${q(k)} = excluded.${q(k)}`).join(', ')}` : ` on conflict ${target} do nothing`;
        }
      }
      if (wantRows) {
        const list = buildSelectList(cat, table, 'r', items, 0);
        const r = await c.query(`with ins as (${sql} returning *) select coalesce(json_agg(z), '[]'::json) as j from (select ${list} from ins r) z`, args);
        return { status: 201, json: r.rows[0].j };
      }
      await c.query(sql, args);
      return { status: 201, json: null };
    }

    if (method === 'PATCH') {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpErr(400, 'PGRST102', 'Corpo inválido');
      const cols = Object.keys(body);
      if (!cols.length) throw new HttpErr(400, 'PGRST102', 'Corpo vazio');
      cols.forEach((k) => { if (!t.cols[k]) throw new HttpErr(400, 'PGRST204', `Coluna '${k}' não existe em '${table}'`); });
      const args = [];
      const sets = cols.map((k) => { const v = body[k]; args.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v); return `${q(k)} = $${args.length}::${t.cols[k].typ}`; });
      const where = buildWhere(cat, table, 'r', params, args);
      const sql = `update public.${q(table)} r set ${sets.join(', ')}${where}`;
      if (wantRows) {
        const list = buildSelectList(cat, table, 'r', items, 0);
        const r = await c.query(`with up as (${sql} returning r.*) select coalesce(json_agg(z), '[]'::json) as j from (select ${list} from up r) z`, args);
        return { status: 200, json: r.rows[0].j };
      }
      await c.query(sql, args);
      return { status: 204, json: null };
    }

    if (method === 'DELETE') {
      const args = [];
      const where = buildWhere(cat, table, 'r', params, args);
      const sql = `delete from public.${q(table)} r${where}`;
      if (wantRows) {
        const list = buildSelectList(cat, table, 'r', items, 0);
        const r = await c.query(`with del as (${sql} returning r.*) select coalesce(json_agg(z), '[]'::json) as j from (select ${list} from del r) z`, args);
        return { status: 200, json: r.rows[0].j };
      }
      await c.query(sql, args);
      return { status: 204, json: null };
    }
    throw new HttpErr(405, 'PGRST117', 'Método não suportado');
  });
}

async function handleRpc(pool, cat, ctx) {
  const { name, body, auth, method, params } = ctx;
  const f = cat.functions[name];
  if (!f) throw new HttpErr(404, '42883', `Função '${name}' não existe`);
  let input = {};
  if (method === 'GET') { for (const [k, v] of params) input[k] = v; }
  else if (body && typeof body === 'object' && !Array.isArray(body)) input = body;
  const names = (f.names || []).slice(0, f.nargs);
  for (const k of Object.keys(input)) if (!names.includes(k)) throw new HttpErr(404, 'PGRST202', `Argumento '${k}' desconhecido em ${name}()`);
  const args = []; const named = [];
  names.forEach((n, i) => {
    if (input[n] === undefined) return;
    const v = input[n];
    args.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
    named.push(`${q(n)} => $${args.length}::${f.types[i]}`);
  });
  return withRole(pool, auth, async (c) => {
    const call = `public.${q(name)}(${named.join(', ')})`;
    if (f.retset) {
      const r = await c.query(`select coalesce(json_agg(z), '[]'::json) as j from ${call} z`, args);
      return { status: 200, json: r.rows[0].j };
    }
    if (f.ret === 'void') { await c.query(`select ${call}`, args); return { status: 204, json: null }; }
    const r = await c.query(`select to_jsonb(${call}) as j`, args);
    return { status: 200, json: r.rows[0].j };
  });
}

module.exports = { loadCatalog, handleTable, handleRpc, mapPgError, HttpErr, parsePrefer, parseSelect };
