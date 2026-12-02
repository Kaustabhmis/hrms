-- ============================================================================
-- MAX ERP v2 on the shared database (Supabase project "Skill Matrix", nmoajpbkcvcxuplojhtp).
-- Applied 2026-12-02. Kept here as the record; already in the database.
--   maxerp.docs         every MAX ERP / Kitting 360 record (orders, invoices,
--                       GRN and dispatch logs, ledger, settings ...) as JSON
--   maxerp.stock_moves  stock movements made in MAX ERP (append-only).
--                       Stock = IMS (public.ims_*) + these movements.
--   maxerp.audit        who wrote what, when (append-only)
-- Reads are governed by app.has_perm('maxerp','view'); every write goes through
-- public.maxerp_apply(), which checks 'add' (and 'admin' for settings) and
-- applies a whole batch in one transaction. The IMS tables are only read.
-- ============================================================================
create schema if not exists maxerp;
revoke all on schema maxerp from public;
grant usage on schema maxerp to authenticated;

create table if not exists maxerp.docs (
  coll        text not null check (coll ~ '^[a-z][a-z0-9_]{0,40}$' and coll <> 'inv'),
  id          text not null check (length(id) between 1 and 200),
  data        jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  primary key (coll, id)
);

create table if not exists maxerp.stock_moves (
  id         bigint generated always as identity primary key,
  sku        text not null check (length(sku) between 1 and 80),
  qty        numeric(18,4) not null check (qty <> 0),
  qty_after  numeric(18,4) not null,
  source     text not null default 'MAX ERP',
  ref        text,
  moved_at   timestamptz not null default now(),
  moved_by   uuid default auth.uid()
);
create index if not exists stock_moves_sku_idx on maxerp.stock_moves (sku);

create table if not exists maxerp.audit (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  by_user uuid default auth.uid(),
  coll    text not null,
  doc_id  text not null,
  action  text not null check (action in ('SET','DELETE','STOCK')),
  data    jsonb
);
create index if not exists audit_doc_idx on maxerp.audit (coll, doc_id);

alter table maxerp.docs enable row level security;
alter table maxerp.stock_moves enable row level security;
alter table maxerp.audit enable row level security;

drop policy if exists read_maxerp on maxerp.docs;
create policy read_maxerp on maxerp.docs for select to authenticated using ((select app.has_perm('maxerp','view')));
drop policy if exists read_maxerp on maxerp.stock_moves;
create policy read_maxerp on maxerp.stock_moves for select to authenticated using ((select app.has_perm('maxerp','view')));
drop policy if exists read_maxerp_admin on maxerp.audit;
create policy read_maxerp_admin on maxerp.audit for select to authenticated using ((select app.has_perm('maxerp','admin')));

revoke all on all tables in schema maxerp from public, anon, authenticated;
grant select on maxerp.docs, maxerp.stock_moves, maxerp.audit to authenticated;   -- writes only through the functions below

-- append-only ledger and audit, even for the owner role
create or replace function maxerp.tg_append_only() returns trigger language plpgsql as $$
begin raise exception 'MAX ERP % is append-only', tg_table_name; end $$;
drop trigger if exists append_only on maxerp.stock_moves;
create trigger append_only before update or delete on maxerp.stock_moves for each row execute function maxerp.tg_append_only();
drop trigger if exists append_only on maxerp.audit;
create trigger append_only before update or delete on maxerp.audit for each row execute function maxerp.tg_append_only();

-- ---------------------------------------------------------------- stock
-- IMS stock per SKU: opening + inward - consumption (the figure Kitting 360 shows as base)
create or replace function maxerp.ims_stock(p_sku text default null)
returns table (sku text, qty numeric)
language sql stable security definer set search_path = public, maxerp as $$
  with i as (select sku_code, sum(qty) q from public.ims_inward where p_sku is null or sku_code = p_sku group by 1),
       c as (select sku_code, sum(qty) q from public.ims_consumption where p_sku is null or sku_code = p_sku group by 1)
  select s.sku_code, coalesce(s.opening_qty,0) + coalesce(i.q,0) - coalesce(c.q,0)
  from public.ims_sku s left join i on i.sku_code = s.sku_code left join c on c.sku_code = s.sku_code
  where p_sku is null or s.sku_code = p_sku
$$;

create or replace function maxerp.current_stock(p_sku text) returns numeric
language sql stable security definer set search_path = public, maxerp as $$
  select coalesce((select qty from maxerp.ims_stock(p_sku)), 0)
       + coalesce((select sum(qty) from maxerp.stock_moves where sku = p_sku), 0)
$$;

-- (public.maxerp_master() is defined in 20261202082210_maxerp_v2_model_ids.sql)

