-- MAX ERP — BOM module (edit / update / create BOMs on the IMS_ERP master) and BOM Costing (separate module).
-- Permissions (DEPL Admin → Users & Permissions):
--   bom      view = see BOMs and history · add = create a new BOM / new item · edit = change a BOM / item · admin = delete a BOM
--   bomcost  view = see BOM costing · add / edit = set standard costs
-- Every save keeps a revision (maxerp.bom_rev): who, when, what changed, the full BOM after the change.
-- NOTE: loading the IMS_ERP sheet again (Kitting 360 → Data / Sync) replaces all BOMs, including edits made here.

insert into adm.modules (module_key, display_name, url, sort_order, is_live, actions, icon, description)
select 'bom', 'BOM — Bill of Materials', '/modules/erp/', 57, true, array['view','add','edit','admin'], '🧩',
       'Edit, update and create fan BOMs on the IMS_ERP master; new items; revision history'
where not exists (select 1 from adm.modules where module_key = 'bom');
insert into adm.modules (module_key, display_name, url, sort_order, is_live, actions, icon, description)
select 'bomcost', 'BOM Costing', '/modules/erp/', 58, true, array['view','add','edit','admin'], '💰',
       'Material cost of every FG from its BOM: rates from verified GRNs, ERP item rates or standard cost'
where not exists (select 1 from adm.modules where module_key = 'bomcost');

create table if not exists maxerp.bom_rev (
  id bigserial primary key,
  fan_code text not null,
  rev int not null,
  action text not null check (action in ('create','update','delete')),
  header jsonb,
  lines jsonb,
  changes jsonb,
  note text,
  by_user uuid default auth.uid(),
  by_email text,
  at timestamptz not null default now()
);
create index if not exists bom_rev_fan on maxerp.bom_rev (fan_code, rev desc);
alter table maxerp.bom_rev enable row level security;
revoke all on maxerp.bom_rev from anon, authenticated;

-- standard costs live in maxerp.docs, collection bomc_std → module bomcost
create or replace function maxerp.coll_module(p_coll text) returns text
language sql immutable set search_path to 'pg_catalog' as $$
  select case
    when p_coll like 'smp\_%' then 'sampark' when p_coll like 'job\_%' then 'jobber' when p_coll like 'qc\_%' then 'qc'
    when p_coll like 'dcm\_%' then 'doc'     when p_coll like 'iso\_%' then 'iso'    when p_coll like 'chg\_%' then 'chg'
    when p_coll like 'tly\_%' then 'tally'   when p_coll like 'srm\_%' then 'srm'    when p_coll like 'bomc\_%' then 'bomcost'
    else 'maxerp' end
$$;

do $$
declare src text;
begin
  src := pg_get_functiondef('maxerp.can_open()'::regprocedure);
  if position('''bom''' in src) = 0 then
    src := replace(src, 'or app.has_perm(''srm'',''view'')', 'or app.has_perm(''srm'',''view'') or app.has_perm(''bom'',''view'') or app.has_perm(''bomcost'',''view'')');
    if position('''bom''' in src) = 0 then raise exception 'can_open text not as expected'; end if;
    execute src;
  end if;
  src := pg_get_functiondef('public.maxerp_load()'::regprocedure);
  if position('''bomcost''' in src) = 0 then
    src := replace(src, '''acc'',''srm'']', '''acc'',''srm'',''bom'',''bomcost'']');
    if position('''bomcost''' in src) = 0 then raise exception 'maxerp_load text not as expected'; end if;
    execute src;
  end if;
end $$;

create or replace function maxerp.bom_snapshot(p_code text) returns jsonb
language sql stable security definer set search_path to 'public','maxerp' as $$
  select coalesce(jsonb_agg(jsonb_build_object('item', b.item_code, 'qty', b.qty) order by b.item_code), '[]'::jsonb)
  from maxerp.bom b where b.fan_code = p_code
$$;

create or replace function maxerp.bom_user_email() returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select email from adm.users where user_id = auth.uid()), '')
$$;

-- save a BOM: p = {code, name, fg_name, size, kind, brand, config, status, is_new, note, lines:[{item, qty}]}
create or replace function public.maxerp_bom_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public','maxerp' as $$
declare v_code text := trim(coalesce(p->>'code','')); v_new boolean := coalesce((p->>'is_new')::boolean, false);
  v_old jsonb; v_newl jsonb; v_rev int; v_ch jsonb; v_bad text; v_n int; v_hdr jsonb;
