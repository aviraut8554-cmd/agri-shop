-- Three paid plans: starter, pro, promax (old "basic" becomes "starter").
update public.shops set plan = 'starter' where plan = 'basic';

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
  if p_plan not in ('trial', 'starter', 'pro', 'promax') then
    raise exception 'Unknown plan';
  end if;
  update public.shops
  set plan = p_plan, active = p_active, trial_ends_at = p_trial_ends_at,
      paid_until = p_paid_until, contact_note = coalesce(p_note, '')
  where id = p_id;
end;
$$;
