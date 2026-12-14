-- Kisan app (farmer PWA, Pro Max).
-- A farmer opens a private link (a random token saved on his khata record).
-- Two functions, callable without login, do everything the farmer can:
--   farmer_portal(token): read his own khata, bills, the shop's live posts and stock.
--   farmer_submit(...):  send "I paid by UPI" (ref no + optional screenshot) or a booking.
-- Requests land in farmer_requests, which only the shop's members can read and answer.

-- 1. Posts (banners, offers, videos, notices, bookings) sync like other shop records.
alter table public.records drop constraint records_table_name_check;
alter table public.records add constraint records_table_name_check check (table_name = any (array[
  'shops', 'users', 'products', 'batches', 'stockMoves', 'parties', 'sales', 'purchases', 'returns',
  'payments', 'expenses', 'dayClosings', 'licences', 'audit', 'devices', 'adjustments', 'estimates',
  'purchaseOrders', 'schemes', 'posChecks', 'posts'
]));

-- Only the owner publishes what farmers see.
create or replace function public.check_posts_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.table_name <> 'posts' or (select auth.uid()) is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.data = new.data and old.deleted = new.deleted then
    return new;
  end if;
  if not public.is_shop_owner(new.shop_id) then
    raise exception 'Only the owner can change what farmers see';
  end if;
  return new;
end;
$$;
create trigger records_posts_owner before insert or update on public.records
  for each row when (new.table_name = 'posts') execute function public.check_posts_write();

-- Fast lookup of a farmer by his link token.
create index records_portal_token_idx on public.records ((data ->> 'portalToken'))
  where table_name = 'parties' and data ? 'portalToken';
-- Fast lookup of one farmer's bills, payments, returns and adjustments.
create index records_party_idx on public.records (shop_id, table_name, (data ->> 'partyId'))
  where table_name in ('sales', 'payments', 'returns', 'adjustments');

-- 2. What farmers send.
create table public.farmer_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id text not null references public.shops (id) on delete cascade,
  party_id text not null,
  party_name text not null default '',
  kind text not null check (kind in ('payment', 'booking')),
  status text not null default 'new' check (status in ('new', 'received', 'not_received', 'accepted', 'ready', 'done', 'rejected')),
  amount numeric not null default 0 check (amount >= 0 and amount <= 10000000),
  ref text not null default '' check (length(ref) <= 40),
  note text not null default '' check (length(note) <= 300),
  screenshot text check (screenshot is null or (length(screenshot) <= 450000 and screenshot like 'data:image/%')),
  post_id text not null default '',
  item text not null default '' check (length(item) <= 120),
  qty numeric not null default 0 check (qty >= 0 and qty <= 100000),
  advance numeric not null default 0 check (advance >= 0),
  reply text not null default '' check (length(reply) <= 300),
  payment_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index farmer_requests_shop_idx on public.farmer_requests (shop_id, status, created_at desc);
create index farmer_requests_party_idx on public.farmer_requests (shop_id, party_id, created_at desc);
alter table public.farmer_requests enable row level security;
create policy "members read requests" on public.farmer_requests
  for select to authenticated using (public.is_shop_member(shop_id));
create policy "members answer requests" on public.farmer_requests
  for update to authenticated using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id));
-- Members may only change the answer, never what the farmer sent.
revoke insert, update, delete on public.farmer_requests from anon, authenticated;
grant select on public.farmer_requests to authenticated;
grant update (status, reply, payment_id, updated_at, updated_by) on public.farmer_requests to authenticated;

