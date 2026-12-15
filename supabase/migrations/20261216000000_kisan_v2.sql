-- Kisan app, version 2: an optional 4-digit PIN per farmer, phone notifications,
-- and the shop's own name and icon on the farmer's home screen.

-- 1. PIN. The shop app keeps only a hash of the PIN (sha256 of "<farmer id>:<pin>") in the
--    farmer's record. 5 wrong tries lock that farmer's app for 15 minutes.
create table public.farmer_pin_tries (
  shop_id text not null references public.shops (id) on delete cascade,
  party_id text not null,
  fails integer not null default 0,
  locked_until timestamptz,
  primary key (shop_id, party_id)
);
alter table public.farmer_pin_tries enable row level security;
revoke all on public.farmer_pin_tries from anon, authenticated;

-- Who the token belongs to, and whether the PIN (when the shop asks for one) is right.
-- err is null when the farmer may see his app; otherwise pin_needed, pin_wrong, pin_locked or pin_not_set.
create or replace function public.kisan_auth(p_token text, p_pin text)
returns table (shop_id text, party jsonb, err text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_shop text;
  v_party jsonb;
  v_ask boolean;
  v_hash text;
  v_try public.farmer_pin_tries;
begin
  select k.shop_id, k.party into v_shop, v_party from public.kisan_party(p_token) k;
  if v_shop is null then
    return;
  end if;
  select coalesce((r.data -> 'kisanApp' ->> 'askPin')::boolean, false) into v_ask
    from public.records r where r.shop_id = v_shop and r.table_name = 'shops' and r.id = v_shop;
  if not coalesce(v_ask, false) then
    return query select v_shop, v_party, null::text;
    return;
  end if;
  v_hash := coalesce(v_party ->> 'portalPin', '');
  if v_hash = '' then
    return query select v_shop, v_party, 'pin_not_set'::text;
    return;
  end if;
  select * into v_try from public.farmer_pin_tries t where t.shop_id = v_shop and t.party_id = v_party ->> 'id';
  if v_try.locked_until is not null and v_try.locked_until > now() then
    return query select v_shop, v_party, 'pin_locked'::text;
    return;
  end if;
  if coalesce(p_pin, '') = '' then
    return query select v_shop, v_party, 'pin_needed'::text;
    return;
  end if;
  if p_pin ~ '^[0-9]{4}$'
     and encode(extensions.digest((v_party ->> 'id') || ':' || p_pin, 'sha256'), 'hex') = v_hash then
    delete from public.farmer_pin_tries t where t.shop_id = v_shop and t.party_id = v_party ->> 'id';
    return query select v_shop, v_party, null::text;
    return;
  end if;
  insert into public.farmer_pin_tries as t (shop_id, party_id, fails)
  values (v_shop, v_party ->> 'id', 1)
  on conflict on constraint farmer_pin_tries_pkey do update
    set fails = case when t.fails + 1 >= 5 then 0 else t.fails + 1 end,
        locked_until = case when t.fails + 1 >= 5 then now() + interval '15 minutes' else null end;
  return query select v_shop, v_party, 'pin_wrong'::text;
end;
$$;
revoke execute on function public.kisan_auth(text, text) from public, anon, authenticated;

drop function if exists public.farmer_portal(text, boolean);
drop function if exists public.farmer_submit(text, text, numeric, text, text, text, text, numeric);

create or replace function public.farmer_portal(p_token text, p_installed boolean default false, p_pin text default null)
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
  v_err text;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    select r.data into v_shopdata from public.records r where r.shop_id = v_shop and r.table_name = 'shops' and r.id = v_shop;
    return jsonb_build_object('error', 'pin', 'reason', v_err,
      'shop', jsonb_build_object('id', v_shop, 'name', coalesce(v_shopdata -> 'kisanApp' ->> 'name', v_shopdata ->> 'name', ''),
        'phone', coalesce(v_shopdata ->> 'phone', ''), 'logo', coalesce(v_shopdata -> 'kisanApp' ->> 'logo', ''),
        'color', coalesce(v_shopdata -> 'kisanApp' ->> 'color', ''), 'lang', coalesce(v_shopdata -> 'kisanApp' ->> 'lang', '')),
      'party', jsonb_build_object('name', split_part(coalesce(v_party ->> 'name', ''), ' ', 1)));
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
      'id', v_shop,
      'name', coalesce(v_shopdata ->> 'name', ''),
      'phone', coalesce(v_shopdata ->> 'phone', ''),
      'address', coalesce(v_shopdata ->> 'address', ''),
      'upiId', coalesce(v_shopdata ->> 'upiId', ''),
      'app', v_app - 'stockIds' - 'icons'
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
grant execute on function public.farmer_portal(text, boolean, text) to anon, authenticated;

-- 6. The farmer sends a payment proof or a booking.
create or replace function public.farmer_submit(
  p_token text,
  p_kind text,
  p_amount numeric,
  p_ref text default '',
  p_note text default '',
  p_screenshot text default null,
  p_post_id text default '',
  p_qty numeric default 0,
  p_pin text default null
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
  v_err text;
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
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
grant execute on function public.farmer_submit(text, text, numeric, text, text, text, text, numeric, text) to anon, authenticated;


-- 2. Phone notifications (web push). One row per phone that allowed notifications.
create table public.push_subs (
  endpoint text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
  shop_id text not null references public.shops (id) on delete cascade,
  party_id text not null,
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  lang text not null default 'mr' check (lang in ('en', 'hi', 'mr')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index push_subs_party_idx on public.push_subs (shop_id, party_id);
alter table public.push_subs enable row level security;
create policy "members read push" on public.push_subs
  for select to authenticated using (public.is_shop_member(shop_id));
revoke all on public.push_subs from anon, authenticated;
grant select (shop_id, party_id, created_at) on public.push_subs to authenticated;

-- What was already sent, so a reminder or offer never goes twice.
create table public.push_log (
  shop_id text not null references public.shops (id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (shop_id, key)
);
alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;

-- The farmer turns notifications on or off on this phone.
create or replace function public.farmer_push(p_token text, p_pin text, p_sub jsonb, p_on boolean, p_lang text default 'mr')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop text;
  v_party jsonb;
  v_err text;
  v_end text := coalesce(p_sub ->> 'endpoint', '');
begin
  select a.shop_id, a.party, a.err into v_shop, v_party, v_err from public.kisan_auth(p_token, p_pin) a;
  if v_shop is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_err is not null then
    return jsonb_build_object('error', 'pin', 'reason', v_err);
  end if;
  if v_end not like 'https://%' or length(v_end) > 1000 then
    return jsonb_build_object('error', 'bad_sub');
  end if;
  if not coalesce(p_on, false) then
    delete from public.push_subs s where s.endpoint = v_end and s.shop_id = v_shop;
    return jsonb_build_object('ok', true);
  end if;
  if coalesce(p_sub -> 'keys' ->> 'p256dh', '') = '' or coalesce(p_sub -> 'keys' ->> 'auth', '') = '' then
    return jsonb_build_object('error', 'bad_sub');
  end if;
  insert into public.push_subs as s (endpoint, shop_id, party_id, p256dh, auth, lang)
  values (v_end, v_shop, v_party ->> 'id', p_sub -> 'keys' ->> 'p256dh', p_sub -> 'keys' ->> 'auth',
          case when p_lang in ('en', 'hi', 'mr') then p_lang else 'mr' end)
  on conflict (endpoint) do update
    set shop_id = excluded.shop_id, party_id = excluded.party_id, p256dh = excluded.p256dh,
        auth = excluded.auth, lang = excluded.lang, updated_at = now();
  -- At most 5 phones per farmer: drop the oldest.
  delete from public.push_subs s where s.endpoint in (
    select s2.endpoint from public.push_subs s2
    where s2.shop_id = v_shop and s2.party_id = v_party ->> 'id'
    order by s2.updated_at desc offset 5);
  return jsonb_build_object('ok', true);
end;
$$;
grant execute on function public.farmer_push(text, text, jsonb, boolean, text) to anon, authenticated;

-- Keys for sending notifications; only the server's own functions can read them.
create or replace function public.kisan_secret(p_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret from vault.decrypted_secrets s
  where s.name = p_name and p_name in ('kisan_vapid_public', 'kisan_vapid_private', 'kisan_cron_key');
$$;
revoke execute on function public.kisan_secret(text) from public, anon, authenticated;
grant execute on function public.kisan_secret(text) to service_role;

-- The push server function checks the plan with kisan_on.
grant execute on function public.kisan_on(text) to service_role;

-- 3. Every day at 9:00 am India time (03:30 UTC): bill-date reminders on farmers' phones.
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.schedule('kisan-daily-reminders', '30 3 * * *', $job$
  select net.http_post(
    url := 'https://ifkxdgfciesiwkycicmy.supabase.co/functions/v1/kisan-push',
    body := jsonb_build_object('mode', 'cron', 'key', public.kisan_secret('kisan_cron_key')),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);
-- Secrets (kisan_vapid_public, kisan_vapid_private, kisan_cron_key) are put in the vault by hand,
-- never in this file.

-- 4. The push server function checks a farmer's own test request (token + PIN) with kisan_auth.
grant execute on function public.kisan_auth(text, text) to service_role;
