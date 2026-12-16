-- Kitting 360's own records (GRN bills and lines, dispatches, vendors, stock corrections, stock snapshot,
-- item images, max levels, TOC settings) were checked against "MAX ERP" rights only. Now
-- "Kitting 360 → add" may save them (and post stock), "Kitting 360 → view" may read them.
-- MAX ERP rights keep working as before. Editing / deleting a posted GRN or dispatch still needs "Kitting 360 → edit".
create or replace function maxerp.is_kit_coll(p_coll text) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select p_coll in ('grn','grnbills','dispatch','vendors','corrections','invsnap','itemimg','maxlevel','toc')
$$;

do $$
declare src text; n text;
begin
  src := pg_get_functiondef('public.maxerp_apply'::regproc);
  n := replace(src, 'if not app.has_perm(v_mod, ''add'') then',
                    'if not (app.has_perm(v_mod, ''add'') or (maxerp.is_kit_coll(v_coll) and app.has_perm(''kit'',''add''))) then');
  n := replace(n, 'if not (app.has_perm(''maxerp'',''add'') or app.has_perm(''jobber'',''add'') or app.has_perm(''qc'',''add'')) then',
                  'if not (app.has_perm(''maxerp'',''add'') or app.has_perm(''kit'',''add'') or app.has_perm(''jobber'',''add'') or app.has_perm(''qc'',''add'')) then');
  if n = src or n !~ 'is_kit_coll' or n !~ 'has_perm\(''kit'',''add''\) or app.has_perm\(''jobber''' then raise exception 'maxerp_apply: permission checks not found'; end if;
  execute n;
end $$;

create or replace function maxerp.can_read(p_coll text) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_perm(maxerp.coll_module(p_coll), 'view')
      or (maxerp.is_kit_coll(p_coll) and app.has_perm('kit','view'))
      or (p_coll in ('vendors','erp_supplier','erp_customer','srm_sup') and maxerp.can_open())
      or (p_coll = 'grn' and app.has_perm('qc','view'))
      or (p_coll = 'corrections' and app.has_perm('chg','view'))
      or (p_coll in ('erp_po','erp_pr','erp_pinv','erp_pay','grn','qc_lot') and app.has_perm('srm','view'))
$$;