-- 3. Who has opened the app (for the dealer's counts).
create table public.farmer_app_seen (
  shop_id text not null references public.shops (id) on delete cascade,
  party_id text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  opens integer not null default 1,
  installed boolean not null default false,
  primary key (shop_id, party_id)
);
alter table public.farmer_app_seen enable row level security;
create policy "members read seen" on public.farmer_app_seen
  for select to authenticated using (public.is_shop_member(shop_id));
revoke insert, update, delete on public.farmer_app_seen from anon, authenticated;
grant select on public.farmer_app_seen to authenticated;

-- 4. Shared checks for the two public functions.
create or replace function public.kisan_party(p_token text)
returns table (shop_id text, party jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select r.shop_id, r.data from public.records r
  where length(coalesce(p_token, '')) >= 20
    and r.table_name = 'parties' and r.data ? 'portalToken'
    and r.data ->> 'portalToken' = p_token
    and not r.deleted
    and coalesce(r.data ->> 'type', '') = 'farmer'
  limit 1;
$$;
revoke execute on function public.kisan_party(text) from public, anon, authenticated;

-- The app is on when the shop can be used, its plan includes it (Pro Max or trial),
-- and the owner has not switched it off.
create or replace function public.kisan_on(p_shop text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.shops s
    left join public.records r on r.shop_id = s.id and r.table_name = 'shops' and r.id = s.id
    where s.id = p_shop
      and public.shop_usable(s)
      and s.plan in ('promax', 'trial')
      and coalesce(r.data -> 'features' ->> 'kisanApp', '1') <> '0'
  );
$$;
revoke execute on function public.kisan_on(text) from public, anon, authenticated;

-- 5. Everything the farmer's screens show, in one call.
create or replace function public.farmer_portal(p_token text, p_installed boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_pid text;
  v_shopdata jsonb;
  v_app jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_stock jsonb := '[]'::jsonb;
begin
  select k.shop_id, k.party into v_shop, v_party from public.kisan_party(p_token) k;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  v_pid := v_party ->> 'id';
  select r.data into v_shopdata from public.records r where r.shop_id = v_shop and r.table_name = 'shops' and r.id = v_shop;
  v_app := coalesce(v_shopdata -> 'kisanApp', '{}'::jsonb);
  if not public.kisan_on(v_shop) then
    return jsonb_build_object('error', 'off', 'shop', jsonb_build_object(
      'name', coalesce(v_shopdata ->> 'name', ''), 'phone', coalesce(v_shopdata ->> 'phone', '')));
  end if;

  insert into public.farmer_app_seen as f (shop_id, party_id, installed)
  values (v_shop, v_pid, coalesce(p_installed, false))
  on conflict (shop_id, party_id) do update
    set last_seen = now(), opens = f.opens + 1, installed = f.installed or coalesce(p_installed, false);

  if coalesce((v_app ->> 'showStock')::boolean, false) and jsonb_typeof(v_app -> 'stockIds') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.data ->> 'name',
             'rate', case when coalesce((v_app ->> 'showRates')::boolean, false) then (p.data ->> 'saleRate')::numeric end,
             'inStock', coalesce((select sum((m.data ->> 'qty')::numeric) from public.records m
                                  where m.shop_id = v_shop and m.table_name = 'stockMoves' and not m.deleted
                                    and m.data ->> 'productId' = p.id), 0) > 0
           ) order by p.data ->> 'name'), '[]'::jsonb)
      into v_stock
      from public.records p
     where p.shop_id = v_shop and p.table_name = 'products' and not p.deleted
       and p.id in (select jsonb_array_elements_text(v_app -> 'stockIds'));
  end if;

  return jsonb_build_object(
    'shop', jsonb_build_object(
      'name', coalesce(v_shopdata ->> 'name', ''),
      'phone', coalesce(v_shopdata ->> 'phone', ''),
      'address', coalesce(v_shopdata ->> 'address', ''),
      'upiId', coalesce(v_shopdata ->> 'upiId', ''),
      'app', v_app - 'stockIds'
    ),
    'party', jsonb_build_object(
      'id', v_pid, 'name', v_party ->> 'name', 'nameLocal', coalesce(v_party ->> 'nameLocal', ''),
      'village', coalesce(v_party ->> 'village', ''), 'type', 'farmer',
      'openingBalance', coalesce((v_party ->> 'openingBalance')::numeric, 0),
      'createdAt', v_party ->> 'createdAt', 'marketingOk', coalesce((v_party ->> 'marketingOk')::int, 0)
    ),
    'sales', coalesce((select jsonb_agg(r.data) from public.records r
      where r.shop_id = v_shop and r.table_name = 'sales' and r.data ->> 'partyId' = v_pid and not r.deleted), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(r.data) from public.records r
      where r.shop_id = v_shop and r.table_name = 'payments' and r.data ->> 'partyId' = v_pid and not r.deleted), '[]'::jsonb),
    'returns', coalesce((select jsonb_agg(r.data) from public.records r
      where r.shop_id = v_shop and r.table_name = 'returns' and r.data ->> 'partyId' = v_pid and not r.deleted), '[]'::jsonb),
    'adjustments', coalesce((select jsonb_agg(r.data) from public.records r
      where r.shop_id = v_shop and r.table_name = 'adjustments' and r.data ->> 'partyId' = v_pid and not r.deleted), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(r.data order by r.data ->> 'createdAt' desc) from public.records r
      where r.shop_id = v_shop and r.table_name = 'posts' and not r.deleted
        and r.data ->> 'status' = 'live'
        and coalesce(nullif(r.data ->> 'from', ''), '1900-01-01')::date <= v_today
        and coalesce(nullif(r.data ->> 'till', ''), '2999-12-31')::date >= v_today), '[]'::jsonb),
    'stock', v_stock,
    'requests', coalesce((select jsonb_agg(jsonb_build_object(
        'id', q.id, 'kind', q.kind, 'status', q.status, 'amount', q.amount, 'ref', q.ref, 'note', q.note,
        'item', q.item, 'qty', q.qty, 'advance', q.advance, 'reply', q.reply, 'postId', q.post_id,
        'createdAt', q.created_at, 'updatedAt', q.updated_at) order by q.created_at desc)
      from (select * from public.farmer_requests q0 where q0.shop_id = v_shop and q0.party_id = v_pid
            order by q0.created_at desc limit 50) q), '[]'::jsonb)
  );
