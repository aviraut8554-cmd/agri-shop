-- Server-side role checks on synced records. The app hides these actions from
-- staff and accountants; this trigger makes sure they cannot be done by
-- calling the API directly either. Re-sending identical data is always allowed
-- (sync retries).

create or replace function public.check_record_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  o jsonb := case when tg_op = 'UPDATE' then old.data else null end;
  n jsonb := new.data;
begin
  if (select auth.uid()) is null then
    return new; -- service role / dashboard
  end if;
  select m.role into v_role from public.shop_members m
  where m.shop_id = new.shop_id and m.user_id = (select auth.uid());
  if v_role is null then
    raise exception 'Not a member of this shop';
  end if;
  if v_role = 'owner' then
    return new;
  end if;
  if tg_op = 'UPDATE' and o = n and old.deleted = new.deleted then
    return new;
  end if;

  -- Shop profile and licences: owner only.
  if new.table_name in ('shops', 'licences', 'users') then
    raise exception 'Only the owner can change %', new.table_name;
  end if;

  -- Saved bills can be edited or cancelled only by the owner.
  if tg_op = 'UPDATE' and new.table_name in ('sales', 'purchases') then
    raise exception 'Only the owner can edit or cancel bills';
  end if;

  -- Products: only the owner adds products or changes price, GST and details.
  -- (A purchase entry may update the MRP.)
  if new.table_name = 'products' then
    if tg_op = 'INSERT' then
      raise exception 'Only the owner can add products';
    end if;
    if (o - 'mrp' - 'updatedAt' - '_dirty') is distinct from (n - 'mrp' - 'updatedAt' - '_dirty') then
      raise exception 'Only the owner can change product details or prices';
    end if;
  end if;

  -- Farmers and suppliers: opening balance and credit limit are owner-only.
  if new.table_name = 'parties' then
    if tg_op = 'INSERT' and coalesce((n ->> 'openingBalance')::numeric, 0) <> 0 then
      raise exception 'Only the owner can set an opening balance';
    end if;
    if tg_op = 'UPDATE' and (
      (o -> 'openingBalance') is distinct from (n -> 'openingBalance')
      or (o -> 'creditLimit') is distinct from (n -> 'creditLimit')
    ) then
      raise exception 'Only the owner can change opening balance or credit limit';
    end if;
  end if;

  -- Deleting a payment and re-opening a closed day are owner-only.
  if new.table_name in ('payments', 'dayClosings') and tg_op = 'UPDATE'
     and coalesce((n ->> 'deleted')::int, 0) = 1 and coalesce((o ->> 'deleted')::int, 0) = 0 then
    raise exception 'Only the owner can delete payments or reopen a day';
  end if;

  return new;
end;
$$;

revoke execute on function public.check_record_write() from public, anon, authenticated;

create trigger records_role_check
before insert or update on public.records
for each row execute function public.check_record_write();
