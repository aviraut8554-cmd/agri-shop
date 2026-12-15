-- WhatsApp Business API reminders (Pro Max): settings, server-only token, send log.
-- Applied on the project as "wa_api_reminders" and "wa_secrets_allowed".
create table if not exists public.wa_settings (
  shop_id text primary key references public.shops(id) on delete cascade,
  mode text not null default 'platform' check (mode in ('platform', 'own')),
  daily_cap int not null default 25 check (daily_cap between 1 and 300),
  own_phone_id text not null default '',
  own_template text not null default '',
  own_lang text not null default 'hi',
  own_token_set boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.wa_settings enable row level security;
create policy "members read wa settings" on public.wa_settings for select to authenticated
  using (exists (select 1 from public.shop_members m where m.shop_id = wa_settings.shop_id and m.user_id = (select auth.uid())));
revoke insert, update, delete on public.wa_settings from anon, authenticated;

create table if not exists public.wa_tokens (
  shop_id text primary key references public.shops(id) on delete cascade,
  token text not null
);
alter table public.wa_tokens enable row level security;
revoke all on public.wa_tokens from anon, authenticated;

create table if not exists public.wa_log (
  id bigserial primary key,
  shop_id text not null references public.shops(id) on delete cascade,
  party_id text not null default '',
  phone text not null default '',
  via text not null default '',
  status text not null,
  error text not null default '',
  wamid text not null default '',
  amount numeric not null default 0,
  sent_at timestamptz not null default now()
);
create index if not exists wa_log_shop_day on public.wa_log (shop_id, sent_at desc);
alter table public.wa_log enable row level security;
create policy "members read wa log" on public.wa_log for select to authenticated
  using (exists (select 1 from public.shop_members m where m.shop_id = wa_log.shop_id and m.user_id = (select auth.uid())));
revoke insert, update, delete on public.wa_log from anon, authenticated;

create or replace function public.wa_save(p_shop text, p_mode text, p_cap int, p_phone_id text, p_template text, p_lang text, p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.shop_members m where m.shop_id = p_shop and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only the owner can change WhatsApp settings';
  end if;
  insert into public.wa_settings (shop_id, mode, daily_cap, own_phone_id, own_template, own_lang, updated_at)
  values (p_shop, p_mode, greatest(1, least(300, coalesce(p_cap, 25))), coalesce(trim(p_phone_id), ''), coalesce(trim(p_template), ''), coalesce(nullif(trim(p_lang), ''), 'hi'), now())
  on conflict (shop_id) do update set mode = excluded.mode, daily_cap = excluded.daily_cap, own_phone_id = excluded.own_phone_id,
    own_template = excluded.own_template, own_lang = excluded.own_lang, updated_at = now();
  if coalesce(trim(p_token), '') <> '' then
    insert into public.wa_tokens (shop_id, token) values (p_shop, trim(p_token))
    on conflict (shop_id) do update set token = excluded.token;
    update public.wa_settings set own_token_set = true where shop_id = p_shop;
  end if;
end $$;
revoke all on function public.wa_save(text, text, int, text, text, text, text) from public, anon;
grant execute on function public.wa_save(text, text, int, text, text, text, text) to authenticated;

-- Platform number secrets live in the vault (never in files): wa_platform_phone_id,
-- wa_platform_token, wa_platform_template, wa_platform_lang, wa_graph_version.
create or replace function public.kisan_secret(p_name text) returns text
language sql security definer set search_path = public, vault as $$
  select s.decrypted_secret from vault.decrypted_secrets s
  where s.name = p_name and p_name in ('kisan_vapid_public', 'kisan_vapid_private', 'kisan_cron_key',
    'wa_platform_phone_id', 'wa_platform_token', 'wa_platform_template', 'wa_platform_lang', 'wa_graph_version');
$$;
revoke all on function public.kisan_secret(text) from public, anon, authenticated;
grant execute on function public.kisan_secret(text) to service_role;
