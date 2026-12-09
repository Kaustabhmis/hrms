-- Audit 2026-12-09: lock down functions from the retired first ERP build.
-- None of these is called by any current screen, and none checks the
-- caller's permissions, so any signed-in account could run them
-- (delete_demo_data, user_emails, accept_order ...). Only the server keeps
-- the right to run them; the data they worked on is left as it is.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'accept_order','create_purchase_return','delete_demo_data','dispatch_order','edit_po',
      'expert_add_purchase_lines','expert_challans','expert_import_finish','expert_import_start',
      'expert_opening_stock','expert_upsert_items','expert_upsert_parties','issue_kit',
      'load_demo_data','make_po_from_pr','next_doc_no','post_grn_checked','record_iqc',
      'record_production','user_emails')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- The view reads with the caller's rights instead of its owner's.
alter view public.latest_scores set (security_invoker = true);

-- Fixed search path.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'app' and p.proname = 'today_ist'
  loop
    execute format('alter function %s set search_path = pg_catalog, public', f);
  end loop;
end $$;
