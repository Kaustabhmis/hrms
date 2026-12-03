-- ============================================================================
-- MAX ERP v2 — the rest of the DEPL suite, and Kitting 360 purchase history.
-- Applied 2026-12-03 as migrations maxerp_v2_purchase_history(+_fix),
-- maxerp_v2_suite_modules and maxerp_v2_shared_lookups; consolidated here in
-- their final form. Already in the database.
--
--   Collection prefix → DEPL Admin module that guards it:
--     smp_ Sampark · job_ Jobber · qc_ LabQC · dcm_ Doc · iso_ ISO · chg_ Badlav · tly_ Tally · else MAX ERP
--   Shared lookups (read only): party masters for anyone in MAX ERP, goods receipts for LabQC,
--   stock corrections for Badlav. Only a Badlav admin can approve or reject a change request.
-- ============================================================================

-- ---------------------------------------------------- purchase history
create table if not exists maxerp.sku_purchase_map (sku text primary key, item_name text not null);
alter table maxerp.sku_purchase_map enable row level security;
revoke all on maxerp.sku_purchase_map from public, anon, authenticated;
insert into maxerp.sku_purchase_map (sku, item_name) values
  ('ST18001A', 'Stator Tor'),
  ('MP18001C', 'Motor Protector'),
  ('PS18002C', 'Phase Seperator Tor'),
  ('VL00001C', 'Varnish'),
  ('SW00018C', 'Solder Wire 18 Swg'),
  ('BC18001D', 'Back Cover Tor'),
  ('FC18001D', 'Front Cover Tor'),
  ('BR00001E', 'Bearing Retainer Tor'),
  ('CU18001E', 'Cushion Tor'),
  ('FL18001E', 'Felt Large Tor'),
  ('FL18002E', 'Felt Small Tor'),
  ('BB18001E', 'Bush Bearing Tor'),
  ('CI18001E', 'Circlip Tor'),
  ('SP18001E', 'Spacer Tor'),
  ('SR18038E', 'Scr 3/16 X 3/8'),
  ('BF18140I', 'Cr Buffer 140X140X20Mm'),
  ('BF18635I', 'Cr Buffer 635X160X20Mm'),
  ('BF18515I', 'Cr Buffer 515X160X10MM'),
  ('CN18001J', 'Cr Canopy Black'),
  ('FL18001M', 'False Cover/Back Cowl Far'),
  ('FL18002M', 'Cr False Cover Wall'),
  ('GP18022O', 'Cr Guard Back Pnt 18 Black'),
  ('GP18052O', 'Cr Guard Front Pnt 18 Black'),
  ('GT00001O', 'Guard Trim/lable'),
  ('HM01318P', 'Cr Hm Bag 13X18'),
  ('LK00001E', 'Cr Link'),
  ('MB18001E', 'Medium Bush Black'),
  ('OK18001E', 'Cr Oscillating Knob'),
  ('RR10002I', 'Cr Resin Outer Ribbon'),
  ('SR10005I', 'Cr Sticker Ident Note'),
  ('SR10006I', 'Cr Sticker Motor Rating'),
  ('WC13010I', 'Cr Warranty Card Wall'),
  ('WA18010E', 'Cr Washer 10MM Plain'),
  ('SR06951E', 'Scr Selftap 6 X 9.5'),
  ('WG20040F', 'Wire Guide'),
  ('PVC tube', 'PVC TUBE'),
  ('SR18002R', 'Cr Wood Screw Pvc Wall'),
  ('CS18001Q', 'Collet Sleeve Tor'),
  ('WA18005J', 'Washer 5 MM Plain'),
  ('FL18035Q', 'Flange 35'),
  ('SP18170', 'Spindle Parting 170 Tor'),
  ('TB18001', 'Top Base Mfg Crom'),
  ('PP08001', 'Cr Pivot Pin'),
  ('SR12050', 'TW Hing Axle Bolt M12X50'),
  ('IP18010', 'TW Indexing Pin'),
  ('SR01015', 'TW Scr M6 X 15 Hex Hd Black'),
  ('BK18002', 'Cr Metal Wall Bkt Pnt'),
  ('OK00001', 'De Ok Sticker'),
  ('GL18110G', 'GM Guard Label Sticker'),
  ('WC18102G', 'GM Warranty Card'),
  ('BW18000G', 'Bkt Wall Others'),
  ('MP18025G', 'GM Matt Poly Label 25 X 25'),
  ('ML75125G', 'GM Mrp Label 75 X 125'),
  ('LO18001G', 'GM Logo (Wall)'),
  ('TC18201G', 'TW Cap C White Nylon Pull Cord'),
  ('RS18002G', 'TW Rotary Switch 3 Point'),
  ('SC18001G', 'TW Supply Cord Clamp'),
  ('BT18000G', 'Bopp Tape'),
  ('SP18001S', 'Singer Warranty Card'),
  ('WS18001S', 'Singer Warranty Card Wall'),
  ('BB20077F', 'Bush Bearing 255'),
  ('WP20022F', 'Washer 6mm Plain'),
  ('GR20011F', 'Guard Ring Grey Far'),
  ('WC20SIN', 'Singer Warranty Card'),
  ('BR16001E', 'Bearing Retainer Tor'),
  ('FT16001E', 'Felt HS'),
  ('SCM450P', 'Scr M4 X 50'),
  ('WC1600J', 'Warranty Card Jivah'),
  ('WC20GM', 'GM Warranty Card'),
  ('HLC000', 'Hologram Crompton'),
  ('TEST 8', 'Copper Wire 36 Swg'),
  ('TEST 42', 'Cr Buffer 165X165X20MM'),
  ('TEST 81', 'Capacitor 2.25 Mfd')