begin
  if v_new and not app.has_perm('bom','add') then raise exception 'Creating a BOM needs "BOM → add" (ask an Admin).' using errcode = '42501'; end if;
  if not v_new and not app.has_perm('bom','edit') then raise exception 'Changing a BOM needs "BOM → edit" (ask an Admin).' using errcode = '42501'; end if;
  if v_code !~ '^\d{13}$' then raise exception 'FG code must be 13 digits (IMS FG code), not "%".', v_code; end if;
  if coalesce(trim(p->>'name'),'') = '' then raise exception 'Give the fan a name.'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then raise exception 'A BOM needs at least one item.'; end if;
  select string_agg(distinct trim(x->>'item'), ', ') into v_bad from jsonb_array_elements(p->'lines') x
   where not exists (select 1 from maxerp.item i where i.code = trim(x->>'item'));
  if v_bad is not null then raise exception 'Not in the item master: %. Add the item first.', v_bad; end if;
  select string_agg(trim(x->>'item'), ', ') into v_bad from jsonb_array_elements(p->'lines') x
   where coalesce(nullif(x->>'qty','')::numeric, 0) <= 0;
  if v_bad is not null then raise exception 'Quantity must be above 0 for: %', v_bad; end if;
  if v_new and exists (select 1 from maxerp.fan where code = v_code) then raise exception 'FG code % already has a BOM — open it to change it.', v_code; end if;
  if not v_new and not exists (select 1 from maxerp.fan where code = v_code) then raise exception 'FG code % has no BOM yet.', v_code; end if;
  perform pg_advisory_xact_lock(hashtext('maxerp-bom:' || v_code));
  v_old := maxerp.bom_snapshot(v_code);
  v_hdr := jsonb_build_object('name', trim(p->>'name'), 'fg_name', coalesce(nullif(trim(p->>'fg_name'),''), trim(p->>'name')), 'size', nullif(trim(p->>'size'),''),
           'kind', nullif(trim(p->>'kind'),''), 'brand', nullif(trim(p->>'brand'),''), 'config', nullif(trim(p->>'config'),''), 'status', coalesce(nullif(trim(p->>'status'),''),'Ready'));
  insert into maxerp.fan (code, name, fg_name, size, kind, brand, config, status, col_order, updated_at)
  values (v_code, v_hdr->>'name', v_hdr->>'fg_name', v_hdr->>'size', v_hdr->>'kind', v_hdr->>'brand', v_hdr->>'config', v_hdr->>'status',
          (select coalesce(max(col_order),0) + 1 from maxerp.fan), now())
  on conflict (code) do update set name = excluded.name, fg_name = excluded.fg_name, size = excluded.size, kind = excluded.kind,
    brand = excluded.brand, config = excluded.config, status = excluded.status, updated_at = now();
  delete from maxerp.bom where fan_code = v_code;
  insert into maxerp.bom (fan_code, item_code, qty)
  select v_code, trim(x->>'item'), round(sum((x->>'qty')::numeric), 6) from jsonb_array_elements(p->'lines') x group by trim(x->>'item');
  get diagnostics v_n = row_count;
  v_newl := maxerp.bom_snapshot(v_code);
  -- what changed: added / removed / qty changed
  select coalesce(jsonb_agg(c), '[]'::jsonb) into v_ch from (
    select jsonb_build_object('item', coalesce(n.item, o.item), 'from', o.qty, 'to', n.qty,
             'what', case when o.item is null then 'added' when n.item is null then 'removed' else 'qty' end) c
    from (select x->>'item' item, (x->>'qty')::numeric qty from jsonb_array_elements(v_old) x) o
    full join (select x->>'item' item, (x->>'qty')::numeric qty from jsonb_array_elements(v_newl) x) n on n.item = o.item
    where o.item is null or n.item is null or o.qty <> n.qty) z;
  update maxerp.item i set used_in = (select count(distinct fan_code) from maxerp.bom b where b.item_code = i.code), updated_at = now()
   where i.code in (select x->>'item' from jsonb_array_elements(v_old || v_newl) x);
  select coalesce(max(rev),0) + 1 into v_rev from maxerp.bom_rev where fan_code = v_code;
  insert into maxerp.bom_rev (fan_code, rev, action, header, lines, changes, note, by_email)
  values (v_code, v_rev, case when v_new then 'create' else 'update' end, v_hdr, v_newl, v_ch, nullif(trim(p->>'note'),''), maxerp.bom_user_email());
  return jsonb_build_object('code', v_code, 'rev', v_rev, 'lines', v_n, 'changes', v_ch);
end $$;

