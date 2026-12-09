-- MAX ERP v2 — master (items, fans, BOM) from the IMS_ERP sheet's IMS tab, kept in the database.
-- Kitting 360 → Data / Sync → "Update master from IMS_ERP sheet" (MAX ERP admin) loads it via
-- maxerp_import_master(). Until the first import, maxerp_master() serves the earlier IMS master.
-- (Applied as maxerp_v2_master_from_ims_erp + maxerp_v2_master_reads_ims_erp + this file's final maxerp_master.)

create table if not exists maxerp.item (
  code text primary key, name text not null, uom text, category text, used_in int,
  updated_at timestamptz not null default now());
create table if not exists maxerp.fan (
  code text primary key, name text not null, fg_name text, size text, kind text, brand text, config text,
  status text, col_order int, updated_at timestamptz not null default now());
create table if not exists maxerp.bom (
  fan_code text not null references maxerp.fan(code) on delete cascade,
  item_code text not null references maxerp.item(code),
  qty numeric not null check (qty > 0),
  primary key (fan_code, item_code));
create table if not exists maxerp.master_import (
  id bigserial primary key, at timestamptz not null default now(), by_user uuid, source text,
  fans int, items int, lines int);
alter table maxerp.item enable row level security;
alter table maxerp.fan enable row level security;
alter table maxerp.bom enable row level security;
alter table maxerp.master_import enable row level security;

-- replace the master with { source, items:[{code,name,uom,category,used_in}],
--   fans:[{code,name,fg_name,size,kind,brand,config,status,col_order,bom:{item_code:qty}}] }
-- Items are upserted (never deleted: stock movements may refer to them); fans and BOM are replaced.
create or replace function maxerp.load_master(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, maxerp as $$
declare v_items int; v_fans int; v_lines int;
begin
  if jsonb_typeof(p->'items') <> 'array' or jsonb_typeof(p->'fans') <> 'array' then raise exception 'Bad master file'; end if;
  if jsonb_array_length(p->'fans') = 0 then raise exception 'No fans found in the sheet'; end if;
  insert into maxerp.item (code, name, uom, category, used_in, updated_at)
  select trim(x->>'code'), coalesce(nullif(trim(x->>'name'),''), trim(x->>'code')), nullif(trim(x->>'uom'),''), nullif(trim(x->>'category'),''),
         nullif(x->>'used_in','')::int, now()
  from jsonb_array_elements(p->'items') x where coalesce(trim(x->>'code'),'') <> ''
  on conflict (code) do update set name = excluded.name, uom = coalesce(excluded.uom, maxerp.item.uom),
    category = coalesce(excluded.category, maxerp.item.category), used_in = excluded.used_in, updated_at = now();
  get diagnostics v_items = row_count;
  delete from maxerp.fan;
  insert into maxerp.fan (code, name, fg_name, size, kind, brand, config, status, col_order)
  select trim(f->>'code'), f->>'name', f->>'fg_name', f->>'size', f->>'kind', f->>'brand', f->>'config', f->>'status', (f->>'col_order')::int
  from jsonb_array_elements(p->'fans') f;
  get diagnostics v_fans = row_count;
  insert into maxerp.bom (fan_code, item_code, qty)
  select trim(f->>'code'), trim(b.key), b.value::text::numeric
  from jsonb_array_elements(p->'fans') f, jsonb_each(coalesce(f->'bom','{}'::jsonb)) b
  where b.value::text::numeric > 0;
  get diagnostics v_lines = row_count;
  insert into maxerp.master_import (by_user, source, fans, items, lines) values (auth.uid(), p->>'source', v_fans, v_items, v_lines);
  return jsonb_build_object('fans', v_fans, 'items', v_items, 'lines', v_lines);
end $$;
revoke all on function maxerp.load_master(jsonb) from public, anon, authenticated;

create or replace function public.maxerp_import_master(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, maxerp as $$
begin
  if not app.has_perm('maxerp','admin') then raise exception 'Only a MAX ERP admin can replace the item master and BOM.' using errcode = '42501'; end if;
  return maxerp.load_master(p);
end $$;
revoke all on function public.maxerp_import_master(jsonb) from public, anon;
grant execute on function public.maxerp_import_master(jsonb) to authenticated;

-- public.maxerp_master(): when maxerp.fan has rows, it serves the IMS_ERP master:
--   components = maxerp.item (stock = IMS base, none for these codes, + maxerp.stock_moves),
--   models     = maxerp.fan with id = fg = FG code, bom from maxerp.bom,
--   meta       = { bomSheet 'IMS_ERP → IMS tab', bomUrl, stockSheet 'MAX ERP (database)', master 'ims_erp', lastImport {...} }.
-- Otherwise it serves the earlier IMS master exactly as before (meta.master 'ims_old', with meta.cutover).
-- Full text: select pg_get_functiondef('public.maxerp_master()'::regprocedure);
