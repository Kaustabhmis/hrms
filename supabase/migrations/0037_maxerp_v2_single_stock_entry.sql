-- ============================================================================
-- One place to enter stock movements: MAX ERP. (Applied 2026-12-03, cut-over 18:19 IST.)
-- The IMS is frozen at a cut-over moment. Stock = IMS up to the cut-over
-- (opening + inward − consumption entered until then) + MAX ERP movements.
-- Rows added to the IMS tables after the cut-over (e.g. a later sheet import)
-- are ignored for stock, so nothing can be counted twice. They are listed by
-- maxerp_ims_after_cutover() so they can be seen and, if real, entered in MAX ERP.
-- maxerp_master() also reports the cut-over in meta.cutover / meta.stockField.
-- ============================================================================
create table if not exists maxerp.config (key text primary key, value text not null, set_at timestamptz not null default now(), set_by uuid default auth.uid());
alter table maxerp.config enable row level security;
revoke all on maxerp.config from public, anon, authenticated;
insert into maxerp.config (key, value) values ('ims_cutover', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
on conflict (key) do nothing;

create or replace function maxerp.ims_cutover() returns timestamptz
language sql stable security definer set search_path = public, maxerp as $$
  select value::timestamptz from maxerp.config where key = 'ims_cutover'
$$;
revoke all on function maxerp.ims_cutover() from public, anon, authenticated;

create or replace function maxerp.ims_stock(p_sku text default null)
returns table (sku text, qty numeric)
language sql stable security definer set search_path = public, maxerp as $$
  with cut as (select maxerp.ims_cutover() t),
       i as (select sku_code, sum(qty) q from public.ims_inward, cut
             where (p_sku is null or sku_code = p_sku) and (cut.t is null or entered_at <= cut.t) group by 1),
       c as (select sku_code, sum(qty) q from public.ims_consumption, cut
             where (p_sku is null or sku_code = p_sku) and (cut.t is null or created_at <= cut.t) group by 1)
  select s.sku_code, coalesce(s.opening_qty,0) + coalesce(i.q,0) - coalesce(c.q,0)
  from public.ims_sku s left join i on i.sku_code = s.sku_code left join c on c.sku_code = s.sku_code
  where p_sku is null or s.sku_code = p_sku
$$;

create or replace function public.maxerp_ims_after_cutover() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v_cut timestamptz := maxerp.ims_cutover();
begin
  if not maxerp.can_open() then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  return jsonb_build_object(
    'cutover', v_cut,
    'inward', (select count(*) from public.ims_inward where v_cut is not null and entered_at > v_cut),
    'consumption', (select count(*) from public.ims_consumption where v_cut is not null and created_at > v_cut),
    'rows', coalesce((select jsonb_agg(x order by x->>'at' desc) from (
        select jsonb_build_object('kind','inward','at',entered_at,'sku',sku_code,'qty',qty,'source',source) x from public.ims_inward where v_cut is not null and entered_at > v_cut
        union all
        select jsonb_build_object('kind','consumption','at',created_at,'sku',sku_code,'qty',qty,'source',source) from public.ims_consumption where v_cut is not null and created_at > v_cut
        limit 500) y), '[]'::jsonb));
end $$;
revoke all on function public.maxerp_ims_after_cutover() from public, anon;
grant execute on function public.maxerp_ims_after_cutover() to authenticated;

-- public.maxerp_master(): as in 20261203_maxerp_v2_suite_part2.sql, with
--   'stockField' = 'IMS up to <cut-over IST>, plus every movement entered in MAX ERP'
--   'cutover'    = maxerp.ims_cutover()
-- added to its meta object.
