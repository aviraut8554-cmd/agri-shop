-- The Kisan app's Shop as an online store: product photos, and orders paid in full by UPI before pick-up.
-- The money goes straight to the shop's own UPI. The server cannot see it, so the shop confirms each payment.
--
-- A paid order (farmer_requests, kind 'order', amount > 0) goes:
--   unpaid (rates fixed, farmer is paying; the shop does not see it) -> new (farmer sent the UPI number)
--   -> received (shop found the money) -> ready (packed, pick-up code shown) -> done (billed at the counter)
--   or not_received (money not found; the farmer can send the number again), or rejected (shop returns the money).
-- An order of a shop without a UPI ID has amount 0 and works as before (paid at the shop).

/* ---------------- 1. Product photos ---------------- */

-- Public pictures of products: <shop id>/<product id>/<stamp>-s.jpg (list) and -l.jpg (product page).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-photos', 'product-photos', true, 307200, array['image/jpeg'])
on conflict (id) do nothing;
create policy "owners see product photos" on storage.objects for select to authenticated
  using (bucket_id = 'product-photos' and (select public.is_shop_owner((storage.foldername(name))[1])));
create policy "owners add product photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-photos' and (select public.is_shop_owner((storage.foldername(name))[1])));
create policy "owners remove product photos" on storage.objects for delete to authenticated
  using (bucket_id = 'product-photos' and (select public.is_shop_owner((storage.foldername(name))[1])));

/* ---------------- 2. Money of an order ---------------- */

alter table public.farmer_requests drop constraint farmer_requests_status_check;
alter table public.farmer_requests add constraint farmer_requests_status_check
  check (status in ('unpaid', 'new', 'received', 'not_received', 'accepted', 'ready', 'done', 'rejected', 'cancelled', 'expired'));
alter table public.farmer_requests
  add column code text not null default '' check (length(code) <= 8),            -- pick-up code
  add column paid_at timestamptz,                                               -- when the shop found the money
  add column refund numeric not null default 0 check (refund >= 0),             -- to give back: short or refused items
  add column refunded numeric not null default 0 check (refunded >= 0),         -- given back so far
  add column refund_ref text not null default '' check (length(refund_ref) <= 60),
  add column refunded_at timestamptz;
alter table public.farmer_requests
  add column refund_due numeric generated always as (greatest(refund - refunded, 0)) stored;
grant update (refunded, refund_ref, refunded_at) on public.farmer_requests to authenticated;

-- Worked out here, not on the shop's device: what is paid, and what must go back to the farmer.
create or replace function public.kisan_order_money()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_given numeric;
begin
  if new.status = 'received' and new.paid_at is null then
    new.paid_at := now();
  end if;
  if new.status in ('ready', 'done') and new.paid_at is null then
    raise exception 'payment_not_checked';
  end if;
  if new.status = 'not_received' and old.status not in ('new', 'not_received') then
    raise exception 'payment_already_confirmed';
  end if;
  if new.paid_at is null then
    new.refund := 0;
  elsif new.status = 'rejected' then
    new.refund := new.amount;
  elsif new.status in ('ready', 'done') then
    select coalesce(sum((i ->> 'rate')::numeric * coalesce(
             (select (g ->> 'qty')::numeric from jsonb_array_elements(new.answer_items) g where g ->> 'id' = i ->> 'id' limit 1),
             (i ->> 'qty')::numeric)), 0)
      into v_given from jsonb_array_elements(new.items) i;
    new.refund := greatest(new.amount - round(v_given), 0);
  else
    new.refund := 0;
  end if;
  new.refunded := least(new.refunded, new.amount);
  return new;
end;
$$;
revoke execute on function public.kisan_order_money() from public, anon, authenticated;
create trigger farmer_requests_order_money before update on public.farmer_requests
  for each row when (new.kind = 'order' and new.amount > 0) execute function public.kisan_order_money();

/* ---------------- 3. What the shop sells online ---------------- */

