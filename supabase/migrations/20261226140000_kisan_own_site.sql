-- The farmer app moved to its own website (one address per shop). Notifications turned on in the old
-- app stop once the farmer turns them on in the new one, so he does not get each one twice.
do $do$
declare
  d text := pg_get_functiondef('public.farmer_push(text,text,jsonb,boolean,text)'::regprocedure);
begin
  if position('kisan-dukan' in d) = 0 then
    d := replace(d, '  delete from public.push_subs s where s.endpoint in (',
      '  -- turned on before the app moved to kisan-dukan (26 Dec 2026)
  delete from public.push_subs s
   where s.shop_id = v_shop and s.party_id = v_party ->> ''id'' and s.endpoint <> v_end
     and s.created_at < ''2026-12-26 14:00:00+00'';
  delete from public.push_subs s where s.endpoint in (');
    if position('kisan-dukan' in d) = 0 then
      raise exception 'farmer_push body not as expected';
    end if;
    execute d;
  end if;
end
$do$;