create or replace function public.maxerp_bom_delete(p_code text, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public','maxerp' as $$
declare v_rev int; v_old jsonb; v_hdr jsonb;
begin
  if not app.has_perm('bom','admin') then raise exception 'Deleting a BOM needs "BOM → admin" (ask an Admin).' using errcode = '42501'; end if;
  select to_jsonb(f) - 'updated_at' - 'col_order' into v_hdr from maxerp.fan f where code = p_code;
  if v_hdr is null then raise exception 'FG code % has no BOM.', p_code; end if;
  v_old := maxerp.bom_snapshot(p_code);
  delete from maxerp.fan where code = p_code;      -- BOM lines go with it (cascade)
  update maxerp.item i set used_in = (select count(distinct fan_code) from maxerp.bom b where b.item_code = i.code), updated_at = now()
   where i.code in (select x->>'item' from jsonb_array_elements(v_old) x);
  select coalesce(max(rev),0) + 1 into v_rev from maxerp.bom_rev where fan_code = p_code;
  insert into maxerp.bom_rev (fan_code, rev, action, header, lines, note, by_email)
  values (p_code, v_rev, 'delete', v_hdr, v_old, nullif(trim(p_note),''), maxerp.bom_user_email());
  return jsonb_build_object('code', p_code, 'rev', v_rev);
end $$;

-- new item / change an item: p = {code, name, uom, category, is_new}
create or replace function public.maxerp_item_save(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public','maxerp' as $$
declare v_code text := trim(coalesce(p->>'code','')); v_new boolean := coalesce((p->>'is_new')::boolean, false);
begin
  if v_new and not app.has_perm('bom','add') then raise exception 'Adding an item needs "BOM → add" (ask an Admin).' using errcode = '42501'; end if;
  if not v_new and not app.has_perm('bom','edit') then raise exception 'Changing an item needs "BOM → edit" (ask an Admin).' using errcode = '42501'; end if;
  if v_code !~ '^1[1-6]\d{9}$' then raise exception 'Item code must be the 11-digit IMS code (starts 11–16), not "%".', v_code; end if;
  if length(trim(coalesce(p->>'name',''))) < 2 then raise exception 'Give the item a name.'; end if;
  if length(trim(p->>'name')) > 80 then raise exception 'Item name is longer than 80 characters.'; end if;
  if v_new and exists (select 1 from maxerp.item where code = v_code) then raise exception 'Item % already exists.', v_code; end if;
  if not v_new and not exists (select 1 from maxerp.item where code = v_code) then raise exception 'Item % is not in the master.', v_code; end if;
  insert into maxerp.item (code, name, uom, category, used_in, updated_at)
  values (v_code, trim(p->>'name'), nullif(upper(trim(p->>'uom')),''), nullif(trim(p->>'category'),''), 0, now())
  on conflict (code) do update set name = excluded.name, uom = excluded.uom, category = excluded.category, updated_at = now();
  perform maxerp.sync_core_items();      -- one code = one name everywhere
  return jsonb_build_object('code', v_code);
end $$;

create or replace function public.maxerp_bom_revs(p_code text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public','maxerp' as $$
begin
  if not app.has_perm('bom','view') then raise exception 'You do not have permission to see BOM history.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('fan', fan_code, 'rev', rev, 'action', action, 'header', header,
            'lines', case when p_code is null then null else lines end, 'changes', changes, 'note', note, 'by', by_email,
            'at', to_char(at at time zone 'Asia/Kolkata', 'DD-Mon-YYYY HH24:MI')) order by at desc)
    from (select * from maxerp.bom_rev where p_code is null or fan_code = p_code order by at desc limit 300) r), '[]'::jsonb);
end $$;

revoke all on function public.maxerp_bom_save(jsonb), public.maxerp_bom_delete(text, text), public.maxerp_item_save(jsonb), public.maxerp_bom_revs(text) from public, anon;
grant execute on function public.maxerp_bom_save(jsonb), public.maxerp_bom_delete(text, text), public.maxerp_item_save(jsonb), public.maxerp_bom_revs(text) to authenticated;

-- headers and item details for the BOM and BOM Costing screens
create or replace function public.maxerp_bom_fans() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
begin
  if not (app.has_perm('bom','view') or app.has_perm('bomcost','view')) then
    raise exception 'You do not have permission to see BOMs.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'fans', coalesce((select jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'fg_name', f.fg_name, 'size', f.size, 'kind', f.kind,
              'brand', f.brand, 'config', f.config, 'status', f.status, 'updated_at', f.updated_at,
              'lines', (select count(*) from maxerp.bom b where b.fan_code = f.code)) order by f.col_order) from maxerp.fan f), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'uom', i.uom, 'category', i.category, 'used_in', i.used_in) order by i.code) from maxerp.item i), '[]'::jsonb));
end $$;
revoke all on function public.maxerp_bom_fans() from public, anon;
grant execute on function public.maxerp_bom_fans() to authenticated;
