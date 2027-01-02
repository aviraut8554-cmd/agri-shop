-- Crop Activity Tracking: records remain in the existing per-shop sync store.
-- The browser sync engine stores cropProfiles and cropActivities as JSON records.
alter table public.records drop constraint if exists records_table_name_check;
alter table public.records add constraint records_table_name_check check (table_name = any (array[
  'shops', 'users', 'products', 'batches', 'stockMoves', 'parties', 'sales', 'purchases',
  'returns', 'payments', 'expenses', 'dayClosings', 'licences', 'audit', 'devices', 'adjustments',
  'estimates', 'purchaseOrders', 'schemes', 'posChecks', 'posts', 'cashMoves', 'cropProfiles', 'cropActivities'
]));
create index if not exists records_crop_farmer_idx
  on public.records (shop_id, (data ->> 'farmerId'))
  where table_name = 'cropProfiles' and not deleted;
create index if not exists records_crop_activity_idx
  on public.records (shop_id, (data ->> 'cropId'), (data ->> 'date'))
  where table_name = 'cropActivities' and not deleted;

-- Farmer PWA access to crop profiles. These RPCs authorize exclusively through
-- the farmer's private portal token and the existing optional PIN check.
-- No farmer/shop ID is accepted from the browser.
create or replace function public.farmer_crop_profiles(p_token text, p_pin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
  v_farmer_id text;
  v_profiles jsonb;
begin
  select a.shop_id, a.party, a.err
    into v_shop, v_party, v_err
    from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  if not public.kisan_on(v_shop) then
    return jsonb_build_object('error', 'off');
  end if;

  v_farmer_id := v_party ->> 'id';
  select coalesce(jsonb_agg(r.data order by r.data ->> 'season', r.data ->> 'cropName'), '[]'::jsonb)
    into v_profiles
    from public.records r
   where r.shop_id = v_shop
     and r.table_name = 'cropProfiles'
     and not r.deleted
     and r.data ->> 'farmerId' = v_farmer_id;

  return jsonb_build_object('profiles', v_profiles);
end;
$$;
revoke all on function public.farmer_crop_profiles(text, text) from public;
grant execute on function public.farmer_crop_profiles(text, text) to anon, authenticated;

create or replace function public.farmer_save_crop_profile(
  p_token text,
  p_pin text,
  p_id text,
  p_season text,
  p_crop_name text,
  p_variety text,
  p_acreage numeric,
  p_sowing_date text,
  p_irrigation text,
  p_soil_type text,
  p_notes text,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
  v_farmer_id text;
  v_id text;
  v_existing jsonb;
  v_created_at text;
  v_created_by text;
  v_now timestamptz := now();
  v_data jsonb;
  v_sowing_date date;
begin
  select a.shop_id, a.party, a.err
    into v_shop, v_party, v_err
    from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  if not public.kisan_on(v_shop) then
    return jsonb_build_object('error', 'off');
  end if;

  v_farmer_id := v_party ->> 'id';
  if length(btrim(coalesce(p_crop_name, ''))) = 0 or length(p_crop_name) > 100
     or length(coalesce(p_season, '')) = 0 or length(p_season) > 60
     or length(coalesce(p_variety, '')) > 100
     or length(coalesce(p_irrigation, '')) > 80
     or length(coalesce(p_soil_type, '')) > 80
     or length(coalesce(p_notes, '')) > 1000
     or coalesce(p_acreage, 0) <= 0 or p_acreage > 1000000 or p_acreage::text in ('NaN', 'Infinity', '-Infinity')
     or coalesce(p_status, '') not in ('active', 'completed') then
    return jsonb_build_object('error', 'invalid_profile');
  end if;
  if coalesce(p_sowing_date, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('error', 'invalid_date');
  end if;
  begin
    v_sowing_date := p_sowing_date::date;
  exception when others then
    return jsonb_build_object('error', 'invalid_date');
  end;

  v_id := coalesce(nullif(btrim(p_id), ''), gen_random_uuid()::text);
  select r.data into v_existing
    from public.records r
   where r.shop_id = v_shop and r.table_name = 'cropProfiles' and r.id = v_id;
  if v_existing is not null and coalesce(v_existing ->> 'farmerId', '') <> v_farmer_id then
    return jsonb_build_object('error', 'not_allowed');
  end if;

  v_created_at := coalesce(v_existing ->> 'createdAt', v_now::text);
  v_created_by := coalesce(v_existing ->> 'createdBy', 'farmer-pwa');
  v_data := jsonb_build_object(
    'id', v_id,
    'shopId', v_shop,
    'createdAt', v_created_at,
    'updatedAt', v_now::text,
    'createdBy', v_created_by,
    'farmerId', v_farmer_id,
    'season', btrim(p_season),
    'cropName', btrim(p_crop_name),
    'variety', btrim(coalesce(p_variety, '')),
    'acreage', p_acreage,
    'sowingDate', v_sowing_date::text,
    'irrigation', btrim(coalesce(p_irrigation, '')),
    'soilType', btrim(coalesce(p_soil_type, '')),
    'notes', btrim(coalesce(p_notes, '')),
    'status', p_status
  );

  insert into public.records (shop_id, table_name, id, data, deleted, client_updated_at)
  values (v_shop, 'cropProfiles', v_id, v_data, false, v_now)
  on conflict (shop_id, table_name, id) do update
    set data = excluded.data,
        deleted = false,
        client_updated_at = excluded.client_updated_at;

  return jsonb_build_object('id', v_id, 'profile', v_data);
end;
$$;
revoke all on function public.farmer_save_crop_profile(text, text, text, text, text, text, numeric, text, text, text, text, text) from public;
grant execute on function public.farmer_save_crop_profile(text, text, text, text, text, text, numeric, text, text, text, text, text) to anon, authenticated;