end;
$$;
grant execute on function public.farmer_portal(text, boolean) to anon, authenticated;

-- 6. The farmer sends a payment proof or a booking.
create or replace function public.farmer_submit(
  p_token text,
  p_kind text,
  p_amount numeric,
  p_ref text default '',
  p_note text default '',
  p_screenshot text default null,
  p_post_id text default '',
  p_qty numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_post jsonb;
  v_item text := '';
  v_id uuid;
  v_ref text := regexp_replace(coalesce(p_ref, ''), '\s', '', 'g');
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select k.shop_id, k.party into v_shop, v_party from public.kisan_party(p_token) k;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if not public.kisan_on(v_shop) then
    return jsonb_build_object('error', 'off');
  end if;
  if p_kind not in ('payment', 'booking') then
    return jsonb_build_object('error', 'bad_kind');
  end if;
  if (select count(*) from public.farmer_requests q
      where q.shop_id = v_shop and q.party_id = v_party ->> 'id' and q.status = 'new') >= 10 then
    return jsonb_build_object('error', 'too_many');
  end if;
  if p_screenshot is not null and (length(p_screenshot) > 450000 or p_screenshot not like 'data:image/%') then
    return jsonb_build_object('error', 'bad_screenshot');
  end if;
  if length(v_ref) > 40 or length(coalesce(p_note, '')) > 300 then
    return jsonb_build_object('error', 'too_long');
  end if;

  if p_kind = 'payment' then
    if coalesce(p_amount, 0) <= 0 or p_amount > 10000000 then
      return jsonb_build_object('error', 'bad_amount');
    end if;
    if v_ref !~ '^[A-Za-z0-9]{6,40}$' then
      return jsonb_build_object('error', 'bad_ref');
    end if;
  else
    select r.data into v_post from public.records r
    where r.shop_id = v_shop and r.table_name = 'posts' and r.id = p_post_id and not r.deleted
      and r.data ->> 'kind' = 'booking' and r.data ->> 'status' = 'live'
      and coalesce(nullif(r.data ->> 'till', ''), '2999-12-31')::date >= v_today;
    if v_post is null then
      return jsonb_build_object('error', 'booking_closed');
    end if;
    if coalesce(p_qty, 0) <= 0 or (coalesce((v_post ->> 'maxQty')::numeric, 0) > 0 and p_qty > (v_post ->> 'maxQty')::numeric) then
      return jsonb_build_object('error', 'bad_qty');
    end if;
    if coalesce(p_amount, 0) > 0 and v_ref !~ '^[A-Za-z0-9]{6,40}$' then
      return jsonb_build_object('error', 'bad_ref');
    end if;
    v_item := left(coalesce(v_post ->> 'itemName', v_post ->> 'title', ''), 120);
  end if;

  insert into public.farmer_requests (shop_id, party_id, party_name, kind, amount, ref, note, screenshot, post_id, item, qty, advance)
  values (
    v_shop, v_party ->> 'id', coalesce(v_party ->> 'name', ''), p_kind,
    case when p_kind = 'payment' then p_amount else 0 end,
    v_ref, coalesce(p_note, ''), p_screenshot,
    case when p_kind = 'booking' then p_post_id else '' end,
    v_item,
    case when p_kind = 'booking' then p_qty else 0 end,
    case when p_kind = 'booking' then greatest(coalesce(p_amount, 0), 0) else 0 end
  )
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;
grant execute on function public.farmer_submit(text, text, numeric, text, text, text, text, numeric) to anon, authenticated;

-- The shop list shows whether a screenshot was sent without downloading it.
alter table public.farmer_requests add column has_screenshot boolean generated always as (screenshot is not null) stored;

-- The posts trigger is never called directly.
revoke execute on function public.check_posts_write() from public, anon, authenticated;
