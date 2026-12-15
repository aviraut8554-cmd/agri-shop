-- The farmer cannot send the same UPI ref number twice (the same money would be added twice).
-- A ref already sent (and not marked "not received" or "no") or already on a payment in the khata is refused.
do $do$
declare
  d text;
begin
  d := pg_get_functiondef('public.farmer_submit(text,text,numeric,text,text,text,text,numeric,text)'::regprocedure);
  d := replace(d, '  insert into public.farmer_requests (', $chk$  if v_ref <> '' and (
       exists (select 1 from public.farmer_requests q
               where q.shop_id = v_shop and q.ref = v_ref and q.status not in ('not_received', 'rejected'))
    or exists (select 1 from public.records r
               where r.shop_id = v_shop and r.table_name = 'payments' and not r.deleted
                 and regexp_replace(coalesce(r.data ->> 'reference', ''), '\s', '', 'g') = v_ref)) then
    return jsonb_build_object('error', 'dup_ref');
  end if;

  insert into public.farmer_requests ($chk$);
  if position('dup_ref' in d) = 0 then
    raise exception 'farmer_submit body not as expected';
  end if;
  execute d;
end
$do$;
