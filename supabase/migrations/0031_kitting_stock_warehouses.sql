-- =====================================================================
-- KITTING 360 · STOCK (ERPNext-mapped): Warehouse tree, per-warehouse ledger,
-- Bin / projected qty (derived), Stock Entry (issue / receipt / transfer),
-- Stock Reconciliation (opening count + recounts). No negative stock anywhere.
-- =====================================================================
insert into app.code_series_def (series, description) values ('STE', 'Stock entry'), ('SRC', 'Stock reconciliation / count')
on conflict (series) do nothing;

-- ---------- Warehouses ----------
create table if not exists kit.warehouses (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-Z0-9-]{2,20}$'),
  name       text not null,
  parent_id  uuid references kit.warehouses(id),
  is_group   boolean not null default false,
  wh_type    text not null check (wh_type in ('GROUP','STORE','WIP','FG','REJECTED')),
  plant_unit text,
  sort_order int not null default 100,
  is_active  boolean not null default true
);
alter table kit.warehouses enable row level security;
insert into kit.warehouses (code, name, is_group, wh_type, sort_order) values ('DEPL', 'All warehouses - DEPL', true, 'GROUP', 0) on conflict (code) do nothing;
insert into kit.warehouses (code, name, parent_id, wh_type, plant_unit, sort_order)
select v.code, v.name, (select id from kit.warehouses where code = 'DEPL'), v.t, v.p, v.s
from (values ('MAIN','Main Store','STORE',null,10), ('REJ','Rejected Store','REJECTED',null,20), ('FG','Finished Goods Store','FG',null,30),
             ('WIP-SHAFT','WIP - Shafts & Machining','WIP','Shafts & Machining',40), ('WIP-GEAR','WIP - Gearbox','WIP','Gearbox',41),
             ('WIP-DIE','WIP - Die Casting','WIP','Die Casting',42), ('WIP-MOULD','WIP - Injection Moulding','WIP','Injection Molding',43),
             ('WIP-WIND1','WIP - Winding Plant 1','WIP','Stator Winding P1',44), ('WIP-WIND2','WIP - Winding Plant 2','WIP','Stator Winding P2',45),
             ('WIP-ASSY','WIP - Final Assembly','WIP','Final Assembly',46)) v(code, name, t, p, s)
on conflict (code) do nothing;

-- ---------- Ledger gets a warehouse (table is empty: safe to require it) ----------
alter table kit.stock_ledger add column if not exists warehouse_id uuid references kit.warehouses(id);
do $$ begin
  if exists (select 1 from kit.stock_ledger) then
    raise exception 'kit.stock_ledger already has rows: assign their warehouse before running this migration';
  end if;
end $$;
alter table kit.stock_ledger alter column warehouse_id set not null;
alter table kit.stock_ledger drop constraint if exists stock_ledger_src_type_src_line_id_key;
create unique index if not exists stock_ledger_once on kit.stock_ledger (src_type, src_line_id, warehouse_id);
create index if not exists stock_ledger_wh_item on kit.stock_ledger (warehouse_id, item_id, txn_date);
alter table kit.stock_ledger drop constraint if exists stock_ledger_src_type_check;
alter table kit.stock_ledger add constraint stock_ledger_src_type_check
  check (src_type in ('GRN','GRN_CANCEL','STE','STE_CANCEL','SRC','SRC_CANCEL'));

