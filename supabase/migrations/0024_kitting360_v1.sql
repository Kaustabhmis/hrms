-- =====================================================================
-- DEPL ERP · KITTING 360 v1 (kit.*) — BOM with versions, Master BOM import,
-- live stock (IMS ledger, via item links) and the full-kit check.
-- Stock is DERIVED (Law 11): nothing here stores a stock number.
-- =====================================================================
create schema if not exists kit;
revoke all on schema kit from public, anon;
grant usage on schema kit to authenticated;

-- ---------- BOM: one active version per finished fan --------------------
create table if not exists kit.bom_header (
  id          uuid primary key default gen_random_uuid(),
  fg_item_id  uuid not null references core.items(id),
  version     int  not null check (version > 0),
  is_active   boolean not null default true,
  src         text not null check (src in ('MASTER_BOM','MANUAL')),
  src_ref     text,                                   -- import label / file
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  unique (fg_item_id, version)
);
create unique index if not exists bom_one_active on kit.bom_header (fg_item_id) where is_active;
alter table kit.bom_header enable row level security;

create table if not exists kit.bom_line (
  id         uuid primary key default gen_random_uuid(),
  bom_id     uuid not null references kit.bom_header(id),
  item_id    uuid not null references core.items(id),
  qty_per    numeric not null check (qty_per > 0),
  scrap_pct  numeric not null default 0 check (scrap_pct between 0 and 50),
  line_no    int not null,
  unique (bom_id, item_id)
);
create index if not exists bom_line_item on kit.bom_line (item_id);
alter table kit.bom_line enable row level security;

-- A saved BOM version never changes: a change is a new version. Only "is_active" may flip.
create or replace function kit.tg_bom_frozen()
returns trigger language plpgsql set search_path = kit, public as $$
begin
  if current_setting('app.zztest_sweep', true) = 'on' and tg_op = 'DELETE' then return old; end if;
  if tg_table_name = 'bom_header' and tg_op = 'UPDATE'
     and (new.fg_item_id, new.version, new.src, new.src_ref, new.created_at, new.created_by)
         is not distinct from (old.fg_item_id, old.version, old.src, old.src_ref, old.created_at, old.created_by) then
    return new;
  end if;
  raise exception 'A saved BOM version cannot be changed or deleted. Import or save a new version instead.';
end $$;
drop trigger if exists frozen on kit.bom_header;
create trigger frozen before update or delete on kit.bom_header for each row execute function kit.tg_bom_frozen();
drop trigger if exists frozen on kit.bom_line;
create trigger frozen before update or delete on kit.bom_line for each row execute function kit.tg_bom_frozen();

create table if not exists kit.import_log (
  id          bigint generated always as identity primary key,
  label       text not null,
  size_inch   smallint,
  counts      jsonb not null,
  skipped     jsonb,
  imported_by uuid default auth.uid(),
  imported_at timestamptz not null default now()
);
alter table kit.import_log enable row level security;
revoke execute on function kit.tg_bom_frozen() from public, anon, authenticated;

-- ---------- Master BOM import (this file format, every size) --------------
-- p_items: [{code,name,unit,usage}]  p_fgs: [{code,name,brand,spec}]  p_lines: [{fg,item,qty}]
-- Items and fans are created or updated by code. Each fan gets a NEW BOM version only when its
-- lines changed; old versions stay for history. Exact same-name IMS / Expert codes are linked.
create or replace function kit.import_master_bom(p_label text, p_size smallint, p_items jsonb, p_fgs jsonb, p_lines jsonb, p_skipped jsonb default null)
returns jsonb language plpgsql security definer set search_path = kit, core, public as $$
declare
  r record; v_id uuid; v_uom text; v_bom uuid; v_ver int; v_changed boolean;
  c jsonb := '{"items_new":0,"items_updated":0,"fans_new":0,"fans_updated":0,"boms_new":0,"boms_changed":0,"boms_same":0,"lines":0,"links_ims":0,"links_expert":0}';
  units constant jsonb := '{"NOS":"NOS","NO":"NOS","PCS":"PCS","PC":"PCS","SET":"SET","KG":"KG","KGS":"KG","GM":"GM","GMS":"GM","MTR":"MTR","MT":"MTR","LTR":"LTR","ML":"ML","ROLL":"ROLL"}';
  v_n int;
