-- Nexora Auto Pro - esquema da base de dados própria (PostgreSQL 16)
-- Replica o esquema que estava no Supabase (tabelas, RLS, funções, triggers).
-- Executar como superutilizador, numa base de dados vazia.
\set ON_ERROR_STOP on


-- ---------------------------------------------------------------- papéis
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin noinherit; end if;
end $$;

-- ---------------------------------------------------------------- auth (mínimo, compatível com hashes bcrypt do Supabase)
create schema if not exists auth;
create schema if not exists private;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz
);
create unique index users_email_lower_uidx on auth.users (lower(email));

create table auth.refresh_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  revoked boolean not null default false
);
create index refresh_tokens_user_idx on auth.refresh_tokens(user_id);

create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub', '')::uuid $$;

create or replace function auth.role() returns text language sql stable as
$$ select coalesce((nullif(current_setting('request.jwt.claims', true), '')::jsonb)->>'role', 'anon') $$;

-- ---------------------------------------------------------------- tabelas
create table public.app_secrets (k text primary key, v text not null);
create table public.email_codes (
  email text primary key, code_hash text not null, expires_at timestamptz not null,
  attempts integer not null default 0, sent_at timestamptz not null default now(),
  sent_count integer not null default 1, window_start timestamptz not null default now()
);
create table public.rate_limits (k text not null, ts timestamptz not null default now());
create index rate_limits_k_ts on public.rate_limits (k, ts);

create table public.stands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text,
  phone text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  is_demo boolean not null default false,
  constraint stands_name_check check (char_length(name) >= 2 and char_length(name) <= 120),
  constraint stands_city_len check (city is null or char_length(city) <= 80),
  constraint stands_phone_len check (phone is null or char_length(phone) <= 30)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  stand_id uuid references public.stands(id) on delete set null,
  full_name text,
  role text not null default 'vendedor' check (role in ('admin','vendedor')),
  created_at timestamptz not null default now()
);

create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,30}$'),
  created_at timestamptz not null default now()
);

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  stand_id uuid not null references public.stands(id) on delete cascade,
  brand text not null,
  model text not null,
  version text,
  plate text,
  year integer check (year >= 1950 and year <= 2100),
  km integer check (km >= 0),
  fuel text,
  color text,
  price_cents integer not null default 0 check (price_cents >= 0),
  notes text check (char_length(notes) <= 300),
  created_at timestamptz not null default now(),
  vehicle_ref text
);
create index listings_stand_idx on public.listings (stand_id);
create unique index listings_stand_vehicle_uidx on public.listings (stand_id, vehicle_ref) where vehicle_ref is not null;

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  from_stand uuid not null references public.stands(id) on delete cascade,
  to_stand uuid not null references public.stands(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete set null,
  body text not null check (char_length(body) >= 1 and char_length(body) <= 1000),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check (from_stand <> to_stand)
);
create index messages_from_idx on public.messages (from_stand, created_at desc);
create index messages_to_idx on public.messages (to_stand, created_at desc);

create table public.partners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) >= 2 and char_length(name) <= 120),
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,20}$'),
  kind text not null default 'stand' check (kind in ('stand','grupo','associacao','fornecedor')),
  discount_pct integer not null default 10 check (discount_pct >= 0 and discount_pct <= 100),
  months integer not null default 12 check (months >= 1 and months <= 36),
  status text not null default 'ativa' check (status in ('ativa','pausada','terminada')),
  notes text check (char_length(notes) <= 500),
  created_at timestamptz not null default now()
);

