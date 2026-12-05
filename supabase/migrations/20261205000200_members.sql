-- Member details and adding members by email.

alter table public.shop_members
  add column display_name text not null default '',
  add column email text not null default '',
  add column discount_limit_pct numeric not null default 5;

-- Owner row gets the owner's email and full discount rights.
create or replace function public.add_owner_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_name text;
begin
  select u.email, nullif(trim(u.raw_user_meta_data ->> 'name'), '') into v_email, v_name
  from auth.users u where u.id = new.owner_id;
  insert into public.shop_members (shop_id, user_id, role, display_name, email, discount_limit_pct)
  values (new.id, new.owner_id, 'owner', coalesce(v_name, split_part(v_email, '@', 1), ''), coalesce(v_email, ''), 100)
  on conflict do nothing;
  return new;
end;
$$;

-- Owner adds a member who has already signed up, by email.
create or replace function public.add_shop_member(
  p_shop text,
  p_email text,
  p_role text,
  p_name text,
  p_discount numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email text;
  v_meta_name text;
begin
  if not exists (
    select 1 from public.shop_members m
    where m.shop_id = p_shop and m.user_id = (select auth.uid()) and m.role = 'owner'
  ) then
    raise exception 'Only the shop owner can add members';
  end if;
  if p_role not in ('owner', 'staff', 'accountant') then
    raise exception 'Invalid role';
  end if;
  select u.id, u.email, nullif(trim(u.raw_user_meta_data ->> 'name'), '')
    into v_user, v_email, v_meta_name
  from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'No account with this email. Ask them to sign up in the app first.';
  end if;
  insert into public.shop_members (shop_id, user_id, role, display_name, email, discount_limit_pct)
  values (p_shop, v_user, p_role, coalesce(nullif(trim(p_name), ''), v_meta_name, split_part(v_email, '@', 1)), v_email, coalesce(p_discount, 5))
  on conflict (shop_id, user_id) do update
    set role = excluded.role,
        display_name = excluded.display_name,
        discount_limit_pct = excluded.discount_limit_pct;
end;
$$;

revoke execute on function public.add_shop_member(text, text, text, text, numeric) from public, anon;
grant execute on function public.add_shop_member(text, text, text, text, numeric) to authenticated;

-- The owner cannot remove or demote themselves (the shop would lose its owner).
drop policy "owner removes members" on public.shop_members;
create policy "owner removes members" on public.shop_members
  for delete to authenticated
  using ((select public.is_shop_owner(shop_id)) and user_id <> (select auth.uid()));

drop policy "owner changes members" on public.shop_members;
create policy "owner changes members" on public.shop_members
  for update to authenticated
  using ((select public.is_shop_owner(shop_id)) and user_id <> (select auth.uid()))
  with check ((select public.is_shop_owner(shop_id)));

-- Members may only change role, name and discount through updates.
revoke update on public.shop_members from authenticated, anon;
grant update (role, display_name, discount_limit_pct) on public.shop_members to authenticated;

-- Devices (bill-number prefixes) sync like other records.
alter table public.records drop constraint records_table_name_check;
alter table public.records add constraint records_table_name_check check (table_name in (
  'shops', 'users', 'products', 'batches', 'stockMoves', 'parties', 'sales',
  'purchases', 'returns', 'payments', 'expenses', 'dayClosings', 'licences', 'audit', 'devices'
));
