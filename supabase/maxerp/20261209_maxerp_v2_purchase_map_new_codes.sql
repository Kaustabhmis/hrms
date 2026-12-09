-- Audit 2026-12-09: Vendor Analysis for the IMS_ERP item codes.
-- Purchase bills (public.expert_purchase_line) name items the Expert way; the
-- map that ties a stock code to those names only knew the old IMS SKUs. It now
-- also ties the 11-digit codes:
--   1. through the item links kept on the Masters screen (core.item_aliases),
--      to an Expert item code or to an old IMS SKU that is already mapped;
--   2. where the IMS_ERP item name is exactly a purchased item's name.
-- Each link made later in Masters shows up here at once.
do $$
declare src text; old text; new text;
begin
  src := pg_get_functiondef('public.maxerp_purchase_history(int)'::regprocedure);
  old := 'group by s.sku_code) z)';
  new := 'group by s.sku_code
    union all select c.code, min(coalesce(pm.item_name, nullif(i.short_name,''''), i.description))
      from core.items c join core.item_aliases a on a.item_id = c.id and a.is_active
      left join maxerp.sku_purchase_map pm on pm.sku = a.alias_code
      left join public.item i on i.expert_code = a.alias_code or i.item_code = a.alias_code
      where coalesce(pm.item_name, i.short_name, i.description) is not null group by c.code
    union all select mi.code, min(coalesce(nullif(i.short_name,''''), i.description))
      from maxerp.item mi join public.item i on lower(trim(coalesce(nullif(i.short_name,''''), i.description))) = lower(trim(mi.name))
      where not exists (select 1 from core.items c join core.item_aliases a on a.item_id = c.id and a.is_active where c.code = mi.code)
      group by mi.code) z)';
  if position('core.item_aliases' in src) = 0 then
    if position(old in src) = 0 or position(old in substr(src, position(old in src) + 1)) > 0 then raise exception 'maxerp_purchase_history text not as expected'; end if;
    execute replace(src, old, new);
  end if;
end $$;
