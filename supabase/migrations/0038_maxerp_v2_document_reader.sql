-- MAX ERP v2 — photo reader (bills / GRNs / week-plan photos → Claude via the
-- maxerp-read edge function, source in supabase/functions/maxerp-read/).
-- Who may use it: people who may enter stock or plans — MAX ERP "add" or Kitting 360 "add".
create or replace function public.maxerp_can_read_documents() returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_perm('maxerp','add') or app.has_perm('kit','add')
$$;
revoke all on function public.maxerp_can_read_documents() from public, anon;
grant execute on function public.maxerp_can_read_documents() to authenticated;