-- The one door into the ledger. Locks each item+warehouse, refuses a balance below zero,
-- and is idempotent (same source line + warehouse never posts twice). Not callable from the browser.
create or replace function kit.post_moves(p_rows jsonb) returns void
language plpgsql security definer set search_path = kit, core, public as $$
declare r record; bal numeric;
begin
  for r in select (x->>'item_id')::uuid item_id, (x->>'warehouse_id')::uuid wh, (x->>'qty')::numeric qty, (x->>'rate')::numeric rate,
                  x->>'src_type' st, (x->>'src_id')::uuid sid, (x->>'src_line_id')::uuid slid, x->>'note' note, coalesce((x->>'txn_date')::date, app.today_ist()) d
           from jsonb_array_elements(p_rows) x order by 1, 2 loop
    perform pg_advisory_xact_lock(hashtext('stock:' || r.item_id::text || ':' || r.wh::text));
    if exists (select 1 from kit.stock_ledger where src_type = r.st and src_line_id = r.slid and warehouse_id = r.wh) then continue; end if;
    if r.qty < 0 then
      select coalesce(sum(qty), 0) into bal from kit.stock_ledger where item_id = r.item_id and warehouse_id = r.wh;
      if bal + r.qty < 0 then
        raise exception 'Not enough stock: % in % has %, needs %', (select name from core.items where id = r.item_id),
          (select name from kit.warehouses where id = r.wh), bal, -r.qty;
      end if;
    end if;
    insert into kit.stock_ledger (item_id, warehouse_id, txn_date, qty, rate, src_type, src_id, src_line_id, note)
    values (r.item_id, r.wh, r.d, r.qty, r.rate, r.st, r.sid, r.slid, r.note);
  end loop;
end $$;
revoke execute on function kit.post_moves(jsonb) from public, anon, authenticated;

-- ---------- GRN now posts into Main Store through kit.post_moves ----------
create or replace function kraya.approve_grn(p_grn_id uuid) returns jsonb
language plpgsql security definer set search_path = kraya, kit, gate, public as $$
declare v kraya.grn; over text; v_wh uuid := (select id from kit.warehouses where code = 'MAIN');
begin
  if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission to approve a GRN'; end if;
  select * into v from kraya.grn where id = p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v.status = 'APPROVED' then return to_jsonb(v); end if;
  if v.status <> 'DRAFT' then raise exception 'This GRN is %', v.status; end if;
  perform 1 from kraya.po where id in (select pl.po_id from kraya.grn_lines g join kraya.po_lines pl on pl.id = g.po_line_id where g.grn_id = p_grn_id) for update;
  select i.name into over from kraya.grn_lines g join kraya.v_po_lines pl on pl.id = g.po_line_id join core.items i on i.id = g.item_id
   where g.grn_id = p_grn_id and pl.pending_qty is not null and g.qty > pl.pending_qty limit 1;
  if over is not null then raise exception 'More than ordered: % is above the pending quantity on its PO', over; end if;
  if exists (select 1 from gate.passes where id = v.gate_pass_id and status <> 'OPEN') then raise exception 'The gate pass is no longer open'; end if;
  perform kit.post_moves((select jsonb_agg(jsonb_build_object('item_id', g.item_id, 'warehouse_id', v_wh, 'qty', g.qty, 'rate', g.rate,
           'src_type', 'GRN', 'src_id', v.id, 'src_line_id', g.id, 'note', v.grn_no)) from kraya.grn_lines g where g.grn_id = p_grn_id));
  update kraya.grn set status = 'APPROVED', approved_by = auth.uid(), approved_at = now() where id = p_grn_id;
  update gate.passes set status = 'CLOSED', closed_by_type = 'GRN', closed_by_id = v.id, closed_at = now() where id = v.gate_pass_id;
  update kraya.po p set status = 'CLOSED', closed_reason = 'Fully received'
   where p.po_type = 'FIXED' and p.status = 'RELEASED'
     and p.id in (select pl.po_id from kraya.grn_lines g join kraya.po_lines pl on pl.id = g.po_line_id where g.grn_id = p_grn_id)
     and not exists (select 1 from kraya.v_po_lines x where x.po_id = p.id and x.pending_qty > 0);
  return (select to_jsonb(h) from kraya.grn h where h.id = p_grn_id);
end $$;

