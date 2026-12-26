-- Orders from the Kisan app: the farmer picks items, the shop packs them, he picks up and pays at the shop.
-- An order never takes money and never moves stock; the bill made at the counter does both.

-- 1. Orders live in farmer_requests, next to payments and bookings.
alter table public.farmer_requests drop constraint farmer_requests_kind_check;
alter table public.farmer_requests add constraint farmer_requests_kind_check
  check (kind in ('payment', 'booking', 'order'));
alter table public.farmer_requests drop constraint farmer_requests_status_check;
alter table public.farmer_requests add constraint farmer_requests_status_check
  check (status in ('new', 'received', 'not_received', 'accepted', 'ready', 'done', 'rejected', 'cancelled', 'expired'));
alter table public.farmer_requests
  -- what the farmer asked for: [{id, name, unit, qty, rate}]
  add column items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  -- what the shop could pack, only when some items are short: [{id, qty}]
  add column answer_items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(answer_items) = 'array' and length(answer_items::text) <= 8000),
  add column sale_id text not null default '' check (length(sale_id) <= 80);
-- Members still may only change the answer, never what the farmer sent.
grant update (answer_items, sale_id) on public.farmer_requests to authenticated;

-- 2. The products a shop shows to farmers, with stock that can really be sold (expired batches do not count).
create or replace function public.kisan_stock_list(p_shop text, p_app jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ids as (
    select distinct i.id from jsonb_array_elements_text(
      case when jsonb_typeof(p_app -> 'stockIds') = 'array' then p_app -> 'stockIds' else '[]'::jsonb end) as i(id)
    where coalesce((p_app ->> 'showStock')::boolean, false) or coalesce((p_app ->> 'takeOrders')::boolean, false)
  ),
  dead as (
    select b.id from public.records b
    where b.shop_id = p_shop and b.table_name = 'batches'
      and b.data ->> 'productId' in (select ids.id from ids)
      and coalesce(b.data ->> 'expiry', '') <> ''
      and (b.data ->> 'expiry') < to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')
  ),
  qty as (
    select m.data ->> 'productId' as id, sum((m.data ->> 'qty')::numeric) as q
    from public.records m
    where m.shop_id = p_shop and m.table_name = 'stockMoves' and not m.deleted
      and m.data ->> 'productId' in (select ids.id from ids)
      and coalesce(m.data ->> 'batchId', '') not in (select dead.id from dead)
    group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'name', p.data ->> 'name',
      'unit', coalesce(p.data ->> 'unit', ''),
      'rate', case when coalesce((p_app ->> 'showRates')::boolean, false) then (p.data ->> 'saleRate')::numeric end,
      'inStock', coalesce(qty.q, 0) > 0
    ) order by p.data ->> 'name'), '[]'::jsonb)
  from public.records p
  left join qty on qty.id = p.id
  where p.shop_id = p_shop and p.table_name = 'products' and not p.deleted
    and coalesce(p.data ->> 'active', '1') <> '0'
    and p.id in (select ids.id from ids);
$$;
revoke execute on function public.kisan_stock_list(text, jsonb) from public, anon, authenticated;

-- 3. The farmer's screens: the new stock list, and the items of his orders.
do $do$
declare
  d text;
begin
  d := pg_get_functiondef('public.farmer_portal(text,boolean,text)'::regprocedure);
  d := regexp_replace(d, 'if coalesce\(\(v_app ->> ''showStock''.*?end if;',
                      'v_stock := public.kisan_stock_list(v_shop, v_app);');
  d := replace(d, '''createdAt'', q.created_at, ''updatedAt''',
                  '''items'', q.items, ''answerItems'', q.answer_items, ''createdAt'', q.created_at, ''updatedAt''');
  if position('kisan_stock_list' in d) = 0 or position('q.answer_items' in d) = 0 then
    raise exception 'farmer_portal body not as expected';
  end if;
  execute d;
end
$do$;

