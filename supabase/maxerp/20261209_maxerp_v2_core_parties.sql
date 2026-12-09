-- Audit 2026-12-09: one party list.
-- MAX ERP's suppliers and customers were only its own records plus Kitting 360
-- vendors; the 1,400+ parties in core.parties (the Masters screen, Gate) were
-- not visible there. maxerp_load() now also returns the active vendors and
-- customers of core.parties (read-only in MAX ERP; an edit saved in MAX ERP
-- is kept as its own record on top).
do $$
declare src text;
begin
  src := pg_get_functiondef('public.maxerp_load()'::regprocedure);
  if position('''parties''' in src) = 0 then
    src := replace(src,
      'return jsonb_build_object(''docs'', v_docs, ''inv'', v_inv, ''me'', v_me);',
      'return jsonb_build_object(''docs'', v_docs, ''inv'', v_inv, ''me'', v_me, ''parties'', (
         select coalesce(jsonb_agg(jsonb_build_object(''code'', p.code, ''name'', p.name, ''gstin'', p.gstin, ''phone'', p.phone,
                  ''email'', p.email, ''address'', p.address, ''is_vendor'', p.is_vendor, ''is_customer'', p.is_customer,
                  ''credit_days'', p.credit_days)), ''[]''::jsonb)
         from core.parties p where p.is_active and (p.is_vendor or p.is_customer)));');
    if position('''parties''' in src) = 0 then raise exception 'maxerp_load text not as expected'; end if;
    execute src;
  end if;
end $$;
