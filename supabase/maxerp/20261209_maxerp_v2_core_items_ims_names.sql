-- One code = one name. The IMS_ERP master (maxerp.item) is the source of item
-- names; the shared item list (core.items, used by Gate / Masters) follows it.
alter table core.items drop constraint items_name_check;
alter table core.items add constraint items_name_check check (length(trim(name)) between 2 and 80);

create or replace function maxerp.sync_core_items()
 returns integer language plpgsql security definer
 set search_path to 'public','maxerp','core'
as $function$
declare n int := 0;
begin
  insert into core.items (code, name, uom, src, src_ref)
  select i.code, left(trim(i.name), 80),
         coalesce((select u.code from core.uoms u where u.code = upper(trim(i.uom))), 'NOS'),
         'MASTER_BOM', 'IMS_ERP'
  from maxerp.item i
  where i.code ~ '^1[1-6]\d{9}$' and length(trim(i.name)) >= 2
  on conflict (code) do update set name = excluded.name, updated_at = now()
    where core.items.name is distinct from excluded.name;
  get diagnostics n = row_count;
  return n;
end $function$;

select maxerp.sync_core_items();
