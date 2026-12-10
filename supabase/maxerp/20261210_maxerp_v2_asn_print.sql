-- ASN print with QR: one read function for the printed ASN page and the QR → GRN screen.
--  * By its share token (24+ random characters, stored on the ASN when it is dispatched):
--    anyone with the link, signed in or not — the supplier prints it, the QR on it opens it.
--  * By ASN number: signed-in people with SRM view, Kitting 360 add or MAX ERP add.
-- Only dispatched (submitted, not cancelled) ASNs are returned.
create or replace function public.maxerp_asn_get(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare d jsonb; s jsonb; sup jsonb; k text := trim(coalesce(p_key, ''));
begin
  if length(k) >= 24 then
    select x.data || jsonb_build_object('_id', x.id) into d from maxerp.docs x
     where x.coll = 'srm_asn' and x.data->>'pubToken' = k and (x.data->>'docstatus') = '1';
  end if;
  if d is null and auth.uid() is not null and k <> ''
     and (app.has_perm('srm','view') or app.has_perm('kit','add') or app.has_perm('maxerp','add')) then
    select x.data || jsonb_build_object('_id', x.id) into d from maxerp.docs x
     where x.coll = 'srm_asn' and upper(x.data->>'name') = upper(k) and (x.data->>'docstatus') = '1';
  end if;
  if d is null then raise exception 'ASN not found, or not dispatched yet. Check the QR / ASN number.' using errcode = 'P0002'; end if;
  select x.data into s from maxerp.docs x where x.coll = 'erp_settings' and x.id = 'main';
  select x.data into sup from maxerp.docs x where x.coll = 'srm_sup' and x.data->>'key' = d->>'supplierKey' limit 1;
  return jsonb_build_object('asn', d - 'pubToken',
    'company', jsonb_build_object('name', s->>'company', 'address', s->>'address', 'gstin', s->>'gstin'),
    'supplier', jsonb_build_object('email', sup->>'email', 'phone', sup->>'phone', 'gstin', coalesce(nullif(d->>'supplierGstin',''), sup->>'gstin'), 'address', sup->>'address'),
    'received', exists (select 1 from maxerp.docs g where g.coll in ('grn','grnbills') and g.data->>'asn' = d->>'name' and coalesce(g.data->>'status','') <> 'rejected'));
end $$;
revoke all on function public.maxerp_asn_get(text) from public;
grant execute on function public.maxerp_asn_get(text) to anon, authenticated;