create or replace function kraya.cancel_grn(p_grn_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = kraya, kit, gate, public as $$
declare v kraya.grn;
begin
  if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission to cancel a GRN'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed to cancel a GRN'; end if;
  select * into v from kraya.grn where id = p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v.status = 'CANCELLED' then return to_jsonb(v); end if;
  if v.status = 'APPROVED' then
    -- Reverse exactly what was posted (same warehouse). post_moves refuses if that stock was already moved or used.
    perform kit.post_moves((select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'warehouse_id', l.warehouse_id, 'qty', -l.qty, 'rate', l.rate,
             'src_type', 'GRN_CANCEL', 'src_id', v.id, 'src_line_id', l.src_line_id, 'note', v.grn_no || ' cancelled'))
             from kit.stock_ledger l where l.src_type = 'GRN' and l.src_id = v.id));
    update gate.passes set status = 'OPEN', closed_by_type = null, closed_by_id = null, closed_at = null
     where id = v.gate_pass_id and closed_by_type = 'GRN' and closed_by_id = v.id;
    update kraya.po set status = 'RELEASED', closed_reason = null
     where status = 'CLOSED' and closed_reason = 'Fully received'
       and id in (select pl.po_id from kraya.grn_lines g join kraya.po_lines pl on pl.id = g.po_line_id where g.grn_id = p_grn_id);
  end if;
  update kraya.grn set status = 'CANCELLED', cancel_reason = trim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_grn_id;
  return (select to_jsonb(h) from kraya.grn h where h.id = p_grn_id);
end $$;

-- ---------- Stock Entry ----------
create table if not exists kit.stock_entries (
  id            uuid primary key default gen_random_uuid(),
  entry_no      text not null unique,
  purpose       text not null check (purpose in ('MATERIAL_ISSUE','MATERIAL_RECEIPT','MATERIAL_TRANSFER')),
  posting_date  date not null default app.today_ist(),
  remarks       text,
  status        text not null default 'DRAFT' check (status in ('DRAFT','SUBMITTED','CANCELLED')),
  created_by    uuid default auth.uid(), created_on timestamptz not null default now(),
  submitted_by  uuid, submitted_at timestamptz,
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  constraint ste_receipt_needs_reason check (purpose <> 'MATERIAL_RECEIPT' or length(trim(coalesce(remarks, ''))) >= 5),
  constraint ste_cancel_reason check (status <> 'CANCELLED' or length(trim(coalesce(cancel_reason, ''))) >= 5)
);
alter table kit.stock_entries enable row level security;
create table if not exists kit.stock_entry_lines (
  id        uuid primary key default gen_random_uuid(),
  entry_id  uuid not null references kit.stock_entries(id),
  line_no   int not null,
  item_id   uuid not null references core.items(id),
  qty       numeric not null check (qty > 0),
  from_wh   uuid references kit.warehouses(id),
  to_wh     uuid references kit.warehouses(id),
  rate      numeric check (rate >= 0),
  note      text,
  constraint ste_line_wh check (from_wh is distinct from to_wh)
);
alter table kit.stock_entry_lines enable row level security;

