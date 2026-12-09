-- Opiniões dos clientes (moderadas) - mostradas na entrada do site.
create table if not exists public.site_reviews (
  id bigserial primary key,
  name text not null check (char_length(name) between 2 and 60),
  stand text check (stand is null or char_length(stand) <= 60),
  stars smallint not null check (stars between 1 and 5),
  body text not null check (char_length(body) between 5 and 600),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  ip_hash text,
  created_at timestamptz not null default now()
);
create index if not exists site_reviews_status_idx on public.site_reviews(status, created_at desc);
alter table public.site_reviews enable row level security;
revoke all on public.site_reviews from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexora') then
    execute 'alter table public.site_reviews owner to nexora';
    execute 'alter sequence public.site_reviews_id_seq owner to nexora';
  end if;
end $$;

-- ---------------------------------------------------------------- Admin: suspender / apagar contas
-- ---------------------------------------------------------------- Admin: registo de ações (quem fez o quê)
create table if not exists public.admin_audit (
  id bigserial primary key, ts timestamptz not null default now(), admin text, action text not null, detail text
);
alter table public.admin_audit enable row level security;
create or replace function public.admin_log(p_action text, p_detail text default null)
returns void language plpgsql security definer set search_path to 'public', 'auth', 'pg_catalog'
as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  insert into public.admin_audit(admin, action, detail)
  values ((select username from public.platform_admins where user_id = auth.uid()), left(p_action, 80), left(coalesce(p_detail, ''), 500));
end $$;
revoke all on function public.admin_log(text, text) from public, anon;
grant execute on function public.admin_log(text, text) to authenticated;

drop function if exists public.admin_accounts();
create or replace function public.admin_accounts()
returns table(stand_id uuid, name text, city text, owner_email text, users integer, created_at timestamptz, plan text, status text, paid_until date, partner_code text, discount_pct integer, listings integer, suspended boolean, phone text, last_seen timestamptz)
language sql stable security definer set search_path to 'public', 'auth'
as $$
  select s.id, s.name, s.city,
    (select u.email::text from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id order by p.created_at limit 1),
    (select count(*)::int from public.profiles p where p.stand_id = s.id),
    s.created_at, sb.plan, sb.status, sb.paid_until, sb.partner_code, sb.discount_pct,
    (select count(*)::int from public.listings l where l.stand_id = s.id),
    exists (select 1 from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id and u.banned_until > now()),
    s.phone,
    (select max(u.last_sign_in_at) from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id)
  from public.stands s left join public.subscriptions sb on sb.stand_id = s.id
  where public.is_platform_admin()
  order by s.created_at desc;
$$;

create or replace function public.admin_set_suspended(p_stand uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path to 'public', 'auth', 'pg_catalog'
as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  if exists (select 1 from public.profiles p join public.platform_admins a on a.user_id = p.id where p.stand_id = p_stand) then
    raise exception 'Contas de administração não podem ser suspensas';
  end if;
  update auth.users set banned_until = case when p_on then now() + interval '100 years' else null end
   where id in (select id from public.profiles where stand_id = p_stand);
  if p_on then
    update auth.refresh_tokens set revoked = true where not revoked and user_id in (select id from public.profiles where stand_id = p_stand);
  end if;
  perform public.admin_log(case when p_on then 'suspender-conta' else 'reativar-conta' end, (select name from public.stands where id = p_stand));
  return jsonb_build_object('ok', true, 'suspended', p_on);
end $$;

create or replace function public.admin_delete_stand(p_stand uuid)
returns jsonb language plpgsql security definer set search_path to 'public', 'auth', 'pg_catalog'
as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  if exists (select 1 from public.profiles p join public.platform_admins a on a.user_id = p.id where p.stand_id = p_stand) then
    raise exception 'Contas de administração não podem ser apagadas';
  end if;
  perform public.admin_log('apagar-conta', (select name from public.stands where id = p_stand));
  create temp table _du on commit drop as select id from public.profiles where stand_id = p_stand;
  delete from public.support_chats where stand_id = p_stand;
  delete from public.tickets where stand_id = p_stand or user_id in (select id from _du);
  delete from public.stands where id = p_stand;
  delete from auth.users where id in (select id from _du);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.admin_set_suspended(uuid, boolean), public.admin_delete_stand(uuid) from public, anon;
grant execute on function public.admin_accounts(), public.admin_set_suspended(uuid, boolean), public.admin_delete_stand(uuid) to authenticated;

-- ---------------------------------------------------------------- Admin: área financeira
create table if not exists public.fin_entries (
  id bigserial primary key,
  kind text not null check (kind in ('receita','despesa')),
  entry_date date not null default current_date,
  description text not null check (char_length(description) between 1 and 200),
  category text not null default 'Outras' check (char_length(category) between 1 and 60),
  party text check (party is null or char_length(party) <= 120),
  net numeric(12,2) not null check (net >= 0 and net < 100000000),
  vat_pct numeric(5,2) not null default 23 check (vat_pct between 0 and 100),
  gross numeric(12,2) generated always as (round(net * (1 + vat_pct / 100), 2)) stored,
  status text not null default 'pago' check (status in ('pago','pendente')),
  due_date date,
  paid_date date,
  method text check (method is null or char_length(method) <= 40),
  doc_ref text check (doc_ref is null or char_length(doc_ref) <= 60),
  notes text check (notes is null or char_length(notes) <= 500),
  source_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fin_entries_date_idx on public.fin_entries(entry_date desc);
alter table public.fin_entries enable row level security;
revoke all on public.fin_entries from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexora') then
    execute 'alter table public.fin_entries owner to nexora';
    execute 'alter sequence public.fin_entries_id_seq owner to nexora';
  end if;
end $$;

create or replace function public.admin_fin_list() returns jsonb
language plpgsql stable security definer set search_path to 'public', 'pg_catalog'
as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_agg(to_jsonb(e) order by e.entry_date desc, e.id desc) from public.fin_entries e), '[]'::jsonb);
end $$;

