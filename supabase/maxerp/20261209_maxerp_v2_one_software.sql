-- MAX ERP v2 — one software: the DEPL portal screens (Gate, Kraya, Masters, Admin)
-- open inside MAX ERP, and Kitting 360 lives only there. Anyone allowed any of
-- them may open MAX ERP; MAX ERP's menu sees all their permissions.

create or replace function maxerp.can_open() returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_perm('maxerp','view') or app.has_perm('sampark','view') or app.has_perm('jobber','view') or app.has_perm('qc','view')
      or app.has_perm('doc','view') or app.has_perm('iso','view') or app.has_perm('chg','view') or app.has_perm('tally','view')
      or app.has_perm('kit','view') or app.has_perm('gate','view') or app.has_perm('kraya','view') or app.has_perm('core','view')
      or app.has_perm('admin','view') or app.has_perm('hr','view') or app.has_perm('acc','view')
$$;

create or replace function public.maxerp_load() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v_docs jsonb; v_inv jsonb; v_me jsonb; v_perms jsonb;
begin
  if not maxerp.can_open() then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  select jsonb_object_agg(m, jsonb_build_object('view', app.has_perm(m,'view'), 'add', app.has_perm(m,'add'), 'admin', app.has_perm(m,'admin')))
    into v_perms from unnest(array['maxerp','sampark','jobber','qc','doc','iso','chg','tally','kit','gate','kraya','core','admin','hr','acc']) m;
  with readable as (select c, maxerp.can_read(c) ok from (select distinct coll c from maxerp.docs) x)
  select coalesce(jsonb_agg(jsonb_build_object('coll', d.coll, 'id', d.id, 'data', d.data)), '[]'::jsonb) into v_docs
    from maxerp.docs d join readable r on r.c = d.coll and r.ok;
  select coalesce(jsonb_agg(jsonb_build_object('sku', x.sku, 'qty', x.qty)), '[]'::jsonb) into v_inv from (
    select mv.sku, coalesce((select qty from maxerp.ims_stock(mv.sku)), 0) + mv.q as qty
    from (select sku, sum(qty) q from maxerp.stock_moves group by sku) mv) x;
  select jsonb_build_object('email', u.email, 'name', coalesce(nullif(u.full_name,''), u.email), 'role', u.role,
           'add', app.has_perm('maxerp','add'), 'admin', app.has_perm('maxerp','admin'), 'perms', v_perms)
    into v_me from adm.users u where u.user_id = auth.uid();
  return jsonb_build_object('docs', v_docs, 'inv', v_inv, 'me', v_me);
end $$;

-- (adm.modules.url keeps the old page addresses: its check only allows plain pages, and
--  those pages now forward into MAX ERP — see modules/shared/depl-embed.js on the portal.)