create or replace function kit.save_stock_entry(p_id uuid, p jsonb, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = kit, core, public as $$
declare v kit.stock_entries; v_id uuid := p_id; v_purpose text := p->>'purpose'; bad text;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" permission to make a stock entry'; end if;
  if v_purpose = 'MATERIAL_RECEIPT' and not app.has_perm('kit', 'admin') then
    raise exception 'Material from outside comes in through Gate and GRN. A direct receipt needs Kitting 360 "admin".';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one item'; end if;
  select coalesce(i.name, l->>'item_id') into bad from jsonb_array_elements(p_lines) l left join core.items i on i.id = (l->>'item_id')::uuid
   where i.id is null or not i.is_active
      or coalesce((l->>'qty')::numeric, 0) <= 0
      or (v_purpose in ('MATERIAL_ISSUE','MATERIAL_TRANSFER') and nullif(l->>'from_wh', '') is null)
      or (v_purpose in ('MATERIAL_RECEIPT','MATERIAL_TRANSFER') and nullif(l->>'to_wh', '') is null)
      or (v_purpose = 'MATERIAL_TRANSFER' and l->>'from_wh' = l->>'to_wh') limit 1;
  if bad is not null then raise exception 'Check the line for %: item, quantity and warehouses are needed (from and to must differ)', bad; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l join kit.warehouses w on w.id in (nullif(l->>'from_wh','')::uuid, nullif(l->>'to_wh','')::uuid) where w.is_group or not w.is_active) then
    raise exception 'Choose a real warehouse (not the group)';
  end if;
  if v_id is null then
    insert into kit.stock_entries (entry_no, purpose, posting_date, remarks)
    values (app.next_code('STE'), v_purpose, coalesce((p->>'posting_date')::date, app.today_ist()), nullif(trim(p->>'remarks'), '')) returning id into v_id;
  else
    select * into v from kit.stock_entries where id = v_id for update;
    if not found or v.status <> 'DRAFT' then raise exception 'Only a draft stock entry can be changed'; end if;
    update kit.stock_entries set purpose = v_purpose, posting_date = coalesce((p->>'posting_date')::date, app.today_ist()), remarks = nullif(trim(p->>'remarks'), '') where id = v_id;
    delete from kit.stock_entry_lines where entry_id = v_id;
  end if;
  insert into kit.stock_entry_lines (entry_id, line_no, item_id, qty, from_wh, to_wh, rate, note)
  select v_id, x.ord, (x.l->>'item_id')::uuid, (x.l->>'qty')::numeric,
         case when v_purpose <> 'MATERIAL_RECEIPT' then nullif(x.l->>'from_wh','')::uuid end,
         case when v_purpose <> 'MATERIAL_ISSUE' then nullif(x.l->>'to_wh','')::uuid end,
         nullif(x.l->>'rate','')::numeric, nullif(trim(x.l->>'note'), '')
  from jsonb_array_elements(p_lines) with ordinality as x(l, ord);
  return (select to_jsonb(e) from kit.stock_entries e where e.id = v_id);
end $$;

create or replace function kit.submit_stock_entry(p_id uuid) returns jsonb
language plpgsql security definer set search_path = kit, public as $$
declare v kit.stock_entries;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" permission'; end if;
  select * into v from kit.stock_entries where id = p_id for update;
  if not found then raise exception 'Stock entry not found'; end if;
  if v.status = 'SUBMITTED' then return to_jsonb(v); end if;
  if v.status <> 'DRAFT' then raise exception 'This stock entry is %', v.status; end if;
  if v.purpose = 'MATERIAL_RECEIPT' and not app.has_perm('kit', 'admin') then raise exception 'A direct receipt needs Kitting 360 "admin"'; end if;
  -- out-moves first (each line from its "from" store), then in-moves; rate for transfers/issues = last known rate of the item
  perform kit.post_moves((select jsonb_agg(m) from (
     select jsonb_build_object('item_id', l.item_id, 'warehouse_id', l.from_wh, 'qty', -l.qty, 'src_type', 'STE', 'src_id', v.id, 'src_line_id', l.id,
              'note', v.entry_no, 'txn_date', v.posting_date,
              'rate', (select s.rate from kit.stock_ledger s where s.item_id = l.item_id and s.rate is not null and s.qty > 0 order by s.id desc limit 1)) m
       from kit.stock_entry_lines l where l.entry_id = v.id and l.from_wh is not null
     union all
     select jsonb_build_object('item_id', l.item_id, 'warehouse_id', l.to_wh, 'qty', l.qty, 'src_type', 'STE', 'src_id', v.id, 'src_line_id', l.id,
              'note', v.entry_no, 'txn_date', v.posting_date,
              'rate', coalesce(l.rate, (select s.rate from kit.stock_ledger s where s.item_id = l.item_id and s.rate is not null and s.qty > 0 order by s.id desc limit 1)))
       from kit.stock_entry_lines l where l.entry_id = v.id and l.to_wh is not null) z));
  update kit.stock_entries set status = 'SUBMITTED', submitted_by = auth.uid(), submitted_at = now() where id = p_id;
  return (select to_jsonb(e) from kit.stock_entries e where e.id = p_id);
end $$;

