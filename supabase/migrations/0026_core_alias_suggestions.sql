-- =====================================================================
-- DEPL ERP · PHASE 1 — "Link codes" suggestions
-- For one master item, the closest IMS and Expert names (trigram similarity) that are not
-- linked yet. Suggestions only: a person confirms each link with core.link_item_alias.
-- =====================================================================
create or replace function core.suggest_aliases(p_item_id uuid, p_limit int default 5)
returns table (system text, alias_code text, alias_name text, score real, stock numeric)
language sql stable security definer set search_path = core, public, extensions as $$
  with me as (select name from core.items where id = p_item_id and app.has_any_view())
  (select 'IMS'::text, s.sku_code, s.item_name, similarity(s.item_name, me.name), st.available
     from public.ims_sku s cross join me
     left join public.ims_status st on st.sku_code = s.sku_code
    where not exists (select 1 from core.item_aliases a where a.system = 'IMS' and a.alias_code = s.sku_code and a.is_active)
      and similarity(s.item_name, me.name) > 0.2
    order by 4 desc limit p_limit)
  union all
  (select 'EXPERT'::text, e.item_code, e.short_name, similarity(e.short_name, me.name), null::numeric
     from public.item e cross join me
    where e.expert_code is not null
      and not exists (select 1 from core.item_aliases a where a.system = 'EXPERT' and a.alias_code = e.item_code and a.is_active)
      and similarity(e.short_name, me.name) > 0.2
    order by 4 desc limit p_limit)
$$;
revoke execute on function core.suggest_aliases(uuid, int) from public, anon;
grant execute on function core.suggest_aliases(uuid, int) to authenticated;
