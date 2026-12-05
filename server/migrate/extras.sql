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