create or replace function kit.cancel_stock_entry(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = kit, public as $$
declare v kit.stock_entries;
begin
  if not app.has_perm('kit', 'edit') then raise exception 'You need Kitting 360 "edit" permission to cancel a stock entry'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed'; end if;
  select * into v from kit.stock_entries where id = p_id for update;
  if not found then raise exception 'Stock entry not found'; end if;
  if v.status = 'CANCELLED' then return to_jsonb(v); end if;
  if v.status = 'SUBMITTED' then
    perform kit.post_moves((select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'warehouse_id', l.warehouse_id, 'qty', -l.qty, 'rate', l.rate,
             'src_type', 'STE_CANCEL', 'src_id', v.id, 'src_line_id', l.src_line_id, 'note', v.entry_no || ' cancelled'))
             from kit.stock_ledger l where l.src_type = 'STE' and l.src_id = v.id));
    -- each reversal row is checked on its own store: stock that already left the "to" store cannot be pulled back
  end if;
  update kit.stock_entries set status = 'CANCELLED', cancel_reason = trim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_id;
  return (select to_jsonb(e) from kit.stock_entries e where e.id = p_id);
end $$;

-- ---------- Stock Reconciliation (opening count / recount) ----------
create table if not exists kit.stock_counts (
  id            uuid primary key default gen_random_uuid(),
  count_no      text not null unique,
  purpose       text not null check (purpose in ('OPENING','RECOUNT')),
  count_date    date not null default app.today_ist(),
  warehouse_id  uuid not null references kit.warehouses(id),
  remarks       text,
  status        text not null default 'DRAFT' check (status in ('DRAFT','SUBMITTED','CANCELLED')),
  created_by    uuid default auth.uid(), created_on timestamptz not null default now(),
  submitted_by  uuid, submitted_at timestamptz,
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  constraint src_cancel_reason check (status <> 'CANCELLED' or length(trim(coalesce(cancel_reason, ''))) >= 5)
);
alter table kit.stock_counts enable row level security;
create table if not exists kit.stock_count_lines (
  id          uuid primary key default gen_random_uuid(),
  count_id    uuid not null references kit.stock_counts(id),
  item_id     uuid not null references core.items(id),
  counted_qty numeric not null check (counted_qty >= 0),
  rate        numeric check (rate >= 0),               -- valuation rate for added stock
  system_qty  numeric,                                 -- snapshot taken at submit
  unique (count_id, item_id)
);
alter table kit.stock_count_lines enable row level security;

