-- Supplier profiles (srm_sup) are the supplier master for purchasing: anyone who opens
-- MAX ERP reads them (like vendors / erp_supplier), so a Blocked supplier stops a PO for
-- every buyer, not only for people with "Suppliers (SRM)". Writing still needs srm "add".
create or replace function maxerp.can_read(p_coll text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select app.has_perm(maxerp.coll_module(p_coll), 'view')
      or (p_coll in ('vendors','erp_supplier','erp_customer','srm_sup') and maxerp.can_open())
      or (p_coll = 'grn' and app.has_perm('qc','view'))
      or (p_coll = 'corrections' and app.has_perm('chg','view'))
      or (p_coll in ('erp_po','erp_pr','erp_pinv','erp_pay','grn','qc_lot') and app.has_perm('srm','view'))
$$;
