-- Nexora: área pública de carros (estilo Standvirtual). Idempotente.
alter table public.listings add column if not exists is_public boolean not null default false;
alter table public.listings add column if not exists description text;
alter table public.listings add column if not exists public_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'listings_description_len') then
    alter table public.listings add constraint listings_description_len check (description is null or char_length(description) <= 1200);
  end if;
end $$;
create index if not exists listings_public_idx on public.listings (is_public, public_at desc) where is_public;

create table if not exists public.listing_photos (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  stand_id uuid not null references public.stands(id) on delete cascade,
  file text not null unique,
  ord integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists listing_photos_listing_idx on public.listing_photos (listing_id, ord);

create table if not exists public.public_contacts (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.listings(id) on delete set null,
  stand_id uuid not null references public.stands(id) on delete cascade,
  vehicle text,
  name text not null,
  email text,
  phone text,
  message text not null,
  ip_hash text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists public_contacts_stand_idx on public.public_contacts (stand_id, created_at desc);

create table if not exists public.public_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.listings(id) on delete cascade,
  reason text not null,
  ip_hash text,
  created_at timestamptz not null default now()
);

alter table public.listing_photos enable row level security;
alter table public.public_contacts enable row level security;
alter table public.public_reports enable row level security;

drop policy if exists listing_photos_select on public.listing_photos;
create policy listing_photos_select on public.listing_photos for select to authenticated using (stand_id = (select private.my_stand_id()));
drop policy if exists public_contacts_select on public.public_contacts;
create policy public_contacts_select on public.public_contacts for select to authenticated using (stand_id = (select private.my_stand_id()));
drop policy if exists public_contacts_update on public.public_contacts;
create policy public_contacts_update on public.public_contacts for update to authenticated using (stand_id = (select private.my_stand_id())) with check (stand_id = (select private.my_stand_id()));
drop policy if exists public_contacts_delete on public.public_contacts;
create policy public_contacts_delete on public.public_contacts for delete to authenticated using (stand_id = (select private.my_stand_id()));
drop policy if exists public_reports_admin on public.public_reports;
create policy public_reports_admin on public.public_reports for select to authenticated using (public.is_platform_admin());

grant select on public.listing_photos to authenticated;
grant select, delete on public.public_contacts to authenticated;
grant update (read_at) on public.public_contacts to authenticated;
grant select on public.public_reports to authenticated;

create or replace function private.listing_public_at() returns trigger language plpgsql as $$
begin
  if new.is_public and (tg_op = 'INSERT' or not coalesce(old.is_public, false) or new.public_at is null) then new.public_at := now(); end if;
  if not new.is_public then new.public_at := null; end if;
  return new;
end $$;
drop trigger if exists listing_public_at on public.listings;
create trigger listing_public_at before insert or update on public.listings for each row execute function private.listing_public_at();