create or replace function kit.save_stock_count(p_id uuid, p jsonb, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = kit, core, public as $$
declare v kit.stock_counts; v_id uuid := p_id;
begin
  if not app.has_perm('kit', 'admin') then raise exception 'A stock count needs Kitting 360 "admin" permission'; end if;
  if (p->>'purpose') = 'OPENING' and exists (select 1 from kit.stock_counts where purpose = 'OPENING' and status = 'SUBMITTED'
        and warehouse_id = (p->>'warehouse_id')::uuid and id is distinct from v_id) then
    raise exception 'This warehouse already has a submitted opening count. Use a recount instead.';
  end if;
  if exists (select 1 from kit.warehouses where id = (p->>'warehouse_id')::uuid and (is_group or not is_active)) then raise exception 'Choose a real warehouse (not the group)'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one counted item'; end if;
  if v_id is null then
    insert into kit.stock_counts (count_no, purpose, count_date, warehouse_id, remarks)
    values (app.next_code('SRC'), p->>'purpose', coalesce((p->>'count_date')::date, app.today_ist()), (p->>'warehouse_id')::uuid, nullif(trim(p->>'remarks'), ''))
    returning id into v_id;
  else
    select * into v from kit.stock_counts where id = v_id for update;
    if not found or v.status <> 'DRAFT' then raise exception 'Only a draft count can be changed'; end if;
    update kit.stock_counts set purpose = p->>'purpose', count_date = coalesce((p->>'count_date')::date, app.today_ist()),
           warehouse_id = (p->>'warehouse_id')::uuid, remarks = nullif(trim(p->>'remarks'), '') where id = v_id;
    delete from kit.stock_count_lines where count_id = v_id;
  end if;
  insert into kit.stock_count_lines (count_id, item_id, counted_qty, rate)
  select v_id, (l->>'item_id')::uuid, (l->>'counted_qty')::numeric, nullif(l->>'rate','')::numeric from jsonb_array_elements(p_lines) l;
  return (select to_jsonb(c) from kit.stock_counts c where c.id = v_id);
end $$;

-- Submit: ledger moves by (counted − system) for each line, so the store ends exactly at the counted figure.
create or replace function kit.submit_stock_count(p_id uuid) returns jsonb
language plpgsql security definer set search_path = kit, public as $$
declare v kit.stock_counts;
begin
  if not app.has_perm('kit', 'admin') then raise exception 'A stock count needs Kitting 360 "admin" permission'; end if;
  select * into v from kit.stock_counts where id = p_id for update;
  if not found then raise exception 'Count not found'; end if;
  if v.status = 'SUBMITTED' then return to_jsonb(v); end if;
  if v.status <> 'DRAFT' then raise exception 'This count is %', v.status; end if;
  perform pg_advisory_xact_lock(hashtext('stock:' || l.item_id::text || ':' || v.warehouse_id::text)) from kit.stock_count_lines l where l.count_id = p_id;
  update kit.stock_count_lines l set system_qty = coalesce((select sum(s.qty) from kit.stock_ledger s where s.item_id = l.item_id and s.warehouse_id = v.warehouse_id), 0)
   where l.count_id = p_id;
  perform kit.post_moves(coalesce((select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'warehouse_id', v.warehouse_id, 'qty', l.counted_qty - l.system_qty,
           'rate', coalesce(l.rate, (select s.rate from kit.stock_ledger s where s.item_id = l.item_id and s.rate is not null and s.qty > 0 order by s.id desc limit 1)),
           'src_type', 'SRC', 'src_id', v.id, 'src_line_id', l.id, 'note', v.count_no || case v.purpose when 'OPENING' then ' opening' else ' recount' end, 'txn_date', v.count_date))
         from kit.stock_count_lines l where l.count_id = p_id and l.counted_qty <> l.system_qty), '[]'));
  update kit.stock_counts set status = 'SUBMITTED', submitted_by = auth.uid(), submitted_at = now() where id = p_id;
  return (select to_jsonb(c) from kit.stock_counts c where c.id = p_id);
end $$;

create or replace function kit.cancel_stock_count(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = kit, public as $$
declare v kit.stock_counts;
begin
  if not app.has_perm('kit', 'admin') then raise exception 'A stock count needs Kitting 360 "admin" permission'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed'; end if;
  select * into v from kit.stock_counts where id = p_id for update;
  if not found then raise exception 'Count not found'; end if;
  if v.status = 'CANCELLED' then return to_jsonb(v); end if;
  if v.status = 'SUBMITTED' then
    perform kit.post_moves(coalesce((select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'warehouse_id', l.warehouse_id, 'qty', -l.qty, 'rate', l.rate,
             'src_type', 'SRC_CANCEL', 'src_id', v.id, 'src_line_id', l.src_line_id, 'note', v.count_no || ' cancelled'))
             from kit.stock_ledger l where l.src_type = 'SRC' and l.src_id = v.id), '[]'));
  end if;
  update kit.stock_counts set status = 'CANCELLED', cancel_reason = trim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_id;
  return (select to_jsonb(c) from kit.stock_counts c where c.id = p_id);
end $$;

-- ---------- Bin + projected (derived) ----------
create or replace view kit.v_bin with (security_invoker = true) as
select l.item_id, l.warehouse_id, w.code as wh_code, w.name as wh_name, i.code, i.name, i.uom, i.item_class,
       sum(l.qty) as actual_qty, sum(l.value) as stock_value, max(l.txn_date) as last_move
from kit.stock_ledger l join kit.warehouses w on w.id = l.warehouse_id join core.items i on i.id = l.item_id
group by l.item_id, l.warehouse_id, w.code, w.name, i.code, i.name, i.uom, i.item_class;

