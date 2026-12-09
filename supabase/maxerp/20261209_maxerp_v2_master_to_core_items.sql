-- Audit 2026-12-09: one item list.
-- Gate passes and the Masters screen pick items from core.items; MAX ERP's
-- BOM comes from maxerp.item (the IMS_ERP sheet). Both use the same 11-digit
-- codes. After each master import, component codes that core.items does not
-- have yet are added to it, so a code from the sheet can be used on a gate pass
-- at once. Existing core.items rows are never changed. core.items works out the
-- item class from the code itself (11 RM, 12 BOP, 13 WIP, 14 PACKING,
-- 15 CONSUMABLE, 16 FG) and only holds 11-digit codes, so the 13-digit FG
-- codes of the fans stay in MAX ERP only.
create or replace function maxerp.sync_core_items() returns int
language plpgsql security definer set search_path = public, maxerp, core as $$
declare n int := 0;
begin
  insert into core.items (code, name, uom, src, src_ref)
  select i.code, left(trim(i.name), 60),
         coalesce((select u.code from core.uoms u where u.code = upper(trim(i.uom))), 'NOS'),
         'MASTER_BOM', 'IMS_ERP'
  from maxerp.item i
  where i.code ~ '^1[1-6]\d{9}$' and length(trim(i.name)) >= 2
  on conflict (code) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function maxerp.sync_core_items() from public, anon, authenticated;

do $$
declare src text;
begin
  src := pg_get_functiondef('maxerp.load_master(jsonb)'::regprocedure);
  if position('sync_core_items' in src) = 0 then
    src := replace(src,
      'return jsonb_build_object(''fans'', v_fans, ''items'', v_items, ''lines'', v_lines);',
      'return jsonb_build_object(''fans'', v_fans, ''items'', v_items, ''lines'', v_lines, ''core_added'', maxerp.sync_core_items());');
    if position('sync_core_items' in src) = 0 then raise exception 'load_master text not as expected'; end if;
    execute src;
  end if;
end $$;
create index if not exists bom_item_code_idx on maxerp.bom(item_code);
