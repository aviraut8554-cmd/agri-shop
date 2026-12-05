-- A column-level revoke does not override the table-level grant, so restrict
-- updates on shops to the name column explicitly.
revoke update on public.shops from authenticated, anon;
grant update (name) on public.shops to authenticated;