on conflict (sku) do nothing;

create or replace function public.maxerp_purchase_history(p_days int default 90) returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v_from date; v_to date; v jsonb;
begin
  if not (app.has_perm('maxerp','view') or app.has_perm('kit','view')) then
    raise exception 'You do not have permission to see purchase history' using errcode = '42501';
  end if;
  v_to := app.today_ist();
  v_from := v_to - greatest(7, least(coalesce(p_days, 90), 400));
  with ph as (
    select coalesce(nullif(i.short_name,''), i.description) as nm, coalesce(vd.name, '—') as vendor, l.bill_date as d,
           l.qty::numeric as q, l.rate::numeric as r, coalesce(l.value, l.qty * l.rate)::numeric as val,
           coalesce(l.unit, i.stock_uom, '') as unit, coalesce(l.bill_no, '') as bill_no
    from public.expert_purchase_line l
    join public.item i on i.id = l.item_id
    left join public.vendor vd on vd.id = l.vendor_id
    where l.kind = 'PU' and l.bill_date between v_from and v_to and l.qty > 0),
  sv as (select nm, vendor, sum(q) q, count(*) n, sum(val) sp, min(r) mn, max(r) mx, (array_agg(r order by d desc))[1] lr, max(d) lt
         from ph group by nm, vendor),
  sm as (select nm, to_char(d, 'YYYY-MM') mo, sum(val) sq, sum(q) q from ph group by nm, 2),
  items as (
    select coalesce(jsonb_object_agg(n.nm, jsonb_build_object(
      's', (select jsonb_object_agg(vendor, jsonb_build_object('q', q, 'n', n2, 'sp', round(sp,2), 'mn', mn, 'mx', mx, 'lr', lr, 'lt', to_char(lt, 'DD/MM/YYYY')))
            from (select vendor, q, n as n2, sp, mn, mx, lr, lt from sv where sv.nm = n.nm) a),
      'm', (select jsonb_object_agg(mo, jsonb_build_object('sq', round(sq,2), 'q', q)) from sm where sm.nm = n.nm))), '{}'::jsonb) j
    from (select distinct nm from ph) n),
  raw as (
    select coalesce(jsonb_object_agg(nm, rows), '{}'::jsonb) j from (
      select nm, jsonb_agg(jsonb_build_array(to_char(d, 'DD/MM/YYYY'), vendor, q, r, unit, bill_no) order by d) rows from ph group by nm) y),
  mp as (
    select coalesce(jsonb_object_agg(sku, item_name), '{}'::jsonb) j from (
      select sku, item_name from maxerp.sku_purchase_map
      union all
      select s.sku_code, min(coalesce(nullif(i.short_name,''), i.description))
      from public.ims_sku s join public.item i on lower(coalesce(nullif(i.short_name,''), i.description)) = lower(s.item_name)
      where not exists (select 1 from maxerp.sku_purchase_map pm where pm.sku = s.sku_code)
      group by s.sku_code) z)
  select jsonb_build_object(
    'im', jsonb_build_object('from', to_char(v_from, 'DD/MM/YYYY'), 'to', to_char(v_to, 'DD/MM/YYYY'),
                             'rows', (select count(*) from ph), 'items', items.j, 'source', 'database'),
    'raw', raw.j, 'map', mp.j)
  into v from items, raw, mp;
  return v;
end $$;
revoke all on function public.maxerp_purchase_history(int) from public, anon;
grant execute on function public.maxerp_purchase_history(int) to authenticated;

-- ---------------------------------------------------- module guards
create or replace function maxerp.coll_module(p_coll text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when p_coll like 'smp\_%' then 'sampark' when p_coll like 'job\_%' then 'jobber' when p_coll like 'qc\_%' then 'qc'
    when p_coll like 'dcm\_%' then 'doc'     when p_coll like 'iso\_%' then 'iso'    when p_coll like 'chg\_%' then 'chg'
    when p_coll like 'tly\_%' then 'tally'   else 'maxerp' end
$$;
create or replace function maxerp.can_open() returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_perm('maxerp','view') or app.has_perm('sampark','view') or app.has_perm('jobber','view') or app.has_perm('qc','view')
      or app.has_perm('doc','view') or app.has_perm('iso','view') or app.has_perm('chg','view') or app.has_perm('tally','view')
$$;
create or replace function maxerp.can_read(p_coll text) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_perm(maxerp.coll_module(p_coll), 'view')
      or (p_coll in ('vendors','erp_supplier','erp_customer') and maxerp.can_open())
      or (p_coll = 'grn' and app.has_perm('qc','view'))
      or (p_coll = 'corrections' and app.has_perm('chg','view'))
$$;
revoke all on function maxerp.can_open(), maxerp.coll_module(text), maxerp.can_read(text) from public, anon;
grant execute on function maxerp.can_open(), maxerp.coll_module(text), maxerp.can_read(text) to authenticated;

drop policy if exists read_maxerp on maxerp.docs;
create policy read_maxerp on maxerp.docs for select to authenticated using ((select maxerp.can_read(coll)));
drop policy if exists read_maxerp on maxerp.stock_moves;
create policy read_maxerp on maxerp.stock_moves for select to authenticated using ((select maxerp.can_open()));
