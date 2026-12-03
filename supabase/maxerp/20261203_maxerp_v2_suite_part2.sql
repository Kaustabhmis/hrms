-- ============================================================================
-- MAX ERP v2 — suite, part 2: the four public functions in their final form,
-- the new document series, and the seven modules switched on in the portal.
-- ============================================================================

create or replace function public.maxerp_master() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v jsonb;
begin
  if not maxerp.can_open() then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  with st as (select * from maxerp.ims_stock(null)),
  comps as (
    select jsonb_object_agg(s.sku_code, jsonb_build_object(
      'name', s.item_name, 'stock', coalesce(st.qty,0), 'uom', coalesce(s.uom,''), 'cat', coalesce(s.category,''),
      'lead', coalesce(s.lead_time,0), 'dLow', coalesce(s.adu_low,0), 'dNorm', coalesce(s.adu_normal,0), 'dPeak', coalesce(s.adu_peak,0),
      'safety', coalesce(s.safety_factor,1),
      'max', coalesce(s.adu_peak,0) * coalesce(s.lead_time,0) * coalesce(s.safety_factor,1),
      'rate', s.rate, 'vendor', s.vendor_name)) c
    from public.ims_sku s left join st on st.sku = s.sku_code where s.is_active),
  models as (
    select jsonb_agg(jsonb_build_object(
      'id', i.mid, 'fg', '', 'name', mo.brand || ' ' || mo.variant, 'brand', mo.brand,
      'size', i.size_txt, 'config', mo.variant, 'dbId', mo.id,
      'bom', coalesce((select jsonb_agg(jsonb_build_object('sku', coalesce(p.sku_code, 'NOSKU-' || left(regexp_replace(p.part_name,'\W','','g'),10)),
                                                            'item', p.part_name, 'unit', coalesce(p.unit,''), 'qty', b.qty_per) order by p.row_order)
                       from public.ims_bom b join public.ims_bom_part p on p.id = b.part_id
                       where b.model_id = mo.id and b.qty_per > 0), '[]'::jsonb)) order by mo.col_order) ms
    from public.ims_model mo join maxerp.model_ids() i on i.db_id = mo.id)
  select jsonb_build_object(
    'meta', jsonb_build_object('stockSheet', 'IMS (database)', 'stockField', 'opening + inward - consumption, plus MAX ERP movements',
                               'synced', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' IST', 'source', 'database'),
    'components', coalesce(comps.c, '{}'::jsonb), 'models', coalesce(models.ms, '[]'::jsonb))
  into v from comps, models;
  return v;
end $$;

create or replace function public.maxerp_load() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v_docs jsonb; v_inv jsonb; v_me jsonb; v_perms jsonb;
begin
  if not maxerp.can_open() then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  select jsonb_object_agg(m, jsonb_build_object('view', app.has_perm(m,'view'), 'add', app.has_perm(m,'add'), 'admin', app.has_perm(m,'admin')))
    into v_perms from unnest(array['maxerp','sampark','jobber','qc','doc','iso','chg','tally']) m;
  with readable as (select c, maxerp.can_read(c) ok from (select distinct coll c from maxerp.docs) x)
  select coalesce(jsonb_agg(jsonb_build_object('coll', d.coll, 'id', d.id, 'data', d.data)), '[]'::jsonb) into v_docs
    from maxerp.docs d join readable r on r.c = d.coll and r.ok;
  select coalesce(jsonb_agg(jsonb_build_object('sku', x.sku, 'qty', x.qty)), '[]'::jsonb) into v_inv from (
    select mv.sku, coalesce((select qty from maxerp.ims_stock(mv.sku)), 0) + mv.q as qty
    from (select sku, sum(qty) q from maxerp.stock_moves group by sku) mv) x;
  select jsonb_build_object('email', u.email, 'name', coalesce(nullif(u.full_name,''), u.email), 'role', u.role,
           'add', app.has_perm('maxerp','add'), 'admin', app.has_perm('maxerp','admin'), 'perms', v_perms)
    into v_me from adm.users u where u.user_id = auth.uid();
  return jsonb_build_object('docs', v_docs, 'inv', v_inv, 'me', v_me);
end $$;

