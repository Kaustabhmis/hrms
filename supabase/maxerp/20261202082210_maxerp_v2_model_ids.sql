-- ============================================================================
-- MAX ERP v2: Kitting 360's master (the shape of its data.json), read live from
-- the IMS tables, with Kitting 360's own model ids (see maxerp.model_map).
-- Applied 2026-12-02 as migrations maxerp_v2_model_ids, maxerp_v2_model_map and
-- maxerp_v2_fix_search_path; consolidated here in their final form.
-- ============================================================================

-- Kitting 360's own model ids, matched to the IMS models by sheet order
-- (all 117 BOMs verified identical, line count and quantities, position by position).
create table if not exists maxerp.model_map (db_id int primary key references public.ims_model(id) on delete cascade, k360_id text not null unique);
alter table maxerp.model_map enable row level security;
revoke all on maxerp.model_map from public, anon, authenticated;
insert into maxerp.model_map (db_id, k360_id)
select mo.id, k.id from (select id, row_number() over (order by col_order) rn from public.ims_model) mo
join unnest(array['CRO18-PFCB','CRO18-PFMB','CRO18-WFCB','CRO18-WFMB','GOL18-PFCB','GOL18-PFMB','GOL18-WFCB','GOL18-WFMB','SIN18-PFCB','SIN18-PFMB','SIN18-WFCB','SIN18-WFMB','LUK18-PFCB','LUK18-PFMB','LUK18-WFCB','LUK18-WFMB','KET20-PFMBWOOS','GOL20-PFMBWOOS','GOL20-PFGWOOSC','CRO18-PFCBSWIT','CRO18-PFMBSWIT','SIN20-PFMGWOOS','SIN18-POLARMOT','KWW18-PFMB','KWW18-WFMB','KWW18-PFCB','KWW18-WFCB','KWW18-16HSMOTO','KWW18-NSMOTOR','KWW18-MISGREY2','KWW18-COSCO20P','KWW18-JIVAH20P','KET20-PFGWOOSC','CRO20-PFGWOOSC','GOL18-PFCBSWIT','GOL18-PFMBSWIT','GOL18-BARSHA20','GOL18-FAME20','CRO18-WFCB-2','CRO18-WFMB-2','CRO20-PFGWOOSC-2','KWW18-PFCB-2','KWW18-PFMB-2','KWW18-WFCB-2','KWW18-WFMB-2','GOL18-WFCB-2','GOL18-WFMB-2','SIN18-PFCB-2','SIN18-PFMB-2','SIN18-WFCB-2','SIN18-WFMB-2','LUK18-PFCB-2','LUK18-PFMB-2','LUK18-WFCB-2','LUK18-WFMB-2','FAR-PFMB','FAR-PFMOONSH','1616-PFCBSILV','1616-PFMBYELL','1616-PFCBSILV-2','1616-PFMBYELL-2','CRO18-PFCB-2','CRO18-PFMB-2','CRO18-WFCB-3','CRO18-WFMB-3','CRO18-PFCB-3','HAV18-PFMBORPF','HAV18-WFCB','HAV18-WFMB','SIN18-PFCB-3','SIN18-PFMB-3','SIN18-WFCB-3','SIN18-WFMB-3','LUK18-PFCB-3','LUK18-PFMB-3','LUK18-WFCB-3','LUK18-WFMB-3','KWW18-PFCB-3','KWW18-PFMB-3','KWW18-WFCB-3','KWW18-WFMB-3','REL18-PFCB','REL18-PFMB','REL18-WFCB','REL18-WFMB','ORI18-PFCB','ORI18-PFMB','ORI18-WFCB','ORI18-WFMB','ALM18-PFCB','ALM18-PFMB','ALM18-WFCB','ALM18-WFMB','CRO20-PFGWOOSC-3','CRO20-PFGWITHO','GOL20-PFGWOOSC-2','GOL20-PFGWITHO','GOL20-PFGWOOSC-3','GOL20-PFGWITHO-2','SIN20-PFGWOOSC','SIN20-PFGWITHO','SIN20-PFGWOOSC-2','SIN20-PFGWITHO-2','KET20-PFMBWOOS-2','BAR20-PFGWOOSC','FAM20-PFGWOOSC','CIN20-PFGWOOSC','BED20-PFGWOOSC','BAD20-PFGWOOSC','PRA20-PFGWOOSC','PRI20-PFGWOOSC','BAR20-PFGWOOSC-2','SPA20-PFGWOOSC','SPA18-PFGWOOSC','SON20-PFGWOOSC','ALM20-PFGWOOSC','SPA20-PFGWOOSC-2']) with ordinality k(id, rn) on k.rn = mo.rn
on conflict (db_id) do nothing;

