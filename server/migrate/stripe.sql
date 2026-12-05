-- Stripe: ligação da subscrição do stand ao Stripe + registo de eventos já processados (idempotente).
alter table public.subscriptions add column if not exists stripe_customer_id text;
alter table public.subscriptions add column if not exists stripe_subscription_id text;
alter table public.subscriptions add column if not exists stripe_mode text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_stripe_mode_chk') then
    alter table public.subscriptions add constraint subscriptions_stripe_mode_chk check (stripe_mode is null or stripe_mode in ('subscription','payment'));
  end if;
end $$;
create index if not exists subscriptions_stripe_sub_idx on public.subscriptions(stripe_subscription_id) where stripe_subscription_id is not null;
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  created_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexora') then execute 'alter table public.stripe_events owner to nexora'; end if;
end $$;
