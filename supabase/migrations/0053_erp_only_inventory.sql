-- One source: MAX ERP. The old IMS (inventory sheets and the ims_* stock it fed) and the IMS_ERP
-- item-master sheet import are retired.
--  * Stock = the stock movements entered in MAX ERP (receipts, issues, dispatches, corrections).
--    (Checked before this change: no MAX ERP item code had a non-zero IMS figure, so no stock changes.)
--  * Items, fans and BOM = MAX ERP's own item master (maxerp.item / fan / bom), kept in BOM → Items / BOMs.
-- The old public.ims_* tables are left untouched as history; nothing in MAX ERP reads them any more.

create or replace function maxerp.current_stock(p_sku text) returns numeric
language sql stable security definer set search_path = public, maxerp as $$
  select coalesce((select sum(qty) from maxerp.stock_moves where sku = p_sku), 0)
$$;

create or replace function public.maxerp_master() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v jsonb;
begin
  if not maxerp.can_open() then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  with mv as (select sku, sum(qty) q from maxerp.stock_moves group by sku),
  comps as (
    select jsonb_object_agg(i.code, jsonb_build_object(
      'name', i.name, 'stock', coalesce(mv.q,0), 'uom', coalesce(i.uom,''), 'cat', coalesce(i.category,''),
      'lead', 0, 'dLow', 0, 'dNorm', 0, 'dPeak', 0, 'safety', 1, 'max', 0, 'rate', null, 'vendor', null)) c
    from maxerp.item i left join mv on mv.sku = i.code),
  models as (
    select jsonb_agg(jsonb_build_object(
      'id', f.code, 'fg', f.code, 'name', f.name, 'brand', coalesce(nullif(f.brand,''), f.name), 'size', coalesce(f.size,''), 'config', coalesce(f.config,''),
      'bom', coalesce((select jsonb_agg(jsonb_build_object('sku', b.item_code, 'item', i.name, 'unit', coalesce(i.uom,''), 'qty', b.qty) order by b.item_code)
                       from maxerp.bom b join maxerp.item i on i.code = b.item_code where b.fan_code = f.code), '[]'::jsonb)) order by f.col_order) ms
    from maxerp.fan f)
  select jsonb_build_object(
    'meta', jsonb_build_object('stockSheet', 'MAX ERP (database)', 'stockField', 'stock movements entered in MAX ERP',
                               'synced', to_char(now() at time zone 'Asia/Kolkata', 'DD-Mon-YYYY HH24:MI') || ' IST',
                               'source', 'database', 'master', 'erp'),
    'components', coalesce(comps.c, '{}'::jsonb), 'models', coalesce(models.ms, '[]'::jsonb))
  into v from comps, models;
  return v;
end $$;

-- maxerp_load: the per-item stock it sends is the ERP movements only
do $$
declare src text; n text;
begin
  src := pg_get_functiondef('public.maxerp_load'::regproc);
  n := replace(src, 'coalesce((select qty from maxerp.ims_stock(mv.sku)), 0) + mv.q as qty', 'mv.q as qty');
  if n = src then raise exception 'maxerp_load: IMS stock expression not found'; end if;
  execute n;
  -- purchase history: item-name mapping no longer goes through the IMS sku list
  src := pg_get_functiondef('public.maxerp_purchase_history'::regproc);
  n := regexp_replace(src, '\s+union all\s+select s\.sku_code, .*?group by s\.sku_code', '', 's');
  if n = src then raise exception 'maxerp_purchase_history: IMS mapping not found'; end if;
  execute n;
end $$;

drop function if exists public.maxerp_ims_after_cutover();
drop function if exists public.maxerp_import_master(jsonb);
drop function if exists maxerp.ims_stock(text);
drop function if exists maxerp.ims_cutover();
delete from maxerp.config where key = 'ims_cutover';
