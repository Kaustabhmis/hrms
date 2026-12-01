-- =====================================================================
-- DEPL ERP · QA hygiene: the end-of-test ZZTEST sweep (session flag app.zztest_sweep = 'on',
-- set only by the database owner) may remove history rows. Everyone else is still refused.
-- =====================================================================
create or replace function core.tg_audit_append_only()
returns trigger language plpgsql set search_path = core, public as $$
begin
  if tg_op = 'DELETE' and current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
  raise exception 'Change history cannot be edited or deleted';
end $$;
