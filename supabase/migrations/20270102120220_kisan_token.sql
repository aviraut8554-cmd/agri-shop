-- Token booking: on a paid order the farmer may pay the full amount, or only the shop's token percent now and
-- the rest at the counter. amount stays "what he sends by UPI"; total is the value of the order.
-- Money going back (short, refused, not collected) is worked out from amount, as before.

alter table public.farmer_requests add column total numeric not null default 0 check (total >= 0);

-- The token of an order worth p_total, in whole rupees; null when the shop takes none (kisanApp.tokenPct).
create or replace function public.kisan_token(p_app jsonb, p_total numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when x.tok >= 1 and x.tok < p_total then x.tok end
  from (select ceil(p_total * case when coalesce(p_app ->> 'tokenPct', '') ~ '^[1-9][0-9]?$' then (p_app ->> 'tokenPct')::int end / 100.0) as tok) x;
$$;
revoke execute on function public.kisan_token(jsonb, numeric) from public, anon, authenticated;

create or replace function public.farmer_checkout(p_token text, p_items jsonb, p_note text default '', p_pin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
  v_data jsonb;
  v_app jsonb;
  v_stock jsonb;
  v_items jsonb := '[]'::jsonb;
  v_names text := '';
  v_line jsonb;
  v_prod jsonb;
  v_id uuid;
  v_pay boolean;
  v_sum numeric := 0;
  v_tok numeric;
  v_amt numeric;
  v_code text;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  select r.data into v_data from public.records r where r.shop_id = v_shop and r.table_name = 'shops' and r.id = v_shop;
  v_app := coalesce(v_data -> 'kisanApp', '{}'::jsonb);
  if not public.kisan_on(v_shop) or not coalesce((v_app ->> 'takeOrders')::boolean, false) then
    return jsonb_build_object('error', 'orders_off');
  end if;
  v_pay := coalesce(trim(v_data ->> 'upiId'), '') <> '';
  if length(coalesce(p_note, '')) > 300 then
    return jsonb_build_object('error', 'too_long');
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    return jsonb_build_object('error', 'bad_items');
  end if;

  -- One order at a time per farmer, so a double tap cannot pass the checks twice.
  perform pg_advisory_xact_lock(hashtextextended(v_shop || ':' || (v_party ->> 'id'), 0));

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
    -- Money is taken before pick-up, so never for more than the shop has, or without a rate.
    if v_pay and (v_line ->> 'qty')::int > (v_prod ->> 'left')::numeric then
      return jsonb_build_object('error', 'less', 'name', v_prod ->> 'name', 'left', (v_prod ->> 'left')::numeric);
    end if;
    if v_pay and coalesce((v_prod ->> 'rate')::numeric, 0) <= 0 then
      return jsonb_build_object('error', 'no_rate', 'name', v_prod ->> 'name');
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_prod ->> 'id', 'name', v_prod ->> 'name', 'unit', v_prod ->> 'unit',
      'qty', (v_line ->> 'qty')::int, 'rate', v_prod -> 'rate'));
    v_sum := v_sum + coalesce((v_prod ->> 'rate')::numeric, 0) * (v_line ->> 'qty')::int;
    v_names := v_names || case when v_names = '' then '' else ', ' end || (v_prod ->> 'name') || ' ×' || (v_line ->> 'qty');
  end loop;
  v_sum := round(v_sum); -- whole rupees, as on the bill
  if v_pay and v_sum < 1 then
    return jsonb_build_object('error', 'bad_amount');
  end if;

  if v_pay then
    -- Back to the same payment with the same cart: the same order, with the token he chose if the shop still takes it.
    v_tok := public.kisan_token(v_app, v_sum);
    select q.id, q.code, case when q.amount = v_tok then v_tok else v_sum end into v_id, v_code, v_amt from public.farmer_requests q
     where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.status = 'unpaid'
       and q.items = v_items and coalesce(nullif(q.total, 0), q.amount) = v_sum
     order by q.created_at desc limit 1;
    if v_id is not null then
      update public.farmer_requests q set note = trim(coalesce(p_note, '')), amount = v_amt, total = v_sum, updated_at = now() where q.id = v_id;
      return jsonb_build_object('id', v_id, 'amount', v_amt, 'total', v_sum);
    end if;
  else
    -- Sent again after a weak network: give back the order that already arrived.
    select q.id into v_id from public.farmer_requests q
     where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.status = 'new' and q.amount = 0
       and q.items = v_items and q.created_at > now() - interval '10 minutes'
     limit 1;
    if v_id is not null then
      return jsonb_build_object('id', v_id, 'amount', 0);
    end if;
  end if;
  if (select count(*) from public.farmer_requests q
      where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.status in ('new', 'received', 'ready')) >= 3 then
    return jsonb_build_object('error', 'too_many_orders');
  end if;
  -- A few half-made orders are enough: the oldest ones he never paid for go.
  update public.farmer_requests q set status = 'cancelled', updated_at = now(), updated_by = null
   where q.id in (select o.id from public.farmer_requests o
                  where o.shop_id = v_shop and o.party_id = v_party ->> 'id' and o.kind = 'order' and o.status = 'unpaid'
                  order by o.created_at desc offset 2);

  for i in 1..20 loop
    v_code := lpad((1000 + floor(random() * 9000))::int::text, 4, '0');
    exit when not exists (select 1 from public.farmer_requests q
      where q.shop_id = v_shop and q.kind = 'order' and q.code = v_code and q.status in ('unpaid', 'new', 'received', 'ready'));
  end loop;
  insert into public.farmer_requests (shop_id, party_id, party_name, kind, status, amount, total, note, item, qty, items, code)
  values (v_shop, v_party ->> 'id', coalesce(v_party ->> 'name', ''), 'order', case when v_pay then 'unpaid' else 'new' end,
          case when v_pay then v_sum else 0 end, case when v_pay then v_sum else 0 end, trim(coalesce(p_note, '')), left(v_names, 120), jsonb_array_length(v_items), v_items, v_code)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'amount', case when v_pay then v_sum else 0 end, 'total', case when v_pay then v_sum else 0 end);