create or replace function public.admin_fin_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_catalog'
as $$
declare r public.fin_entries; i bigint := nullif(p->>'id','')::bigint;
        st text := coalesce(nullif(p->>'status',''),'pago'); pd date := nullif(p->>'paid_date','')::date;
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  if st = 'pago' and pd is null then pd := coalesce(nullif(p->>'entry_date','')::date, current_date); end if;
  if st = 'pendente' then pd := null; end if;
  if i is null then
    insert into public.fin_entries(kind, entry_date, description, category, party, net, vat_pct, status, due_date, paid_date, method, doc_ref, notes)
    values (p->>'kind', coalesce(nullif(p->>'entry_date','')::date, current_date), btrim(p->>'description'), coalesce(nullif(btrim(p->>'category'),''),'Outras'),
            nullif(btrim(p->>'party'),''), (p->>'net')::numeric, coalesce(nullif(p->>'vat_pct','')::numeric, 23), st,
            nullif(p->>'due_date','')::date, pd, nullif(btrim(p->>'method'),''), nullif(btrim(p->>'doc_ref'),''), nullif(btrim(p->>'notes'),''))
    returning * into r;
  else
    update public.fin_entries set kind = p->>'kind', entry_date = coalesce(nullif(p->>'entry_date','')::date, entry_date),
      description = btrim(p->>'description'), category = coalesce(nullif(btrim(p->>'category'),''),'Outras'), party = nullif(btrim(p->>'party'),''),
      net = (p->>'net')::numeric, vat_pct = coalesce(nullif(p->>'vat_pct','')::numeric, 23), status = st,
      due_date = nullif(p->>'due_date','')::date, paid_date = pd, method = nullif(btrim(p->>'method'),''),
      doc_ref = nullif(btrim(p->>'doc_ref'),''), notes = nullif(btrim(p->>'notes'),''), updated_at = now()
    where id = i returning * into r;
    if not found then raise exception 'Lançamento não encontrado'; end if;
  end if;
  return to_jsonb(r);
end $$;

create or replace function public.admin_fin_delete(p_id bigint) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_catalog'
as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  delete from public.fin_entries where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Importa para o mês indicado a receita (estimada em duodécimos, IVA 23% incluído no preço) das subscrições pagas ativas. Não duplica.
create or replace function public.admin_fin_import_subs(p_month date) returns jsonb
language plpgsql security definer set search_path to 'public', 'auth', 'pg_catalog'
as $$
declare m date := date_trunc('month', coalesce(p_month, current_date))::date; n int;
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  with ins as (
    insert into public.fin_entries(kind, entry_date, description, category, party, net, vat_pct, status, paid_date, method, source_key)
    select 'receita', m, 'Subscrição ' || sb.plan || ' (' || to_char(m,'MM/YYYY') || ')', 'Subscrições', s.name,
      round((case sb.plan when 'pro_mensal' then 19.9 when 'pro_trimestral' then 53.7/3 when 'pro_anual' then 179.0/12 else 0 end)
            * (100 - coalesce(sb.discount_pct,0)) / 100.0 / 1.23, 2),
      23, 'pago', m, 'Stripe', 'sub:' || s.id || ':' || to_char(m,'YYYY-MM')
    from public.subscriptions sb join public.stands s on s.id = sb.stand_id
    where sb.plan <> 'free' and sb.status = 'active' and not s.is_demo
    on conflict (source_key) do nothing returning 1)
  select count(*) into n from ins;
  return jsonb_build_object('ok', true, 'importadas', n);