-- Model ids: the recorded Kitting 360 id; for a model added to the IMS later, a generated one
-- (first 3 letters of the brand + size + '-' + first 8 letters/digits of the variant, -2, -3 … for repeats).
create or replace function maxerp.model_ids()
returns table (db_id int, mid text, size_txt text)
language sql stable security definer set search_path = public as $$
  with m as (
    select mo.id, mo.col_order,
           coalesce(substring(mo.brand from '\d+'), substring(mo.size from '\d+'), '') as sz,
           upper(substr(regexp_replace(mo.brand, '[^A-Za-z]', '', 'g'), 1, 3)) as br,
           upper(substr(regexp_replace(mo.variant, '[^A-Za-z0-9]', '', 'g'), 1, 8)) as va
    from public.ims_model mo),
  b as (select m.*, br || sz || '-' || va as base_id from m),
  g as (select id, col_order, sz, base_id || case when row_number() over (partition by base_id order by col_order) > 1
                                     then '-' || row_number() over (partition by base_id order by col_order) else '' end as gen from b)
  select g.id, coalesce(mm.k360_id, case when exists (select 1 from maxerp.model_map x where x.k360_id = g.gen) then g.gen || '-N' || g.id else g.gen end), g.sz
  from g left join maxerp.model_map mm on mm.db_id = g.id
$$;
revoke all on function maxerp.model_ids() from public, anon, authenticated;

create or replace function public.maxerp_master() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v jsonb;
begin
  if not app.has_perm('maxerp','view') then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  with st as (select * from maxerp.ims_stock(null)),
  comps as (
    select jsonb_object_agg(s.sku_code, jsonb_build_object(
      'name', s.item_name, 'stock', coalesce(st.qty,0), 'uom', coalesce(s.uom,''), 'cat', coalesce(s.category,''),
      'lead', coalesce(s.lead_time,0), 'dLow', coalesce(s.adu_low,0), 'dNorm', coalesce(s.adu_normal,0), 'dPeak', coalesce(s.adu_peak,0),
      'safety', coalesce(s.safety_factor,1),
      'max', coalesce(s.adu_peak,0) * coalesce(s.lead_time,0) * coalesce(s.safety_factor,1),
      'rate', s.rate, 'vendor', s.vendor_name)) c
    from public.ims_sku s left join st on st.sku = s.sku_code where s.is_active),
  models as (
    select jsonb_agg(jsonb_build_object(
      'id', i.mid, 'fg', '', 'name', mo.brand || ' ' || mo.variant, 'brand', mo.brand,
      'size', i.size_txt, 'config', mo.variant, 'dbId', mo.id,
      'bom', coalesce((select jsonb_agg(jsonb_build_object('sku', coalesce(p.sku_code, 'NOSKU-' || left(regexp_replace(p.part_name,'\W','','g'),10)),
                                                            'item', p.part_name, 'unit', coalesce(p.unit,''), 'qty', b.qty_per) order by p.row_order)
                       from public.ims_bom b join public.ims_bom_part p on p.id = b.part_id
                       where b.model_id = mo.id and b.qty_per > 0), '[]'::jsonb)) order by mo.col_order) ms
    from public.ims_model mo join maxerp.model_ids() i on i.db_id = mo.id)
  select jsonb_build_object(
    'meta', jsonb_build_object('stockSheet', 'IMS (database)', 'stockField', 'opening + inward - consumption, plus MAX ERP movements',
                               'synced', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' IST', 'source', 'database'),
    'components', coalesce(comps.c, '{}'::jsonb), 'models', coalesce(models.ms, '[]'::jsonb))
  into v from comps, models;
  return v;
end $$;
revoke all on function public.maxerp_master() from public, anon;
grant execute on function public.maxerp_master() to authenticated;

alter function maxerp.tg_append_only() set search_path = pg_catalog;