end;
$$;

-- Full amount or token, chosen before he pays: kept here so the shop expects what he really sends,
-- even if the phone closes the app while he is in his UPI app.
create or replace function public.farmer_order_plan(p_token text, p_id uuid, p_part boolean, p_pin text default null)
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
  v_row public.farmer_requests%rowtype;
  v_total numeric;
  v_amt numeric;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  select * into v_row from public.farmer_requests q
   where q.id = p_id and q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.amount > 0 and q.status = 'unpaid'
   for update;
  if v_row.id is null then
    return jsonb_build_object('error', 'too_late');
  end if;
  v_total := case when v_row.total > 0 then v_row.total else v_row.amount end;
  v_amt := v_total;
  if p_part then
    select r.data -> 'kisanApp' into v_app from public.records r where r.shop_id = v_shop and r.table_name = 'shops' and r.id = v_shop;
    v_amt := public.kisan_token(coalesce(v_app, '{}'::jsonb), v_total);
    if v_amt is null then
      return jsonb_build_object('error', 'no_token');
    end if;
  end if;
  update public.farmer_requests q set amount = v_amt, total = v_total, updated_at = now(), updated_by = null where q.id = v_row.id;
  return jsonb_build_object('amount', v_amt, 'total', v_total);
end;
$$;
revoke execute on function public.farmer_order_plan(text, uuid, boolean, text) from public;
grant execute on function public.farmer_order_plan(text, uuid, boolean, text) to anon, authenticated;

do $do$
declare
  d text;
begin
  d := pg_get_functiondef('public.farmer_portal(text,boolean,text)'::regprocedure);
  d := replace(d, '''refund'', q.refund,', '''total'', q.total, ''refund'', q.refund,');
  if position('q.total' in d) = 0 then
    raise exception 'farmer_portal body not as expected';
  end if;
  execute d;
end
$do$;