end $$;

revoke all on function public.admin_fin_list(), public.admin_fin_save(jsonb), public.admin_fin_delete(bigint), public.admin_fin_import_subs(date) from public, anon;
grant execute on function public.admin_fin_list(), public.admin_fin_save(jsonb), public.admin_fin_delete(bigint), public.admin_fin_import_subs(date) to authenticated;

-- Limpeza única e idempotente: remove registos de teste com código malicioso (XSS) guardados nos dados dos stands.
do $$
declare r record; k text; nd jsonb; arr jsonb;
begin
  for r in select stand_id, data from public.stand_data where data::text ~* '(__xss|on(error|load)\s*=)' loop
    nd := r.data;
    for k in select jsonb_object_keys(r.data) loop
      if jsonb_typeof(r.data->k) = 'array' then
        select coalesce(jsonb_agg(e), '[]'::jsonb) into arr
          from jsonb_array_elements(r.data->k) e where e::text !~* '(__xss|on(error|load)\s*=)';
        nd := jsonb_set(nd, array[k], arr);
      end if;
    end loop;
    update public.stand_data set data = nd, rev = rev + 1, updated_at = now() where stand_id = r.stand_id;
  end loop;
end $$;

-- ---------------------------------------------------------------- códigos de ativação manuais
-- Modo "manual": o cliente cria a conta, a página pede um código e o código aparece só na página de
-- administração (codigos.html). Quando a conta é confirmada o código desaparece da lista.
create table if not exists public.pending_codes (
  email text primary key, code text not null, full_name text not null default '', stand_name text not null default '',
  created_at timestamptz not null default now(), expires_at timestamptz not null
);
alter table public.pending_codes enable row level security;
create or replace function public.admin_pending_codes()
returns jsonb language plpgsql security definer set search_path to 'public', 'auth', 'pg_catalog'
as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  delete from public.pending_codes where expires_at < now();
  return coalesce((select jsonb_agg(jsonb_build_object('email', email, 'code', code, 'full_name', full_name,
    'stand_name', stand_name, 'created_at', created_at, 'expires_at', expires_at) order by created_at desc) from public.pending_codes), '[]'::jsonb);
end $$;
revoke all on function public.admin_pending_codes() from public, anon;
grant execute on function public.admin_pending_codes() to authenticated;
-- migração única: passa a usar códigos manuais (pode voltar ao email com app_secrets CODE_MODE='email')
do $$ begin
  if not exists (select 1 from public.app_secrets where k = 'CODE_MODE') then
    insert into public.app_secrets(k, v) values ('CODE_MODE', 'manual') on conflict (k) do nothing;
    insert into public.app_secrets(k, v) values ('REQUIRE_EMAIL_CODE', '1') on conflict (k) do update set v = '1';
  end if;
end $$;

-- Acesso rápido por código de 8 dígitos (guardado só como hash)
create table if not exists public.quick_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code_hash text not null unique,
  created_at timestamptz not null default now()
);
alter table public.quick_codes enable row level security;

-- Contas Free sem atividade há mais de N dias (candidatas a limpeza)
create or replace function public.admin_inactive_free(p_days integer default 14)
returns table(stand_id uuid, name text, owner_email text, phone text, created_at timestamptz, last_seen timestamptz, listings integer)
language sql stable security definer set search_path to 'public', 'auth'
as $$
  select s.id, s.name,
    (select u.email::text from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id order by p.created_at limit 1),
    s.phone, s.created_at,
    (select max(u.last_sign_in_at) from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id),
    (select count(*)::int from public.listings l where l.stand_id = s.id)
  from public.stands s left join public.subscriptions sb on sb.stand_id = s.id
  where public.is_platform_admin() and not s.is_demo
    and coalesce(sb.plan, 'free') = 'free'
    and not exists (select 1 from public.profiles p join public.platform_admins a on a.user_id = p.id where p.stand_id = s.id)
    and greatest(s.created_at, coalesce((select max(u.last_sign_in_at) from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id), s.created_at)) < now() - make_interval(days => greatest(coalesce(p_days, 14), 1))
  order by 6 nulls first, 5;
$$;
revoke all on function public.admin_inactive_free(integer) from public, anon;
grant execute on function public.admin_inactive_free(integer) to authenticated;
