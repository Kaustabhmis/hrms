-- MAX ERP — correcting posted GRNs and dispatches.
-- Who may: anyone an Admin gives "Kitting 360 → edit" in Users & Permissions (Directors / Admins always).
-- Without it, a posted GRN line, a verified / rejected GRN bill or a dispatch cannot be changed or deleted;
-- a pending GRN bill can still be verified / rejected as before. The screen reverses the stock itself
-- (BOM consumption back for a dispatch, received qty out for a GRN) in the same transaction.
do $$
declare src text;
begin
  src := pg_get_functiondef('public.maxerp_load()'::regprocedure);
  if position('''edit'', app.has_perm(m,''edit'')' in src) = 0 then
    src := replace(src, '''add'', app.has_perm(m,''add''), ''admin''', '''add'', app.has_perm(m,''add''), ''edit'', app.has_perm(m,''edit''), ''admin''');
    if position('''edit'', app.has_perm(m,''edit'')' in src) = 0 then raise exception 'maxerp_load text not as expected'; end if;
    execute src;
  end if;
  src := pg_get_functiondef('public.maxerp_apply(jsonb)'::regprocedure);
  if position('posted GRN or dispatch' in src) = 0 then
    src := replace(src, E'    if v_data is null then\n      delete from maxerp.docs where coll = v_coll and id = v_id;',
      'if v_coll in (''grn'',''grnbills'',''dispatch'') and not app.has_perm(''kit'',''edit'') then
        select data into v_old from maxerp.docs where coll = v_coll and id = v_id;
        if v_old is not null and (v_data is null or v_coll <> ''grnbills'' or coalesce(v_old->>''status'','''') <> ''pending'') then
          raise exception ''Changing or deleting a posted GRN or dispatch needs "Kitting 360 → edit" — ask an Admin (Users & Permissions).'' using errcode = ''42501'';
        end if;
      end if;
    if v_data is null then
      delete from maxerp.docs where coll = v_coll and id = v_id;');
    if position('posted GRN or dispatch' in src) = 0 then raise exception 'maxerp_apply text not as expected'; end if;
    execute src;
  end if;
end $$;

update adm.modules set description = coalesce(nullif(description,''),'Kitting 360') ||
  case when coalesce(description,'') like '%Edit = correct%' then '' else ' · Edit = correct or delete posted GRN and dispatch entries (stock is re-adjusted)' end
where module_key = 'kit';