-- projected = actual (all stores) + ordered (released/approved PO pending) + requested (open purchase indents) − reserved (work orders: next build)
create or replace view kit.v_projected with (security_invoker = true) as
select i.id as item_id, i.code, i.name, i.uom, i.item_class,
       coalesce(a.actual, 0) as actual_qty, coalesce(o.ordered, 0) as ordered_qty, coalesce(r.requested, 0) as requested_qty, 0::numeric as reserved_qty,
       coalesce(a.actual, 0) + coalesce(o.ordered, 0) + coalesce(r.requested, 0) as projected_qty, a.value as stock_value
from core.items i
left join (select item_id, sum(qty) actual, sum(value) value from kit.stock_ledger group by item_id) a on a.item_id = i.id
left join (select pl.item_id, sum(pl.pending_qty) ordered from kraya.v_po_lines pl join kraya.po p on p.id = pl.po_id
            where p.status in ('APPROVED','RELEASED') and pl.pending_qty > 0 group by pl.item_id) o on o.item_id = i.id
left join (select item_id, sum(qty) requested from kraya.indents where status = 'OPEN' group by item_id) r on r.item_id = i.id
where i.item_class <> 'FG' and (a.actual is not null or o.ordered is not null or r.requested is not null);

create or replace view kit.v_stock_entries with (security_invoker = true) as
select e.*, (select count(*) from kit.stock_entry_lines l where l.entry_id = e.id) as lines from kit.stock_entries e;
create or replace view kit.v_stock_counts with (security_invoker = true) as
select c.*, w.name as wh_name, (select count(*) from kit.stock_count_lines l where l.count_id = c.id) as lines from kit.stock_counts c join kit.warehouses w on w.id = c.warehouse_id;

-- ---------- guards ----------
create or replace function kit.tg_doc_guard() returns trigger language plpgsql set search_path = kit, public as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
    if tg_table_name in ('stock_entry_lines','stock_count_lines') then return old; end if;   -- draft reconcile inside RPCs only
    raise exception 'Stock documents are never deleted. Cancel them with a reason instead.';
  end if;
  if tg_table_name = 'stock_entries' then
    if (new.entry_no, new.created_by, new.created_on) is distinct from (old.entry_no, old.created_by, old.created_on) then raise exception 'Number, maker and time cannot be changed'; end if;
  elsif tg_table_name = 'stock_counts' then
    if (new.count_no, new.created_by, new.created_on) is distinct from (old.count_no, old.created_by, old.created_on) then raise exception 'Number, maker and time cannot be changed'; end if;
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['stock_entries','stock_entry_lines','stock_counts','stock_count_lines'] loop
    execute format('drop trigger if exists guard on kit.%I', t);
    execute format('create trigger guard before update or delete on kit.%I for each row execute function kit.tg_doc_guard()', t);
  end loop; end $$;
revoke execute on function kit.tg_doc_guard() from public, anon, authenticated;

-- ---------- grants + RLS ----------
grant select on kit.warehouses, kit.stock_entries, kit.stock_entry_lines, kit.stock_counts, kit.stock_count_lines,
  kit.v_bin, kit.v_projected, kit.v_stock_entries, kit.v_stock_counts to authenticated;
do $$ declare t text; begin
  foreach t in array array['warehouses','stock_entries','stock_entry_lines','stock_counts','stock_count_lines'] loop
    execute format('drop policy if exists read_kit on kit.%I', t);
    execute format('create policy read_kit on kit.%I for select to authenticated using ((select app.has_perm(''kit'',''view'')) or (select app.has_perm(''kraya'',''view'')))', t);
  end loop; end $$;
revoke execute on function kit.save_stock_entry(uuid, jsonb, jsonb), kit.submit_stock_entry(uuid), kit.cancel_stock_entry(uuid, text),
  kit.save_stock_count(uuid, jsonb, jsonb), kit.submit_stock_count(uuid), kit.cancel_stock_count(uuid, text) from public, anon;
grant execute on function kit.save_stock_entry(uuid, jsonb, jsonb), kit.submit_stock_entry(uuid), kit.cancel_stock_entry(uuid, text),
  kit.save_stock_count(uuid, jsonb, jsonb), kit.submit_stock_count(uuid), kit.cancel_stock_count(uuid, text) to authenticated;
notify pgrst, 'reload schema';
