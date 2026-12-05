-- Krishi Shop cloud schema (v1 sync store).
-- Every device keeps the full shop data locally (IndexedDB). The cloud keeps
-- one row per local record, so sync is: push changed rows, pull rows changed
-- since the last pull. Each shop's rows are isolated with row-level security.

create table public.shops (
  id text primary key,
  name text not null,
  owner_id uuid not null references auth.users (id) on delete restrict,
  plan text not null default 'trial',
  active boolean not null default true,
  trial_ends_at timestamptz not null default (now() + interval '30 days'),
  created_at timestamptz not null default now()
);

create table public.shop_members (
  shop_id text not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'staff', 'accountant')),
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);
create index shop_members_user_idx on public.shop_members (user_id);

create table public.records (
  shop_id text not null references public.shops (id) on delete cascade,
  table_name text not null check (table_name in (
    'shops', 'users', 'products', 'batches', 'stockMoves', 'parties', 'sales',
    'purchases', 'returns', 'payments', 'expenses', 'dayClosings', 'licences', 'audit'
  )),
  id text not null,
  data jsonb not null,
  deleted boolean not null default false,
  client_updated_at timestamptz not null,
  server_updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (shop_id, table_name, id)
);
create index records_pull_idx on public.records (shop_id, server_updated_at);

-- Membership check used by the policies (security definer avoids RLS recursion).
create or replace function public.is_shop_member(p_shop text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.shop_members m
    where m.shop_id = p_shop and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_shop_owner(p_shop text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.shop_members m
    where m.shop_id = p_shop and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

-- Owner becomes a member automatically when a shop is created.
create or replace function public.add_owner_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.shop_members (shop_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict do nothing;
  return new;
end;
$$;

create trigger shops_add_owner
after insert on public.shops
for each row execute function public.add_owner_member();

-- Server timestamp drives incremental pulls.
create or replace function public.touch_record()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.server_updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

create trigger records_touch
before insert or update on public.records
for each row execute function public.touch_record();

alter table public.shops enable row level security;
alter table public.shop_members enable row level security;
alter table public.records enable row level security;

-- shops
create policy "members read their shop" on public.shops
  for select to authenticated using ((select public.is_shop_member(id)));
create policy "users create own shop" on public.shops
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owner updates name" on public.shops
  for update to authenticated using ((select public.is_shop_owner(id)))
  with check ((select public.is_shop_owner(id)));

-- shop_members
create policy "members read members" on public.shop_members
  for select to authenticated using ((select public.is_shop_member(shop_id)));
create policy "owner adds members" on public.shop_members
  for insert to authenticated with check ((select public.is_shop_owner(shop_id)));
create policy "owner changes members" on public.shop_members
  for update to authenticated using ((select public.is_shop_owner(shop_id)))
  with check ((select public.is_shop_owner(shop_id)));
create policy "owner removes members" on public.shop_members
  for delete to authenticated using ((select public.is_shop_owner(shop_id)));

-- records: any member syncs; no hard deletes (soft delete via the flag).
create policy "members read records" on public.records
  for select to authenticated using ((select public.is_shop_member(shop_id)));
create policy "members insert records" on public.records
  for insert to authenticated with check ((select public.is_shop_member(shop_id)));
create policy "members update records" on public.records
  for update to authenticated using ((select public.is_shop_member(shop_id)))
  with check ((select public.is_shop_member(shop_id)));

-- Plan and active flags are set only by the platform admin (service role).
revoke update (plan, active, trial_ends_at, owner_id) on public.shops from authenticated;

revoke execute on function public.is_shop_member(text) from public, anon;
revoke execute on function public.is_shop_owner(text) from public, anon;
grant execute on function public.is_shop_member(text) to authenticated;
grant execute on function public.is_shop_owner(text) to authenticated;
revoke execute on function public.add_owner_member() from public, anon, authenticated;