-- ---------------------------------------------------------------- load
create or replace function public.maxerp_load() returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare v_docs jsonb; v_inv jsonb; v_me jsonb;
begin
  if not app.has_perm('maxerp','view') then raise exception 'You do not have permission to open MAX ERP' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('coll', coll, 'id', id, 'data', data)), '[]'::jsonb) into v_docs from maxerp.docs;
  select coalesce(jsonb_agg(jsonb_build_object('sku', x.sku, 'qty', x.qty)), '[]'::jsonb) into v_inv from (
    select mv.sku, coalesce((select qty from maxerp.ims_stock(mv.sku)), 0) + mv.q as qty
    from (select sku, sum(qty) q from maxerp.stock_moves group by sku) mv) x;
  select jsonb_build_object('email', u.email, 'name', coalesce(nullif(u.full_name,''), u.email), 'role', u.role,
           'add', app.has_perm('maxerp','add'), 'admin', app.has_perm('maxerp','admin'))
    into v_me from adm.users u where u.user_id = auth.uid();
  return jsonb_build_object('docs', v_docs, 'inv', v_inv, 'me', v_me);
end $$;

-- ---------------------------------------------------------------- write
-- p_ops: [{ "path": "coll/id", "data": {...} | null, "prev": number? }]
--   inv/<key>  → a stock movement: qty − prev (or − current stock when prev is absent)
--   null data  → delete the document
create or replace function public.maxerp_apply(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public, maxerp as $$
declare
  op jsonb; v_path text; v_coll text; v_id text; v_data jsonb; v_sku text; v_cur numeric; v_new numeric; v_prev numeric; v_delta numeric;
  v_moves jsonb := '[]'::jsonb; v_n int := 0;
begin
  if not app.has_perm('maxerp','add') then raise exception 'You can view MAX ERP but not change it. Ask an Admin for "add" permission.' using errcode = '42501'; end if;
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
    if v_coll in ('erp_settings') and not app.has_perm('maxerp','admin') then
      raise exception 'Only a MAX ERP admin can change company settings.' using errcode = '42501';
    end if;
    if v_data is null then
      delete from maxerp.docs where coll = v_coll and id = v_id;
      insert into maxerp.audit (coll, doc_id, action) values (v_coll, v_id, 'DELETE');
    else
      insert into maxerp.docs (coll, id, data, updated_at, updated_by) values (v_coll, v_id, v_data, now(), auth.uid())
      on conflict (coll, id) do update set data = excluded.data, updated_at = now(), updated_by = auth.uid();
      insert into maxerp.audit (coll, doc_id, action, data) values (v_coll, v_id, 'SET',
        case when v_coll in ('itemimg','grnbills') then v_data - 'image' else v_data end);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'applied', v_n, 'moves', v_moves);
end $$;

-- ---------------------------------------------------------------- numbering
-- Company-wide numbering (app.next_code): a MAX ERP purchase order and a Kraya one share the PO series.
create or replace function public.maxerp_next_code(p_doctype text) returns text
language plpgsql security definer set search_path = public, app as $$
declare v_series text;
begin
  if not app.has_perm('maxerp','add') then raise exception 'You cannot create MAX ERP documents.' using errcode = '42501'; end if;
  v_series := case p_doctype
    when 'mr' then 'IND' when 'po' then 'PO' when 'pr' then 'GRN' when 'dn' then 'DSP'
    when 'so' then 'SO' when 'sinv' then 'SINV' when 'pinv' then 'PINV' when 'pay' then 'PAY' when 'je' then 'JV' when 'wo' then 'WO'
    else null end;
  if v_series is null then raise exception 'Unknown document type %', p_doctype; end if;
  return app.next_code(v_series);
end $$;

insert into app.code_series_def (series, description) values
  ('SO','Sales order (MAX ERP)'), ('SINV','Sales invoice (MAX ERP)'), ('PINV','Purchase invoice (MAX ERP)'),
  ('PAY','Payment entry (MAX ERP)'), ('JV','Journal entry (MAX ERP)'), ('WO','Work order (MAX ERP)')
on conflict (series) do nothing;

revoke all on function public.maxerp_load(), public.maxerp_apply(jsonb), public.maxerp_next_code(text) from public, anon;
grant execute on function public.maxerp_load(), public.maxerp_apply(jsonb), public.maxerp_next_code(text) to authenticated;
revoke all on function maxerp.ims_stock(text), maxerp.current_stock(text) from public, anon, authenticated;

-- live updates to every open MAX ERP screen
do $$ begin
  begin alter publication supabase_realtime add table maxerp.docs; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table maxerp.stock_moves; exception when duplicate_object then null; end;
end $$;

-- this version replaces "MAX ERP (old)" at the same address
update adm.modules set display_name = 'MAX ERP', description = 'Kitting 360 with buying, selling, stock and accounts — one software',
  actions = array['view','add','edit','admin'], is_live = true
where module_key = 'maxerp';
