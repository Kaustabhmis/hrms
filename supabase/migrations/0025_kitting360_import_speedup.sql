-- =====================================================================
-- DEPL ERP · KITTING 360 v1 — faster Master BOM import
-- Same behaviour as 0024; the exact-name linking step now normalises names once and joins,
-- so a full 18" file imports well inside the 8-second limit for signed-in users.
-- =====================================================================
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

  -- 4. Link outside codes whose name is EXACTLY the same (letters and digits only), only when unique on both sides.
  --    Names are normalised once and joined (fast), instead of compared pair by pair.
  with mi as (select id, code, regexp_replace(lower(name), '[^a-z0-9]', '', 'g') as n from core.items),
       mu as (select n from mi group by n having count(*) = 1),
       s  as (select sku_code, item_name, regexp_replace(lower(item_name), '[^a-z0-9]', '', 'g') as n from public.ims_sku),
       su as (select n from s group by n having count(*) = 1),
       ins as (
         insert into core.item_aliases (item_id, system, alias_code, alias_name, method)
         select mi.id, 'IMS', s.sku_code, s.item_name, 'EXACT_NAME'
         from s join mi on mi.n = s.n join mu on mu.n = mi.n join su on su.n = s.n
         where mi.code in (select x ->> 'code' from jsonb_array_elements(p_items) x)
           and not exists (select 1 from core.item_aliases a where a.system = 'IMS' and a.alias_code = s.sku_code and a.is_active)
           and not exists (select 1 from core.item_aliases a where a.system = 'IMS' and a.item_id = mi.id and a.is_active)
         returning 1)
  select count(*) into v_n from ins;
  c := jsonb_set(c, '{links_ims}', to_jsonb(v_n));
  with mi as (select id, code, regexp_replace(lower(name), '[^a-z0-9]', '', 'g') as n from core.items),
       mu as (select n from mi group by n having count(*) = 1),
       e  as (select item_code, short_name, regexp_replace(lower(short_name), '[^a-z0-9]', '', 'g') as n from public.item where expert_code is not null),
       eu as (select n from e group by n having count(*) = 1),
       ins as (
         insert into core.item_aliases (item_id, system, alias_code, alias_name, method)
         select mi.id, 'EXPERT', e.item_code, e.short_name, 'EXACT_NAME'
         from e join mi on mi.n = e.n join mu on mu.n = mi.n join eu on eu.n = e.n
         where mi.code in (select x ->> 'code' from jsonb_array_elements(p_items) x)
           and not exists (select 1 from core.item_aliases a where a.system = 'EXPERT' and a.alias_code = e.item_code and a.is_active)
           and not exists (select 1 from core.item_aliases a where a.system = 'EXPERT' and a.item_id = mi.id and a.is_active)
         returning 1)
  select count(*) into v_n from ins;
  c := jsonb_set(c, '{links_expert}', to_jsonb(v_n));

  insert into kit.import_log (label, size_inch, counts, skipped) values (p_label, p_size, c, p_skipped);
  return c;
end $$;
revoke execute on function kit.import_master_bom(text, smallint, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function kit.import_master_bom(text, smallint, jsonb, jsonb, jsonb, jsonb) to authenticated;