begin
  if not (app.has_perm('kit','admin') and app.has_perm('core','add')) then
    raise exception 'You need Kitting 360 "admin" and Masters "add" permission to import a Master BOM';
  end if;
  if coalesce(trim(p_label), '') = '' then raise exception 'Give the import a label (for example the file name)'; end if;
  if p_size is null or p_size not between 4 and 72 then raise exception 'Fan size must be between 4 and 72 inches'; end if;
  perform pg_advisory_xact_lock(hashtext('kit.import_master_bom'));   -- one import at a time

  -- 1. Components
  for r in select * from jsonb_to_recordset(p_items) as x(code text, name text, unit text, usage text) loop
    if r.code !~ '^\d{11}$' or left(r.code, 2) not in ('11','12','13','14','15') then
      raise exception 'Item code % is not a valid 11-digit component code', r.code;
    end if;
    v_uom := null;
    if coalesce(trim(r.unit), '') <> '' then
      v_uom := units ->> upper(trim(r.unit));
      if v_uom is null then raise exception 'Unknown unit "%" for item %', r.unit, r.code; end if;
    end if;
    select id into v_id from core.items where code = r.code;
    if v_id is null then
      insert into core.items (code, name, uom, bom_usage, src, src_ref)
      values (r.code, left(trim(r.name), 60), v_uom, nullif(r.usage, ''), 'MASTER_BOM', p_label);
      c := jsonb_set(c, '{items_new}', to_jsonb((c->>'items_new')::int + 1));
    else
      update core.items set name = left(trim(r.name), 60), uom = coalesce(v_uom, uom), bom_usage = coalesce(nullif(r.usage, ''), bom_usage)
       where id = v_id and (name, uom, bom_usage) is distinct from (left(trim(r.name), 60), coalesce(v_uom, uom), coalesce(nullif(r.usage, ''), bom_usage));
      if found then c := jsonb_set(c, '{items_updated}', to_jsonb((c->>'items_updated')::int + 1)); end if;
    end if;
  end loop;

  -- 2. Finished fans
  for r in select * from jsonb_to_recordset(p_fgs) as x(code text, name text, brand text, spec text) loop
    if r.code !~ '^16\d{9}$' then raise exception 'FG code % is not a valid 11-digit finished-goods code (16…)', r.code; end if;
    select id into v_id from core.items where code = r.code;
    if v_id is null then
      insert into core.items (code, name, uom, size_inch, brand, spec, src, src_ref)
      values (r.code, left(trim(r.name), 60), 'NOS', p_size, nullif(trim(r.brand), ''), nullif(trim(r.spec), ''), 'MASTER_BOM', p_label);
      c := jsonb_set(c, '{fans_new}', to_jsonb((c->>'fans_new')::int + 1));
    else
      update core.items set name = left(trim(r.name), 60), size_inch = p_size, brand = nullif(trim(r.brand), ''), spec = nullif(trim(r.spec), '')
       where id = v_id and (name, size_inch, brand, spec) is distinct from (left(trim(r.name), 60), p_size, nullif(trim(r.brand), ''), nullif(trim(r.spec), ''));
      if found then c := jsonb_set(c, '{fans_updated}', to_jsonb((c->>'fans_updated')::int + 1)); end if;
    end if;
  end loop;

  -- 3. BOM per fan: new version only if the lines differ from the active version
  for r in
    select f.code as fg_code, fi.id as fg_id,
           coalesce(jsonb_agg(jsonb_build_object('item', l.item, 'qty', l.qty) order by l.ord) filter (where l.item is not null), '[]') as lines
    from jsonb_to_recordset(p_fgs) as f(code text)
    join core.items fi on fi.code = f.code
    left join (select x.fg, x.item, x.qty, ord from rows from (jsonb_to_recordset(p_lines) as (fg text, item text, qty numeric)) with ordinality as x(fg, item, qty, ord)) l on l.fg = f.code
    group by f.code, fi.id
  loop
    if exists (select 1 from jsonb_to_recordset(r.lines) as x(item text, qty numeric) where x.qty is null or x.qty <= 0) then
      raise exception 'Fan % has a quantity that is zero or below', r.fg_code;
    end if;
    select x.item into v_uom from jsonb_to_recordset(r.lines) as x(item text, qty numeric)
     where not exists (select 1 from core.items i where i.code = x.item) limit 1;
    if v_uom is not null then
      raise exception 'Fan % uses item % which is not in the item list of this file', r.fg_code, v_uom;
    end if;
    select h.id into v_bom from kit.bom_header h where h.fg_item_id = r.fg_id and h.is_active;
    v_changed := v_bom is null or exists (
      (select i.code, round(x.qty, 6) from jsonb_to_recordset(r.lines) as x(item text, qty numeric) join core.items i on i.code = x.item
       except
       select i.code, round(l.qty_per, 6) from kit.bom_line l join core.items i on i.id = l.item_id where l.bom_id = v_bom)
      union all
      (select i.code, round(l.qty_per, 6) from kit.bom_line l join core.items i on i.id = l.item_id where l.bom_id = v_bom
       except
       select i.code, round(x.qty, 6) from jsonb_to_recordset(r.lines) as x(item text, qty numeric) join core.items i on i.code = x.item));
    if not v_changed then
      c := jsonb_set(c, '{boms_same}', to_jsonb((c->>'boms_same')::int + 1));
      continue;
    end if;
    if v_bom is not null then
      update kit.bom_header set is_active = false where id = v_bom;
      c := jsonb_set(c, '{boms_changed}', to_jsonb((c->>'boms_changed')::int + 1));
    else
      c := jsonb_set(c, '{boms_new}', to_jsonb((c->>'boms_new')::int + 1));
    end if;
    select coalesce(max(version), 0) + 1 into v_ver from kit.bom_header where fg_item_id = r.fg_id;
    insert into kit.bom_header (fg_item_id, version, src, src_ref) values (r.fg_id, v_ver, 'MASTER_BOM', p_label) returning id into v_bom;
    insert into kit.bom_line (bom_id, item_id, qty_per, line_no)
    select v_bom, i.id, x.qty, x.ord from rows from (jsonb_to_recordset(r.lines) as (item text, qty numeric)) with ordinality as x(item, qty, ord)
    join core.items i on i.code = x.item;
    c := jsonb_set(c, '{lines}', to_jsonb((c->>'lines')::int + jsonb_array_length(r.lines)));
  end loop;

  -- 4. Link outside codes whose name is EXACTLY the same (letters and digits only), and only when the match is unique.
  insert into core.item_aliases (item_id, system, alias_code, alias_name, method)
  select i.id, 'IMS', s.sku_code, s.item_name, 'EXACT_NAME'
  from public.ims_sku s
  join core.items i on regexp_replace(lower(i.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(s.item_name), '[^a-z0-9]', '', 'g')
  where i.code in (select x ->> 'code' from jsonb_array_elements(p_items) x)
    and not exists (select 1 from core.item_aliases a where a.system = 'IMS' and a.alias_code = s.sku_code and a.is_active)
    and (select count(*) from core.items i2 where regexp_replace(lower(i2.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(s.item_name), '[^a-z0-9]', '', 'g')) = 1;
  get diagnostics v_n = row_count;
  c := jsonb_set(c, '{links_ims}', to_jsonb(v_n));
  insert into core.item_aliases (item_id, system, alias_code, alias_name, method)
  select i.id, 'EXPERT', e.item_code, e.short_name, 'EXACT_NAME'
  from public.item e
  join core.items i on regexp_replace(lower(i.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(e.short_name), '[^a-z0-9]', '', 'g')
  where i.code in (select x ->> 'code' from jsonb_array_elements(p_items) x) and e.expert_code is not null
    and not exists (select 1 from core.item_aliases a where a.system = 'EXPERT' and a.alias_code = e.item_code and a.is_active)
    and (select count(*) from core.items i2 where regexp_replace(lower(i2.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(e.short_name), '[^a-z0-9]', '', 'g')) = 1
    and (select count(*) from public.item e2 where e2.expert_code is not null
           and regexp_replace(lower(e2.short_name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(e.short_name), '[^a-z0-9]', '', 'g')) = 1;
  get diagnostics v_n = row_count;
  c := jsonb_set(c, '{links_expert}', to_jsonb(v_n));

  insert into kit.import_log (label, size_inch, counts, skipped) values (p_label, p_size, c, p_skipped);
  return c;
end $$;
revoke execute on function kit.import_master_bom(text, smallint, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function kit.import_master_bom(text, smallint, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------- Live stock per master item (derived from the IMS ledger) --------
-- available / max level / band come from public.ims_status for every linked IMS code (summed).
-- An item with no IMS link shows NULL stock: "not linked yet", never a made-up zero.
create or replace view kit.v_stock with (security_invoker = true) as
select i.id as item_id, i.code, i.name, i.item_class, i.uom, i.bom_usage, i.is_active,
       array_agg(s.sku_code order by s.sku_code) filter (where s.sku_code is not null) as ims_codes,
       sum(s.available) as available,
       sum(s.max_level) as max_level,
       case when sum(s.max_level) > 0 then round(sum(s.available) / sum(s.max_level) * 100, 1) end as available_pct,
       case when count(s.sku_code) = 0 then 'Not linked'
            when sum(s.available) <= 0 then 'Out'
            when coalesce(sum(s.max_level), 0) = 0 then 'No max level'
            when sum(s.available) / sum(s.max_level) < 0.33 then 'Below 33%'
            when sum(s.available) / sum(s.max_level) < 0.66 then '33 to 66%'
            when sum(s.available) / sum(s.max_level) <= 1 then '66 to 100%'
            else 'Greater than 100%' end as zone
from core.items i
left join core.item_aliases a on a.item_id = i.id and a.system = 'IMS' and a.is_active
left join public.ims_status s on s.sku_code = a.alias_code
where i.item_class <> 'FG'
group by i.id;

-- Active BOM lines with stock, per fan.
create or replace view kit.v_bom as
select h.id as bom_id, h.fg_item_id, f.code as fg_code, f.name as fg_name, f.brand, f.spec, f.size_inch, h.version, h.src_ref,
       l.line_no, l.item_id, s.code, s.name, s.item_class, s.uom, s.bom_usage, l.qty_per, l.scrap_pct,
       s.available, s.zone, s.ims_codes
from kit.bom_header h
join core.items f on f.id = h.fg_item_id
join kit.bom_line l on l.bom_id = h.id
join kit.v_stock s on s.item_id = l.item_id
where h.is_active;
alter view kit.v_bom set (security_invoker = true);

-- "Should I make this?" for every fan: how many can be built from linked stock, and what limits it.
create or replace view kit.v_buildable with (security_invoker = true) as
with per as (
  select b.fg_item_id, b.fg_code, b.fg_name, b.brand, b.spec, b.size_inch, b.version, b.item_id, b.name, b.qty_per * (1 + b.scrap_pct / 100) as per_fan, b.available
  from kit.v_bom b)
select fg_item_id, fg_code, fg_name, brand, spec, size_inch, version,
       count(*) as parts,
       count(*) filter (where available is null) as parts_not_linked,
       case when count(*) filter (where available is not null) = 0 then null
            else greatest(0, floor(min(available / per_fan) filter (where available is not null)))::bigint end as can_make_linked,
       (array_agg(name order by available / per_fan) filter (where available is not null))[1] as limiting_part
from per group by fg_item_id, fg_code, fg_name, brand, spec, size_inch, version;

-- Full-kit check for one fan and quantity.
create or replace function kit.kit_check(p_fg_item_id uuid, p_qty numeric)
returns table (line_no int, item_id uuid, code text, name text, uom text, item_class text, qty_per numeric, need numeric,
               available numeric, short numeric, status text, ims_codes text[])
language sql stable security invoker set search_path = kit, public as $$
  select b.line_no, b.item_id, b.code, b.name, b.uom, b.item_class, b.qty_per,
         round(p_qty * b.qty_per * (1 + b.scrap_pct / 100), 3) as need,
         b.available,
         case when b.available is null then null else greatest(0, round(p_qty * b.qty_per * (1 + b.scrap_pct / 100) - b.available, 3)) end as short,
         case when b.available is null then 'NOT_LINKED'
              when b.available >= p_qty * b.qty_per * (1 + b.scrap_pct / 100) then 'OK' else 'SHORT' end as status,
         b.ims_codes
  from kit.v_bom b where b.fg_item_id = p_fg_item_id
  order by case when b.available is null then 1 when b.available >= p_qty * b.qty_per then 2 else 0 end, b.line_no
$$;

-- ---------- grants + RLS --------------------------------------------------
revoke all on all tables in schema kit from public, anon, authenticated;
grant select on kit.bom_header, kit.bom_line, kit.import_log, kit.v_stock, kit.v_bom, kit.v_buildable to authenticated;
revoke execute on function kit.kit_check(uuid, numeric) from public, anon;
grant execute on function kit.kit_check(uuid, numeric) to authenticated;
-- Kitting 360 viewers can read BOMs and the import history. No browser writes: only the import RPC writes.
drop policy if exists read_kit on kit.bom_header;
create policy read_kit on kit.bom_header for select to authenticated using ((select app.has_perm('kit','view')));
drop policy if exists read_kit on kit.bom_line;
create policy read_kit on kit.bom_line for select to authenticated using ((select app.has_perm('kit','view')));
drop policy if exists read_kit on kit.import_log;
create policy read_kit on kit.import_log for select to authenticated using ((select app.has_perm('kit','view')));

-- ---------- portal cards ----------------------------------------------
insert into adm.modules (module_key, display_name, description, icon, sort_order, is_live, url)
values ('kit', 'Kitting 360', 'Inventory, BOM, planning and production', '🧩', 55, true, '/depl-kitting.html')
on conflict (module_key) do update set is_live = true, url = excluded.url, display_name = excluded.display_name, description = excluded.description;
update adm.modules set url = '/depl-masters.html', is_live = true where module_key = 'core';
update adm.modules set display_name = 'Prod (now Kitting 360)', description = 'Merged into Kitting 360', is_live = false where module_key = 'prod';

-- API exposure (set in-database; mirror it in Supabase Data API settings)
alter role authenticator set pgrst.db_schemas = 'public, graphql_public, adm, core, kit';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