create table public.stand_data (
  stand_id uuid primary key references public.stands(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  rev integer not null default 0,
  updated_at timestamptz not null default now()
);

create table public.subscriptions (
  stand_id uuid primary key references public.stands(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','pro_mensal','pro_trimestral','pro_anual')),
  status text not null default 'active' check (status in ('active','unpaid','cancelled')),
  paid_until date,
  partner_code text,
  discount_pct integer not null default 0 check (discount_pct >= 0 and discount_pct <= 100),
  notes text check (char_length(notes) <= 500),
  updated_at timestamptz not null default now(),
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_mode text check (stripe_mode is null or stripe_mode in ('subscription','payment'))
);
create index subscriptions_stripe_sub_idx on public.subscriptions(stripe_subscription_id) where stripe_subscription_id is not null;
create table public.stripe_events (id text primary key, type text not null, created_at timestamptz not null default now());

create table public.support_chats (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  name text not null check (char_length(name) >= 1 and char_length(name) <= 60),
  stand_id uuid references public.stands(id) on delete set null,
  source text not null default 'site' check (source in ('site','conta')),
  status text not null default 'aberto' check (status in ('aberto','fechado')),
  admin_unread integer not null default 0,
  last_msg_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.support_messages (
  id bigint generated always as identity primary key,
  chat_id uuid not null references public.support_chats(id) on delete cascade,
  sender text not null check (sender in ('cliente','suporte')),
  body text not null check (char_length(body) >= 1 and char_length(body) <= 1000),
  created_at timestamptz not null default now()
);
create index support_messages_chat_id_id_idx on public.support_messages (chat_id, id);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  stand_id uuid references public.stands(id) on delete set null,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  subject text not null check (char_length(subject) >= 3 and char_length(subject) <= 140),
  body text not null check (char_length(body) >= 1 and char_length(body) <= 2000),
  priority text not null default 'normal' check (priority in ('baixa','normal','alta')),
  status text not null default 'aberto' check (status in ('aberto','em_curso','fechado')),
  admin_reply text check (char_length(admin_reply) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.valuation_leads (
  id uuid primary key default gen_random_uuid(),
  plate text not null, brand text not null, model text not null,
  year integer, km integer, fuel text, cond text, low_eur integer, high_eur integer,
  customer_name text, customer_phone text, customer_email text,
  consent boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- funções
create or replace function private.my_stand_id() returns uuid language sql stable security definer set search_path to ''
as $$ select stand_id from public.profiles where id = (select auth.uid()) $$;

create or replace function private.handle_new_user() returns trigger language plpgsql security definer set search_path to ''
as $$
declare
  new_stand uuid;
  sname text := left(coalesce(nullif(trim(new.raw_user_meta_data->>'stand_name'), ''), 'Novo stand'), 120);
begin
  if char_length(sname) < 2 then sname := 'Novo stand'; end if;
  insert into public.stands (name, created_by) values (sname, new.id) returning id into new_stand;
  insert into public.profiles (id, stand_id, full_name, role)
  values (new.id, new_stand, left(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 120), 'admin');
  return new;
end;
$$;

create or replace function public.is_platform_admin() returns boolean language sql stable security definer set search_path to 'public'
as $$ select exists (select 1 from public.platform_admins where user_id = auth.uid()); $$;

create or replace function public.subs_autocreate() returns trigger language plpgsql security definer set search_path to 'public'
as $$ begin insert into public.subscriptions(stand_id) values (new.id) on conflict do nothing; return new; end $$;

create or replace function public.support_msg_after() returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  update public.support_chats set last_msg_at = now(),
    admin_unread = case when new.sender='cliente' then admin_unread+1 else 0 end,
    status = case when new.sender='cliente' then 'aberto' else status end
  where id = new.chat_id;
  return new;
end $$;

-- Aviso por WhatsApp: em vez de pg_net, emite um NOTIFY que o serviço Node escuta.
create or replace function public.notify_whatsapp() returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare nm text;
begin
  if new.sender <> 'cliente' then return new; end if;
  select name into nm from public.support_chats where id = new.chat_id;
  perform pg_notify('nexora_chat', json_build_object('name', nm, 'body', left(new.body, 300))::text);
  return new;
exception when others then
  return new;
end $$;

create or replace function public.public_stats() returns json language sql stable security definer set search_path to ''
as $$ select json_build_object('stands',(select count(*) from public.stands where not is_demo)) $$;

create or replace function public.admin_accounts()
returns table(stand_id uuid, name text, city text, owner_email text, users integer, created_at timestamptz, plan text, status text, paid_until date, partner_code text, discount_pct integer, listings integer)
language sql stable security definer set search_path to 'public', 'auth'
as $$
  select s.id, s.name, s.city,
    (select u.email::text from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id order by p.created_at limit 1),
    (select count(*)::int from public.profiles p where p.stand_id = s.id),
    s.created_at, sb.plan, sb.status, sb.paid_until, sb.partner_code, sb.discount_pct,
    (select count(*)::int from public.listings l where l.stand_id = s.id)
  from public.stands s left join public.subscriptions sb on sb.stand_id = s.id
  where public.is_platform_admin()
  order by s.created_at desc;
$$;

create or replace function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_catalog'
as $$
declare r jsonb;
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  select jsonb_build_object(
    'stands',(select count(*) from public.stands),'users',(select count(*) from public.profiles),
    'free',(select count(*) from public.subscriptions where plan='free'),
    'paid',(select count(*) from public.subscriptions where plan<>'free' and status='active'),
    'unpaid',(select count(*) from public.subscriptions where plan<>'free' and status='unpaid'),
    'cancelled',(select count(*) from public.subscriptions where status='cancelled'),
    'listings',(select count(*) from public.listings),'leads',(select count(*) from public.valuation_leads),
    'messages',(select count(*) from public.messages),
    'tickets_open',(select count(*) from public.tickets where status<>'fechado'),
    'mrr_eur',(select coalesce(sum(case plan when 'pro_mensal' then 19.9 when 'pro_trimestral' then 53.7/3 when 'pro_anual' then 179.0/12 else 0 end*(100-discount_pct)/100.0),0) from public.subscriptions where plan<>'free' and status='active'),
    'db_bytes',pg_database_size(current_database()),'db_limit_bytes',524288000,
    'connections',(select count(*) from pg_stat_activity where datname=current_database()),
    'active_queries',(select count(*) from pg_stat_activity where datname=current_database() and state='active'),
    'tables',(select coalesce(jsonb_agg(jsonb_build_object('name',c.relname,'bytes',pg_total_relation_size(c.oid)) order by pg_total_relation_size(c.oid) desc),'[]'::jsonb) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r')
  ) into r; return r; end $$;

create or replace function public.chat_fetch(p_token uuid, p_after bigint default 0) returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare c public.support_chats;
begin
  select * into c from public.support_chats where token = p_token;
  if not found then return jsonb_build_object('status','invalido','messages','[]'::jsonb); end if;
  return jsonb_build_object('status', c.status, 'messages',
    (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'sender',m.sender,'body',m.body,'at',m.created_at) order by m.id),'[]'::jsonb)
     from public.support_messages m where m.chat_id = c.id and m.id > p_after));
end $$;

create or replace function public.chat_send(p_token uuid, p_body text) returns void language plpgsql security definer set search_path to 'public'
as $$
declare c public.support_chats;
begin
  select * into c from public.support_chats where token = p_token;
  if not found then raise exception 'chat não encontrado'; end if;
  if char_length(btrim(coalesce(p_body,''))) < 1 then raise exception 'mensagem vazia'; end if;
  if (select count(*) from public.support_messages where chat_id = c.id and sender='cliente' and created_at > now() - interval '1 minute') >= 12 then raise exception 'abrande um pouco'; end if;
  insert into public.support_messages(chat_id, sender, body) values (c.id, 'cliente', left(btrim(p_body),1000));
end $$;

create or replace function public.chat_start(p_name text, p_body text, p_source text default 'site') returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare c public.support_chats; sid uuid;
begin
  if char_length(btrim(coalesce(p_name,''))) < 1 or char_length(btrim(coalesce(p_body,''))) < 1 then raise exception 'dados em falta'; end if;
  if (select count(*) from public.support_chats where created_at > now() - interval '10 minutes') >= 40 then raise exception 'demasiados pedidos, tente mais tarde'; end if;
  if auth.uid() is not null then select stand_id into sid from public.profiles where id = auth.uid(); end if;
  insert into public.support_chats(name, stand_id, source) values (left(btrim(p_name),60), sid, case when p_source='conta' then 'conta' else 'site' end) returning * into c;
  insert into public.support_messages(chat_id, sender, body) values (c.id, 'cliente', left(btrim(p_body),1000));
  return jsonb_build_object('token', c.token);
end $$;

create or replace function public.delete_my_account() returns jsonb language plpgsql security definer set search_path to 'public', 'auth'
as $$
declare uid uuid:=auth.uid(); sid uuid; owner uuid;
begin
  if uid is null then raise exception 'Sessão inválida'; end if;
  if exists(select 1 from platform_admins where user_id=uid) then raise exception 'Contas de administração não podem ser eliminadas aqui'; end if;
  select stand_id into sid from profiles where id=uid;
  if sid is not null then
    select created_by into owner from stands where id=sid;
    if owner is not null and owner<>uid then raise exception 'Só o titular da conta pode eliminar o stand'; end if;
    delete from support_chats where stand_id=sid;
    delete from tickets where stand_id=sid;
    delete from auth.users where id in (select id from profiles where stand_id=sid and id<>uid);
    delete from stands where id=sid;
  end if;
  delete from tickets where user_id=uid;
  delete from auth.users where id=uid;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.submit_valuation_lead(p_plate text, p_brand text, p_model text, p_year integer, p_km integer, p_fuel text, p_cond text, p_low integer, p_high integer, p_name text, p_phone text, p_email text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare v_phone text := regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g');
begin
  if p_consent is not true then return jsonb_build_object('ok',false,'error','consent'); end if;
  if coalesce(char_length(p_plate),0) not between 4 and 12 or coalesce(char_length(p_brand),0) not between 1 and 40
     or coalesce(char_length(p_model),0) not between 1 and 60 or coalesce(char_length(p_name),0) not between 2 and 80
     or char_length(v_phone) not between 9 and 16 or coalesce(char_length(p_email),0) > 120
     or p_year not between 1950 and extract(year from now())::int + 1 or p_km not between 0 and 2000000
     or p_low < 0 or p_high < p_low or p_high > 5000000 then
    return jsonb_build_object('ok',false,'error','invalid');
  end if;
  if (select count(*) from valuation_leads where customer_phone = v_phone and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from valuation_leads where created_at > now() - interval '1 hour') >= 300 then
    return jsonb_build_object('ok',false,'error','rate_limit');
  end if;
  insert into valuation_leads(plate,brand,model,year,km,fuel,cond,low_eur,high_eur,customer_name,customer_phone,customer_email,consent)
  values (upper(trim(p_plate)),trim(p_brand),trim(p_model),p_year,p_km,left(coalesce(p_fuel,''),20),left(coalesce(p_cond,''),20),p_low,p_high,trim(p_name),v_phone,nullif(trim(coalesce(p_email,'')),''),true);
  return jsonb_build_object('ok',true);
end $$;

-- ---------------------------------------------------------------- triggers
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();
create trigger trg_subs_autocreate after insert on public.stands for each row execute function public.subs_autocreate();
create trigger trg_notify_whatsapp after insert on public.support_messages for each row execute function public.notify_whatsapp();
create trigger trg_support_msg_after after insert on public.support_messages for each row execute function public.support_msg_after();

-- ---------------------------------------------------------------- RLS
alter table public.app_secrets enable row level security;
alter table public.email_codes enable row level security;
alter table public.rate_limits enable row level security;
alter table public.stands enable row level security;
alter table public.profiles enable row level security;
alter table public.platform_admins enable row level security;
alter table public.listings enable row level security;
alter table public.messages enable row level security;
alter table public.partners enable row level security;
alter table public.stand_data enable row level security;
alter table public.subscriptions enable row level security;
alter table public.support_chats enable row level security;
alter table public.support_messages enable row level security;
alter table public.tickets enable row level security;
alter table public.stripe_events enable row level security;
alter table public.valuation_leads enable row level security;

create policy listings_delete on public.listings for delete to authenticated using (stand_id = (select private.my_stand_id()));
create policy listings_insert on public.listings for insert to authenticated with check (stand_id = (select private.my_stand_id()));
create policy listings_select on public.listings for select to authenticated using (true);
create policy listings_update on public.listings for update to authenticated using (stand_id = (select private.my_stand_id())) with check (stand_id = (select private.my_stand_id()));
create policy messages_insert on public.messages for insert to authenticated with check (from_stand = private.my_stand_id());
create policy messages_mark_read on public.messages for update to authenticated using (to_stand = private.my_stand_id()) with check (to_stand = private.my_stand_id());
create policy messages_select on public.messages for select to authenticated using (from_stand = private.my_stand_id() or to_stand = private.my_stand_id());
create policy partners_admin_all on public.partners for all to authenticated using (is_platform_admin()) with check (is_platform_admin());
create policy admins_self_read on public.platform_admins for select to authenticated using (user_id = auth.uid());
create policy profiles_select on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()) and not (stand_id is distinct from (select private.my_stand_id())));
create policy stand_data_insert on public.stand_data for insert to authenticated with check (stand_id = private.my_stand_id());
create policy stand_data_select on public.stand_data for select to authenticated using (stand_id = private.my_stand_id());
create policy stand_data_update on public.stand_data for update to authenticated using (stand_id = private.my_stand_id()) with check (stand_id = private.my_stand_id());
create policy stands_select on public.stands for select to authenticated using (true);
create policy stands_update on public.stands for update to authenticated using (id = (select private.my_stand_id())) with check (id = (select private.my_stand_id()));
create policy subs_admin_all on public.subscriptions for all to authenticated using (is_platform_admin()) with check (is_platform_admin());
create policy subs_own_read on public.subscriptions for select to authenticated using (stand_id in (select stand_id from public.profiles where id = auth.uid()));
create policy chats_admin_all on public.support_chats for all to authenticated using (is_platform_admin()) with check (is_platform_admin());
create policy msgs_admin_all on public.support_messages for all to authenticated using (is_platform_admin()) with check (is_platform_admin());
create policy tickets_admin_all on public.tickets for all to authenticated using (is_platform_admin()) with check (is_platform_admin());
create policy tickets_own_insert on public.tickets for insert to authenticated with check (user_id = auth.uid() and stand_id in (select stand_id from public.profiles where id = auth.uid()) and status = 'aberto' and admin_reply is null);
create policy tickets_own_read on public.tickets for select to authenticated using (stand_id in (select stand_id from public.profiles where id = auth.uid()));
create policy leads_select on public.valuation_leads for select to authenticated using (is_platform_admin() or exists (select 1 from public.subscriptions s join public.profiles p on p.stand_id = s.stand_id where p.id = auth.uid() and s.plan <> 'free' and s.status in ('active','paid')));

-- ---------------------------------------------------------------- permissões
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public;
revoke all on all functions in schema private from public;
revoke all on schema auth from public;

grant usage on schema public, private, auth to anon, authenticated;
grant execute on function auth.uid(), auth.role() to anon, authenticated;
grant execute on function private.my_stand_id() to anon, authenticated;

grant select, insert, update, delete on public.listings, public.messages, public.partners, public.platform_admins,
  public.stand_data, public.subscriptions, public.support_chats, public.support_messages, public.tickets, public.valuation_leads to authenticated;
grant select on public.profiles, public.stands to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant update (name, city, phone) on public.stands to authenticated;

grant execute on function public.chat_fetch(uuid, bigint), public.chat_send(uuid, text), public.chat_start(text, text, text),
  public.public_stats(), public.submit_valuation_lead(text,text,text,integer,integer,text,text,integer,integer,text,text,text,boolean)
  to anon, authenticated;
grant execute on function public.admin_accounts(), public.admin_overview(), public.delete_my_account(), public.is_platform_admin() to authenticated;
-- is_platform_admin e my_stand_id são chamadas dentro de políticas RLS
grant execute on function public.is_platform_admin() to anon;

-- o utilizador do serviço (dono da base) tem de poder assumir os papéis anon/authenticated
grant anon to current_user;
grant authenticated to current_user;
