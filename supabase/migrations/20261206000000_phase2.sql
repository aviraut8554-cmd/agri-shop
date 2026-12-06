-- Phase 2: new synced tables, staff purchase switch, platform admin,
-- subscription dates, support access and daily backups.

-- 1. New record types synced from the app.
alter table public.records drop constraint if exists records_table_name_check;
alter table public.records add constraint records_table_name_check check (table_name in (
  'shops', 'users', 'products', 'batches', 'stockMoves', 'parties', 'sales',
  'purchases', 'returns', 'payments', 'expenses', 'dayClosings', 'licences', 'audit',
  'devices', 'adjustments', 'estimates', 'purchaseOrders', 'schemes', 'posChecks'
));

-- 2. Subscription and support access on shops.
alter table public.shops add column if not exists paid_until date;
alter table public.shops add column if not exists support_access boolean not null default false;
alter table public.shops add column if not exists contact_note text not null default '';
-- Owners may switch support access on or off (plan and dates stay admin-only).
grant update (support_access) on public.shops to authenticated;

-- 3. Platform admins (the software seller).
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
create policy "admins see themselves" on public.platform_admins
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid()));
$$;
revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

-- A shop can be used when it is active and its trial or paid period has not ended.
create or replace function public.shop_usable(s public.shops)
returns boolean
language sql
stable
set search_path = ''
as $$
  select s.active and (
    (s.plan = 'trial' and s.trial_ends_at >= now())
    or (s.plan <> 'trial' and (s.paid_until is null or s.paid_until >= current_date))
  );
$$;

-- Admin: list every shop with owner email and record count (no shop data).
create or replace function public.admin_list_shops()
returns table (
  id text, name text, owner_email text, plan text, active boolean,
  trial_ends_at timestamptz, paid_until date, support_access boolean,
  contact_note text, created_at timestamptz, records bigint, last_activity timestamptz, members bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the platform admin can do this';
  end if;
  return query
  select s.id, s.name, u.email::text, s.plan, s.active, s.trial_ends_at, s.paid_until,
         s.support_access, s.contact_note, s.created_at,
         (select count(*) from public.records r where r.shop_id = s.id),
         (select max(r.server_updated_at) from public.records r where r.shop_id = s.id),
         (select count(*) from public.shop_members m where m.shop_id = s.id)
  from public.shops s
  left join auth.users u on u.id = s.owner_id
  order by s.created_at desc;
end;
$$;

-- Admin: change plan, active flag and dates of a shop.
create or replace function public.admin_update_shop(
  p_id text, p_plan text, p_active boolean, p_trial_ends_at timestamptz, p_paid_until date, p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the platform admin can do this';
  end if;
  if p_plan not in ('trial', 'basic', 'pro') then
    raise exception 'Unknown plan';
  end if;
  update public.shops
  set plan = p_plan, active = p_active, trial_ends_at = p_trial_ends_at,
      paid_until = p_paid_until, contact_note = coalesce(p_note, '')
  where id = p_id;
end;
$$;
revoke execute on function public.admin_list_shops() from public, anon;
revoke execute on function public.admin_update_shop(text, text, boolean, timestamptz, date, text) from public, anon;
grant execute on function public.admin_list_shops() to authenticated;
grant execute on function public.admin_update_shop(text, text, boolean, timestamptz, date, text) to authenticated;

-- Admin may read a shop's records only while the owner has support access on.
create policy "admin reads records with support access" on public.records
  for select to authenticated using (
    (select public.is_platform_admin())
    and exists (select 1 from public.shops s where s.id = records.shop_id and s.support_access)
  );

-- 4. Extra server-side rules for the new record types and the staff switch.
create or replace function public.check_record_write_p2()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_shop jsonb;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.data = new.data and old.deleted = new.deleted then
    return new;
  end if;
  select m.role into v_role from public.shop_members m
  where m.shop_id = new.shop_id and m.user_id = (select auth.uid());

  -- Writes are refused once the trial or paid period has ended.
  if not exists (select 1 from public.shops s where s.id = new.shop_id and public.shop_usable(s)) then
    raise exception 'Shop subscription has ended';
  end if;

  if v_role = 'owner' then
    return new;
  end if;

  -- Interest, discounts, write-offs and scheme credits change balances: owner only.
  if new.table_name in ('adjustments', 'schemes') then
    raise exception 'Only the owner can change %', new.table_name;
  end if;

  -- Staff purchase entry can be switched off by the owner.
  if v_role = 'staff' and new.table_name = 'purchases' and tg_op = 'INSERT' then
    select r.data into v_shop from public.records r
    where r.shop_id = new.shop_id and r.table_name = 'shops' and r.id = new.shop_id;
    if coalesce((v_shop ->> 'staffCanPurchase')::int, 1) = 0 then
      raise exception 'Purchase entry is switched off for billing staff';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.check_record_write_p2() from public, anon, authenticated;
drop trigger if exists records_role_check_p2 on public.records;
create trigger records_role_check_p2
before insert or update on public.records
for each row execute function public.check_record_write_p2();

-- 5. Daily backups in private storage: backups/<shop_id>/<date>.json
insert into storage.buckets (id, name, public)
values ('backups', 'backups', false)
on conflict (id) do nothing;

create policy "owners read backups" on storage.objects
  for select to authenticated using (
    bucket_id = 'backups' and (select public.is_shop_owner((storage.foldername(name))[1]))
  );
create policy "owners write backups" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'backups' and (select public.is_shop_owner((storage.foldername(name))[1]))
  );
create policy "owners replace backups" on storage.objects
  for update to authenticated using (
    bucket_id = 'backups' and (select public.is_shop_owner((storage.foldername(name))[1]))
  );
create policy "owners remove old backups" on storage.objects
  for delete to authenticated using (
    bucket_id = 'backups' and (select public.is_shop_owner((storage.foldername(name))[1]))
  );
