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
drop function if exists public.admin_accounts();
create or replace function public.admin_accounts()
returns table(stand_id uuid, name text, city text, owner_email text, users integer, created_at timestamptz, plan text, status text, paid_until date, partner_code text, discount_pct integer, listings integer, suspended boolean)
language sql stable security definer set search_path to 'public', 'auth'
as $$
  select s.id, s.name, s.city,
    (select u.email::text from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id order by p.created_at limit 1),
    (select count(*)::int from public.profiles p where p.stand_id = s.id),
    s.created_at, sb.plan, sb.status, sb.paid_until, sb.partner_code, sb.discount_pct,
    (select count(*)::int from public.listings l where l.stand_id = s.id),
    exists (select 1 from public.profiles p join auth.users u on u.id = p.id where p.stand_id = s.id and u.banned_until > now())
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
  create temp table _du on commit drop as select id from public.profiles where stand_id = p_stand;
  delete from public.support_chats where stand_id = p_stand;
  delete from public.tickets where stand_id = p_stand or user_id in (select id from _du);
  delete from public.stands where id = p_stand;
  delete from auth.users where id in (select id from _du);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.admin_set_suspended(uuid, boolean), public.admin_delete_stand(uuid) from public, anon;
grant execute on function public.admin_accounts(), public.admin_set_suspended(uuid, boolean), public.admin_delete_stand(uuid) to authenticated;