-- left: what can still be promised (not expired, and not already paid for by another farmer). Never sent to phones.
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
  moves as (
    select m.data ->> 'productId' as id,
           sum((m.data ->> 'qty')::numeric) filter (where coalesce(m.data ->> 'batchId', '') not in (select dead.id from dead)) as q,
           count(distinct m.data ->> 'refId') filter (where m.data ->> 'reason' = 'sale'
             and m.data ->> 'date' >= to_char((now() at time zone 'Asia/Kolkata') - interval '30 days', 'YYYY-MM-DD')) as bills
    from public.records m
    where m.shop_id = p_shop and m.table_name = 'stockMoves' and not m.deleted
      and m.data ->> 'productId' in (select ids.id from ids)
    group by 1
  ),
  held as (
    select i ->> 'id' as id, sum(coalesce(
             (select (g ->> 'qty')::numeric from jsonb_array_elements(r.answer_items) g where g ->> 'id' = i ->> 'id' limit 1),
             (i ->> 'qty')::numeric)) as q
    from public.farmer_requests r, jsonb_array_elements(r.items) i
    where r.shop_id = p_shop and r.kind = 'order' and r.amount > 0 and r.status in ('new', 'received', 'ready')
    group by 1
  ),
  list as (
    select p.id, p.data, floor(coalesce(moves.q, 0) - coalesce(held.q, 0)) as avail, coalesce(moves.bills, 0) as bills
    from public.records p
    left join moves on moves.id = p.id
    left join held on held.id = p.id
    where p.shop_id = p_shop and p.table_name = 'products' and not p.deleted
      and coalesce(p.data ->> 'active', '1') <> '0'
      and p.id in (select ids.id from ids)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id,
      'name', l.data ->> 'name',
      'nameLocal', coalesce(l.data ->> 'nameLocal', ''),
      'unit', coalesce(l.data ->> 'unit', ''),
      'company', coalesce(l.data ->> 'company', ''),
      'category', coalesce(l.data ->> 'category', 'other'),
      'technical', coalesce(l.data ->> 'technical', ''),
      'photo', coalesce(l.data ->> 'photo', ''),
      'rate', case when coalesce((p_app ->> 'showRates')::boolean, false) or coalesce((p_app ->> 'takeOrders')::boolean, false)
                   then coalesce(nullif((l.data ->> 'saleRate')::numeric, 0), nullif((l.data ->> 'mrp')::numeric, 0)) end,
      'mrp', case when coalesce((p_app ->> 'showRates')::boolean, false) or coalesce((p_app ->> 'takeOrders')::boolean, false)
                  then nullif((l.data ->> 'mrp')::numeric, 0) end,
      'inStock', l.avail > 0,
      'left', greatest(l.avail, 0),
      'hot', l.hot
    ) order by l.data ->> 'name'), '[]'::jsonb)
  from (
    select list.*, case when list.bills > 0 then row_number() over (order by list.bills desc, list.data ->> 'name') end as hot from list
  ) l;
$$;
revoke execute on function public.kisan_stock_list(text, jsonb) from public, anon, authenticated;

-- What goes to the farmer's phone: "only 3 left" when few, but never the shop's real stock count.
create or replace function public.kisan_shop_items(p_shop text, p_app jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg((x.v - 'left')
      || jsonb_build_object('few', case when (x.v ->> 'left')::numeric between 1 and 5 then (x.v ->> 'left')::numeric end,
                            'hot', case when (x.v ->> 'hot')::int <= 12 then (x.v ->> 'hot')::int end) order by x.n), '[]'::jsonb)
  from jsonb_array_elements(public.kisan_stock_list(p_shop, p_app)) with ordinality as x(v, n);
$$;
revoke execute on function public.kisan_shop_items(text, jsonb) from public, anon, authenticated;

/* ---------------- 4. The farmer's screens ---------------- */

do $do$
declare
  d text;
begin
  d := pg_get_functiondef('public.farmer_portal(text,boolean,text)'::regprocedure);
  d := replace(d, 'v_stock := public.kisan_stock_list(v_shop, v_app);', 'v_stock := public.kisan_shop_items(v_shop, v_app);');
  d := replace(d, '''answerItems'', q.answer_items,',
    '''answerItems'', q.answer_items, ''refund'', q.refund, ''refunded'', q.refunded, ''refundRef'', q.refund_ref, '
    || '''paidAt'', q.paid_at, ''code'', case when q.status = ''ready'' then q.code else '''' end,');
  if position('kisan_shop_items' in d) = 0 or position('q.refund_ref' in d) = 0 then
    raise exception 'farmer_portal body not as expected';
  end if;
  execute d;

  -- A UPI number of a refused (to be returned) order stays used: that money did come in.
  d := pg_get_functiondef('public.farmer_submit(text,text,numeric,text,text,text,text,numeric,text)'::regprocedure);
  d := replace(d, 'q.status not in (''not_received'', ''rejected'')', 'q.status <> ''not_received'' and (q.status <> ''rejected'' or q.kind = ''order'')');
  if position('q.kind = ''order''' in d) = 0 then
    raise exception 'farmer_submit body not as expected';
  end if;
  execute d;
end
$do$;

/* ---------------- 5. Order, pay, cancel ---------------- */