create or replace function public.maxerp_apply(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public, maxerp as $$
declare
  op jsonb; v_path text; v_coll text; v_id text; v_data jsonb; v_sku text; v_cur numeric; v_new numeric; v_prev numeric; v_delta numeric;
  v_mod text; v_old jsonb; v_moves jsonb := '[]'::jsonb; v_n int := 0;
begin
  if not maxerp.can_open() then raise exception 'You do not have permission to use MAX ERP.' using errcode = '42501'; end if;
  if jsonb_typeof(p_ops) <> 'array' then raise exception 'Bad request'; end if;
  if jsonb_array_length(p_ops) > 1000 then raise exception 'Too many changes in one go (%).', jsonb_array_length(p_ops); end if;
  for op in select * from jsonb_array_elements(p_ops) loop
    v_n := v_n + 1;
    v_path := op->>'path';
    if v_path is null or position('/' in v_path) < 2 then raise exception 'Bad document path: %', coalesce(v_path,'(none)'); end if;
    v_coll := split_part(v_path, '/', 1);
    v_id   := substr(v_path, length(v_coll) + 2);
    v_data := case when jsonb_typeof(op->'data') = 'object' then op->'data' else null end;
    if v_data is not null and pg_column_size(v_data) > 2000000 then raise exception 'Record % is too large', v_path; end if;

    if v_coll = 'inv' then
      -- stock moves with MAX ERP postings, job work and QC rejections
      if not (app.has_perm('maxerp','add') or app.has_perm('jobber','add') or app.has_perm('qc','add')) then
        raise exception 'You cannot change stock.' using errcode = '42501';
      end if;
      if v_data is null then continue; end if;
      v_sku := coalesce(nullif(v_data->>'sku',''), v_id);
      v_new := (v_data->>'qty')::numeric;
      perform pg_advisory_xact_lock(hashtext('maxerp-stock:' || v_sku));
      v_cur := maxerp.current_stock(v_sku);
      v_prev := case when op ? 'prev' and jsonb_typeof(op->'prev') = 'number' then (op->>'prev')::numeric else v_cur end;
      v_delta := round(v_new - v_prev, 4);
      if v_delta <> 0 then
        insert into maxerp.stock_moves (sku, qty, qty_after, source, ref)
        values (v_sku, v_delta, v_cur + v_delta, coalesce(nullif(v_data->>'source',''), 'MAX ERP'), nullif(v_data->>'ref',''));
        insert into maxerp.audit (coll, doc_id, action, data) values ('inv', v_sku, 'STOCK', jsonb_build_object('delta', v_delta, 'after', v_cur + v_delta));
        v_moves := v_moves || jsonb_build_object('sku', v_sku, 'qty', v_cur + v_delta);
      end if;
      continue;
    end if;

    if v_coll !~ '^[a-z][a-z0-9_]{0,40}$' then raise exception 'Bad collection: %', v_coll; end if;
    v_mod := maxerp.coll_module(v_coll);
    if not app.has_perm(v_mod, 'add') then
      raise exception 'You do not have "add" permission for % in DEPL Admin.', v_mod using errcode = '42501';
    end if;
    if v_coll = 'erp_settings' and not app.has_perm('maxerp','admin') then
      raise exception 'Only a MAX ERP admin can change company settings.' using errcode = '42501';
    end if;
    -- Badlav: only a Badlav admin may approve or reject a change request
    if v_coll = 'chg_req' and v_data is not null and v_data->>'status' in ('Approved','Rejected') then
      select data into v_old from maxerp.docs where coll = v_coll and id = v_id;
      if coalesce(v_old->>'status','') is distinct from v_data->>'status' and not app.has_perm('chg','admin') then
        raise exception 'Only a Badlav admin can approve or reject a change request.' using errcode = '42501';
      end if;
    end if;
    if v_data is null then
      delete from maxerp.docs where coll = v_coll and id = v_id;
      insert into maxerp.audit (coll, doc_id, action) values (v_coll, v_id, 'DELETE');
    else
      insert into maxerp.docs (coll, id, data, updated_at, updated_by) values (v_coll, v_id, v_data, now(), auth.uid())
      on conflict (coll, id) do update set data = excluded.data, updated_at = now(), updated_by = auth.uid();
      insert into maxerp.audit (coll, doc_id, action, data) values (v_coll, v_id, 'SET',
        case when v_coll in ('itemimg','grnbills','dcm_doc') then v_data - 'image' - 'file' else v_data end);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'applied', v_n, 'moves', v_moves);
end $$;

create or replace function public.maxerp_next_code(p_doctype text) returns text
language plpgsql security definer set search_path = public, app as $$
declare v_series text; v_mod text;
begin
  select s, m into v_series, v_mod from (values
    ('mr','IND','maxerp'), ('po','PO','maxerp'), ('pr','GRN','maxerp'), ('dn','DSP','maxerp'), ('so','SO','maxerp'),
    ('sinv','SINV','maxerp'), ('pinv','PINV','maxerp'), ('pay','PAY','maxerp'), ('je','JV','maxerp'), ('wo','WO','maxerp'),
    ('smp_sched','OSC','sampark'), ('job_out','JWO','jobber'), ('job_in','JWI','jobber'),
    ('qc_lot','QCI','qc'), ('qc_test','QCT','qc'), ('dcm_tc','TC','doc'), ('chg_req','CR','chg')
  ) t(d, s, m) where d = p_doctype;
  if v_series is null then raise exception 'Unknown document type %', p_doctype; end if;
  if not app.has_perm(v_mod, 'add') then raise exception 'You cannot create these documents.' using errcode = '42501'; end if;
  return app.next_code(v_series);
end $$;

insert into app.code_series_def (series, description) values
  ('OSC','OEM delivery schedule (Sampark)'), ('JWO','Job work out challan (Jobber)'), ('JWI','Job work receipt (Jobber)'),
  ('QCI','Incoming inspection (LabQC)'), ('QCT','OEM lab test (LabQC)'), ('TC','Test certificate (Doc)'), ('CR','Change request (Badlav)')
on conflict (series) do nothing;

-- the seven modules are now part of MAX ERP
update adm.modules set is_live = true, url = '/modules/erp/'
where module_key in ('sampark','jobber','qc','doc','iso','chg','tally');