-- 4. The farmer sends an order. Names, units and rates come from the shop's own records, never from the phone.
create or replace function public.farmer_order(p_token text, p_items jsonb, p_note text default '', p_pin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
  v_app jsonb;
  v_stock jsonb;
  v_items jsonb := '[]'::jsonb;
  v_names text := '';
  v_line jsonb;
  v_prod jsonb;
  v_id uuid;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  select coalesce(r.data -> 'kisanApp', '{}'::jsonb) into v_app
    from public.records r where r.shop_id = v_shop and r.table_name = 'shops' and r.id = v_shop;
  if not public.kisan_on(v_shop) or not coalesce((v_app ->> 'takeOrders')::boolean, false) then
    return jsonb_build_object('error', 'orders_off');
  end if;
  if length(coalesce(p_note, '')) > 300 then
    return jsonb_build_object('error', 'too_long');
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    return jsonb_build_object('error', 'bad_items');
  end if;

  v_stock := public.kisan_stock_list(v_shop, v_app);
  for v_line in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_line ->> 'qty', '') !~ '^[1-9][0-9]{0,2}$' then
      return jsonb_build_object('error', 'bad_qty');
    end if;
    if exists (select 1 from jsonb_array_elements(v_items) x where x ->> 'id' = v_line ->> 'id') then
      return jsonb_build_object('error', 'bad_items');
    end if;
    v_prod := null;
    select x into v_prod from jsonb_array_elements(v_stock) x where x ->> 'id' = v_line ->> 'id';
    if v_prod is null then
      return jsonb_build_object('error', 'gone', 'name', '');
    end if;
    if not (v_prod ->> 'inStock')::boolean then
      return jsonb_build_object('error', 'gone', 'name', v_prod ->> 'name');
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_prod ->> 'id', 'name', v_prod ->> 'name', 'unit', v_prod ->> 'unit',
      'qty', (v_line ->> 'qty')::int, 'rate', v_prod -> 'rate'));
    v_names := v_names || case when v_names = '' then '' else ', ' end || (v_prod ->> 'name') || ' ×' || (v_line ->> 'qty');
  end loop;

  -- One order at a time per farmer, so a double tap cannot pass the checks twice.
  perform pg_advisory_xact_lock(hashtextextended(v_shop || ':' || (v_party ->> 'id'), 0));
  -- Sent again after a weak network: give back the order that already arrived.
  select q.id into v_id from public.farmer_requests q
   where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.status = 'new'
     and q.items = v_items and q.created_at > now() - interval '10 minutes'
   limit 1;
  if v_id is not null then
    return jsonb_build_object('id', v_id);
  end if;
  if (select count(*) from public.farmer_requests q
      where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.status in ('new', 'ready')) >= 3 then
    return jsonb_build_object('error', 'too_many_orders');
  end if;

  insert into public.farmer_requests (shop_id, party_id, party_name, kind, note, item, qty, items)
  values (v_shop, v_party ->> 'id', coalesce(v_party ->> 'name', ''), 'order', trim(coalesce(p_note, '')),
          left(v_names, 120), jsonb_array_length(v_items), v_items)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;
revoke execute on function public.farmer_order(text, jsonb, text, text) from public;
grant execute on function public.farmer_order(text, jsonb, text, text) to anon, authenticated;

-- 5. The farmer cancels his own order, until it is billed.
create or replace function public.farmer_order_cancel(p_token text, p_id uuid, p_pin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  update public.farmer_requests q set status = 'cancelled', updated_at = now(), updated_by = null
   where q.id = p_id and q.shop_id = v_shop and q.party_id = v_party ->> 'id'
     and q.kind = 'order' and q.status in ('new', 'ready');
  if not found then
    return jsonb_build_object('error', 'too_late');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function public.farmer_order_cancel(text, uuid, text) from public;
grant execute on function public.farmer_order_cancel(text, uuid, text) to anon, authenticated;

-- 6. (The job itself was made hourly on 26 Dec: cron.schedule('kisan-daily-reminders', '0 * * * *', ...).)
--    Orders not picked up (or not answered) for 3 days close by themselves; the hourly push job calls this.
create or replace function public.kisan_expire_orders()
returns table (id uuid, shop_id text, party_id text, item text)
language sql
security definer
set search_path = ''
as $$
  update public.farmer_requests q set status = 'expired', updated_at = now(), updated_by = null
   where q.kind = 'order' and q.status in ('new', 'ready') and q.updated_at < now() - interval '3 days'
  returning q.id, q.shop_id, q.party_id, q.item;
$$;
revoke execute on function public.kisan_expire_orders() from public, anon, authenticated;
grant execute on function public.kisan_expire_orders() to service_role;