-- Checks the cart and fixes its rates. Shop with a UPI ID: an 'unpaid' order and the exact amount to pay.
-- Shop without one: the order goes straight to the shop and is paid there, as before.
-- (farmer_order, the version before this one, is dropped once every phone has the new app.)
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
    -- Back to the same payment with the same cart: the same order.
    select q.id, q.code into v_id, v_code from public.farmer_requests q
     where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.status = 'unpaid'
       and q.items = v_items and q.amount = v_sum
     order by q.created_at desc limit 1;
    if v_id is not null then
      update public.farmer_requests q set note = trim(coalesce(p_note, '')), updated_at = now() where q.id = v_id;
      return jsonb_build_object('id', v_id, 'amount', v_sum);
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
  insert into public.farmer_requests (shop_id, party_id, party_name, kind, status, amount, note, item, qty, items, code)
  values (v_shop, v_party ->> 'id', coalesce(v_party ->> 'name', ''), 'order', case when v_pay then 'unpaid' else 'new' end,
          case when v_pay then v_sum else 0 end, trim(coalesce(p_note, '')), left(v_names, 120), jsonb_array_length(v_items), v_items, v_code)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'amount', case when v_pay then v_sum else 0 end);
end;
$$;
revoke execute on function public.farmer_checkout(text, jsonb, text, text) from public;
grant execute on function public.farmer_checkout(text, jsonb, text, text) to anon, authenticated;

-- The farmer has paid: his UPI number or a screenshot goes to the shop. Never refused for stock or rate, the money is already out.
create or replace function public.farmer_order_pay(p_token text, p_id uuid, p_ref text default '', p_screenshot text default null, p_pin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '\s', '', 'g'));
  v_row public.farmer_requests%rowtype;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  if p_screenshot is not null and (length(p_screenshot) > 450000 or p_screenshot not like 'data:image/%') then
    return jsonb_build_object('error', 'bad_screenshot');
  end if;
  if v_ref <> '' and v_ref !~ '^[A-Z0-9]{6,40}$' then
    return jsonb_build_object('error', 'bad_ref');
  end if;
  if v_ref = '' and p_screenshot is null then
    return jsonb_build_object('error', 'bad_ref');
  end if;
  select * into v_row from public.farmer_requests q
   where q.id = p_id and q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order' and q.amount > 0
   for update;
  if v_row.id is null then
    return jsonb_build_object('error', 'too_late');
  end if;
  if v_row.status in ('new', 'received', 'ready', 'done') then
    return jsonb_build_object('id', v_row.id); -- sent again after a weak network
  end if;
  -- 'expired': he paid but sent the number only days later.
  if v_row.status not in ('unpaid', 'not_received', 'expired') then
    return jsonb_build_object('error', 'too_late');
  end if;
  if v_ref <> '' and (
       exists (select 1 from public.farmer_requests q
               where q.shop_id = v_shop and q.id <> v_row.id and upper(q.ref) = v_ref
                 and q.status <> 'not_received' and (q.status <> 'rejected' or q.kind = 'order'))
    or exists (select 1 from public.records r
               where r.shop_id = v_shop and r.table_name = 'payments' and not r.deleted
                 and upper(regexp_replace(coalesce(r.data ->> 'reference', ''), '\s', '', 'g')) = v_ref)) then
    return jsonb_build_object('error', 'dup_ref');
  end if;
  update public.farmer_requests q
     set status = 'new', ref = v_ref, screenshot = p_screenshot, reply = '', created_at = now(), updated_at = now(), updated_by = null
   where q.id = v_row.id;
  return jsonb_build_object('id', v_row.id);
end;
$$;
revoke execute on function public.farmer_order_pay(text, uuid, text, text, text) from public;
grant execute on function public.farmer_order_pay(text, uuid, text, text, text) to anon, authenticated;

-- The farmer may drop an order he has not paid for. A paid one only the shop can close, because money must go back.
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
   where q.id = p_id and q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.kind = 'order'
     and (q.status in ('unpaid', 'not_received') or (q.amount = 0 and q.status in ('new', 'ready')));
  if not found then
    return jsonb_build_object('error', case when exists (select 1 from public.farmer_requests q
        where q.id = p_id and q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.amount > 0 and q.status in ('new', 'received', 'ready'))
      then 'paid' else 'too_late' end);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- After 3 days: orders without payment close as before (the farmer is told). Orders he never paid for go quietly.
-- Paid orders never close by themselves: the shop holds the farmer's money.
create or replace function public.kisan_expire_orders()
returns table (id uuid, shop_id text, party_id text, item text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.farmer_requests q set status = 'expired', updated_at = now(), updated_by = null
   where q.kind = 'order' and q.status = 'unpaid' and q.updated_at < now() - interval '3 days';
  return query
  update public.farmer_requests q set status = 'expired', updated_at = now(), updated_by = null
   where q.kind = 'order' and q.amount = 0 and q.status in ('new', 'ready') and q.updated_at < now() - interval '3 days'
  returning q.id, q.shop_id, q.party_id, q.item;
end;
$$;
revoke execute on function public.kisan_expire_orders() from public, anon, authenticated;
grant execute on function public.kisan_expire_orders() to service_role;
