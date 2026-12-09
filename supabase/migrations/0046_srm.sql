-- MAX ERP — Suppliers (SRM): supplier management like SAP SRM.
-- Own permission key "srm" (DEPL Admin → Users & Permissions). Its records are the
-- srm_* collections in maxerp.docs: srm_sup (supplier profile: approval, block,
-- certificates, audits), srm_asn (advance shipping notices, series ASN) and
-- srm_sync (what was imported from the VMS and IQC sheets).
-- A person with only "srm" also reads what supplier management is about:
-- MAX ERP purchase orders, receipts, purchase invoices, payments, Kitting 360
-- GRNs and LabQC inspections (read only; writing them still needs their module).

insert into adm.modules (module_key, display_name, url, sort_order, is_live, actions, icon, description)
select 'srm', 'Suppliers (SRM)', '/modules/erp/', 45, true, array['view','add','edit','admin'], '🤝',
       'Supplier management: profiles, approval and block, ASN, pending orders, lot rejections, payments, vendor rating'
where not exists (select 1 from adm.modules where module_key = 'srm');

create or replace function maxerp.coll_module(p_coll text) returns text
language sql immutable set search_path to 'pg_catalog' as $$
  select case
    when p_coll like 'smp\_%' then 'sampark' when p_coll like 'job\_%' then 'jobber' when p_coll like 'qc\_%' then 'qc'
    when p_coll like 'dcm\_%' then 'doc'     when p_coll like 'iso\_%' then 'iso'    when p_coll like 'chg\_%' then 'chg'
    when p_coll like 'tly\_%' then 'tally'   when p_coll like 'srm\_%' then 'srm'
    else 'maxerp' end
$$;

create or replace function maxerp.can_read(p_coll text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select app.has_perm(maxerp.coll_module(p_coll), 'view')
      or (p_coll in ('vendors','erp_supplier','erp_customer') and maxerp.can_open())
      or (p_coll = 'grn' and app.has_perm('qc','view'))
      or (p_coll = 'corrections' and app.has_perm('chg','view'))
      or (p_coll in ('erp_po','erp_pr','erp_pinv','erp_pay','grn','qc_lot') and app.has_perm('srm','view'))
$$;

-- srm opens MAX ERP, and MAX ERP's menu sees the srm permission
do $$
declare src text;
begin
  src := pg_get_functiondef('maxerp.can_open()'::regprocedure);
  if position('''srm''' in src) = 0 then
    src := replace(src, 'or app.has_perm(''hr'',''view'') or app.has_perm(''acc'',''view'')',
                        'or app.has_perm(''hr'',''view'') or app.has_perm(''acc'',''view'') or app.has_perm(''srm'',''view'')');
    if position('''srm''' in src) = 0 then raise exception 'can_open text not as expected'; end if;
    execute src;
  end if;
  src := pg_get_functiondef('public.maxerp_load()'::regprocedure);
  if position('''srm''' in src) = 0 then
    src := replace(src, '''admin'',''hr'',''acc'']', '''admin'',''hr'',''acc'',''srm'']');
    if position('''srm''' in src) = 0 then raise exception 'maxerp_load text not as expected'; end if;
    execute src;
  end if;
  src := pg_get_functiondef('public.maxerp_next_code(text)'::regprocedure);
  if position('''srm_asn''' in src) = 0 then
    src := replace(src, '(''chg_req'',''CR'',''chg'')', '(''chg_req'',''CR'',''chg''), (''srm_asn'',''ASN'',''srm'')');
    if position('''srm_asn''' in src) = 0 then raise exception 'maxerp_next_code text not as expected'; end if;
    execute src;
  end if;
end $$;

insert into app.code_series_def (series, description)
select 'ASN', 'Advance shipping notice (Suppliers / SRM)'
where not exists (select 1 from app.code_series_def where series = 'ASN');
