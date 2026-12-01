-- =====================================================================
-- DEPL ERP · PHASE 2 (fast v1) — Gate, Kraya (indent / PO / GRN) and the
-- Kitting 360 stock ledger. All writes go through security-definer RPCs.
-- =====================================================================

-- ---------- document series ----------
insert into app.code_series_def (series, description) values
  ('GIN', 'Gate pass - inward'), ('GOUT', 'Gate pass - outward'), ('IND', 'Purchase indent'),
  ('PO', 'Purchase order'), ('GRN', 'Goods receipt note')
on conflict (series) do nothing;

create or replace function app.today_ist() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
grant execute on function app.today_ist() to authenticated;

-- =====================================================================
-- KITTING 360 PART A: stock ledger (append-only, derived on-hand)
-- =====================================================================
create table if not exists kit.stock_ledger (
  id          bigint generated always as identity primary key,
  item_id     uuid not null references core.items(id),
  txn_date    date not null default app.today_ist(),
  qty         numeric not null check (qty <> 0),
  rate        numeric check (rate >= 0),
  value       numeric generated always as (round(qty * coalesce(rate, 0), 2)) stored,
  src_type    text not null check (src_type in ('GRN','GRN_CANCEL','OPENING','ADJUST')),
  src_id      uuid not null,
  src_line_id uuid not null,
  note        text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (src_type, src_line_id)          -- a double click can never post twice
);
create index if not exists stock_ledger_item_date on kit.stock_ledger (item_id, txn_date, id);
alter table kit.stock_ledger enable row level security;

create or replace function kit.tg_ledger_append_only() returns trigger language plpgsql set search_path = kit, public as $$
begin
  if tg_op = 'DELETE' and current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
  raise exception 'The stock ledger cannot be edited or deleted. Post a reversing entry instead.';
end $$;
drop trigger if exists append_only on kit.stock_ledger;
create trigger append_only before update or delete on kit.stock_ledger for each row execute function kit.tg_ledger_append_only();
revoke execute on function kit.tg_ledger_append_only() from public, anon, authenticated;

create or replace view kit.v_on_hand with (security_invoker = true) as
select l.item_id, i.code, i.name, i.uom, sum(l.qty) as on_hand, max(l.txn_date) as last_move
from kit.stock_ledger l join core.items i on i.id = l.item_id group by l.item_id, i.code, i.name, i.uom;

grant select on kit.stock_ledger, kit.v_on_hand to authenticated;
drop policy if exists read_ledger on kit.stock_ledger;
create policy read_ledger on kit.stock_ledger for select to authenticated
  using ((select app.has_perm('kit','view')) or (select app.has_perm('kraya','view')));

-- =====================================================================
-- GATE
-- =====================================================================
create schema if not exists gate;
revoke all on schema gate from public, anon;
grant usage on schema gate to authenticated;

create table if not exists gate.passes (
  id                uuid primary key default gen_random_uuid(),
  pass_no           text not null unique,
  direction         text not null check (direction in ('IN','OUT')),
  purpose           text not null check (purpose in ('PURCHASE','JOB_WORK_RETURN','RETURNABLE_RETURN','SALES_DISPATCH','JOB_WORK_SEND','RETURNABLE_SEND','OTHER')),
  party_id          uuid not null references core.parties(id),
  pass_date         date not null default app.today_ist(),
  vehicle_no        text not null check (length(trim(vehicle_no)) between 4 and 15),
  vehicle_norm      text generated always as (upper(regexp_replace(vehicle_no, '[^A-Za-z0-9]', '', 'g'))) stored,
  driver_name       text,
  broker            text,
  challan_no        text,
  challan_date      date,
  challan_weight_kg numeric check (challan_weight_kg > 0),
  wb_gross_kg       numeric check (wb_gross_kg > 0),
  wb_tare_kg        numeric check (wb_tare_kg >= 0),
  wb_net_kg         numeric generated always as (wb_gross_kg - wb_tare_kg) stored,
  outside_wb_net_kg numeric check (outside_wb_net_kg > 0),
  slip_path         text,
  remarks           text,
  status            text not null default 'OPEN' check (status in ('OPEN','CLOSED','CANCELLED')),
  closed_by_type    text, closed_by_id uuid, closed_at timestamptz,
  cancel_reason     text, cancelled_by uuid, cancelled_at timestamptz,
  dup_confirmed_of  text[],                                   -- pass numbers the guard warned about and the user confirmed
  entered_on        timestamptz not null default now(),       -- machine-owned
  entered_by        uuid default auth.uid(),
  constraint pass_tare_le_gross check (wb_tare_kg is null or wb_gross_kg is null or wb_tare_kg <= wb_gross_kg),
  constraint pass_purpose_fits_direction check (
    (direction = 'IN'  and purpose in ('PURCHASE','JOB_WORK_RETURN','RETURNABLE_RETURN','OTHER')) or
    (direction = 'OUT' and purpose in ('SALES_DISPATCH','JOB_WORK_SEND','RETURNABLE_SEND','OTHER'))),
  constraint pass_cancel_reason check (status <> 'CANCELLED' or length(trim(coalesce(cancel_reason, ''))) >= 5)
);
create index if not exists passes_party_date on gate.passes (party_id, pass_date);
create index if not exists passes_status on gate.passes (status, pass_date desc);
alter table gate.passes enable row level security;

create table if not exists gate.pass_lines (
  id       uuid primary key default gen_random_uuid(),
  pass_id  uuid not null references gate.passes(id),
  line_no  int not null,
  item_id  uuid not null references core.items(id),
  qty      numeric not null check (qty > 0),
  note     text
);
alter table gate.pass_lines enable row level security;

-- entered_on / entered_by / pass_no / party never change; passes are never deleted.
create or replace function gate.tg_pass_guard() returns trigger language plpgsql set search_path = gate, public as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
    raise exception 'Gate passes are never deleted. Cancel the pass with a reason instead.';
  end if;
  if (new.entered_on, new.entered_by, new.pass_no, new.party_id, new.direction) is distinct from
     (old.entered_on, old.entered_by, old.pass_no, old.party_id, old.direction) then
    raise exception 'Pass number, party, direction and entry time cannot be changed';
  end if;
  return new;
end $$;
drop trigger if exists guard on gate.passes;
create trigger guard before update or delete on gate.passes for each row execute function gate.tg_pass_guard();
create or replace function gate.tg_lines_guard() returns trigger language plpgsql set search_path = gate, public as $$
begin
  if tg_op = 'DELETE' and current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
  raise exception 'Gate pass lines cannot be changed after saving';
end $$;
drop trigger if exists guard on gate.pass_lines;
create trigger guard before update or delete on gate.pass_lines for each row execute function gate.tg_lines_guard();
revoke execute on function gate.tg_pass_guard(), gate.tg_lines_guard() from public, anon, authenticated;

-- Save a new pass. Soft duplicate guard: same party + same day + (same vehicle OR same net weight)
-- returns {status:'CHECK', matches:[…]} without saving, unless p_confirm is true.
create or replace function gate.save_pass(p jsonb, p_lines jsonb default '[]', p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = gate, core, public as $$
declare
  v_dir text := p->>'direction'; v_party uuid := (p->>'party_id')::uuid;
  v_date date := coalesce((p->>'pass_date')::date, app.today_ist());
  v_veh text := upper(regexp_replace(coalesce(p->>'vehicle_no', ''), '[^A-Za-z0-9]', '', 'g'));
  v_net numeric := (p->>'wb_gross_kg')::numeric - (p->>'wb_tare_kg')::numeric;
  v_matches jsonb; v_row gate.passes;
begin
  if not app.has_perm('gate', 'add') then raise exception 'You need Gate "add" permission to make a gate pass'; end if;
  if v_dir not in ('IN','OUT') then raise exception 'Direction must be IN or OUT'; end if;
  if not exists (select 1 from core.parties where id = v_party and is_active) then raise exception 'Choose a party from the party list'; end if;
  if v_date > app.today_ist() then raise exception 'Pass date cannot be in the future'; end if;
  perform pg_advisory_xact_lock(hashtext('gate.save_pass:' || v_party::text || v_date::text));

  select jsonb_agg(jsonb_build_object('pass_no', g.pass_no, 'vehicle_no', g.vehicle_no, 'net', g.wb_net_kg, 'at', g.entered_on, 'status', g.status))
    into v_matches
  from gate.passes g
  where g.party_id = v_party and g.pass_date = v_date and g.status <> 'CANCELLED' and g.direction = v_dir
    and (g.vehicle_norm = v_veh or (v_net is not null and g.wb_net_kg = v_net));
  if v_matches is not null and not coalesce(p_confirm, false) then
    return jsonb_build_object('status', 'CHECK', 'matches', v_matches);
  end if;

  insert into gate.passes (pass_no, direction, purpose, party_id, pass_date, vehicle_no, driver_name, broker, challan_no, challan_date,
                           challan_weight_kg, wb_gross_kg, wb_tare_kg, outside_wb_net_kg, remarks, dup_confirmed_of)
  values (app.next_code(case v_dir when 'IN' then 'GIN' else 'GOUT' end), v_dir, p->>'purpose', v_party, v_date, trim(p->>'vehicle_no'),
          nullif(trim(p->>'driver_name'), ''), nullif(trim(p->>'broker'), ''), nullif(trim(p->>'challan_no'), ''), (p->>'challan_date')::date,
          (p->>'challan_weight_kg')::numeric, (p->>'wb_gross_kg')::numeric, (p->>'wb_tare_kg')::numeric, (p->>'outside_wb_net_kg')::numeric,
          nullif(trim(p->>'remarks'), ''),
          case when v_matches is not null then array(select jsonb_array_elements(v_matches) ->> 'pass_no') end)
  returning * into v_row;

  insert into gate.pass_lines (pass_id, line_no, item_id, qty, note)
  select v_row.id, x.ord, (x.l->>'item_id')::uuid, (x.l->>'qty')::numeric, nullif(trim(x.l->>'note'), '')
  from jsonb_array_elements(coalesce(p_lines, '[]')) with ordinality as x(l, ord);
  return jsonb_build_object('status', 'SAVED', 'id', v_row.id, 'pass_no', v_row.pass_no);
end $$;

create or replace function gate.set_slip(p_pass_id uuid, p_path text) returns void
language plpgsql security definer set search_path = gate, public as $$
begin
  if not app.has_perm('gate', 'add') then raise exception 'You need Gate "add" permission'; end if;
  if p_path !~ ('^' || p_pass_id::text || '/') then raise exception 'Slip must be stored under the pass folder'; end if;
  update gate.passes set slip_path = p_path where id = p_pass_id and status <> 'CANCELLED';
  if not found then raise exception 'Pass not found or cancelled'; end if;
end $$;

create or replace function gate.cancel_pass(p_pass_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = gate, public as $$
declare v gate.passes;
begin
  if not app.has_perm('gate', 'edit') then raise exception 'You need Gate "edit" permission to cancel a pass'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed to cancel a pass'; end if;
  select * into v from gate.passes where id = p_pass_id for update;
  if not found then raise exception 'Pass not found'; end if;
  if v.status = 'CANCELLED' then return; end if;
  if v.status = 'CLOSED' then raise exception 'This pass is already closed by a %. Cancel that document first.', v.closed_by_type; end if;
  update gate.passes set status = 'CANCELLED', cancel_reason = trim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_pass_id;
end $$;

revoke execute on function gate.save_pass(jsonb, jsonb, boolean), gate.set_slip(uuid, text), gate.cancel_pass(uuid, text) from public, anon;
grant execute on function gate.save_pass(jsonb, jsonb, boolean), gate.set_slip(uuid, text), gate.cancel_pass(uuid, text) to authenticated;
revoke all on all tables in schema gate from public, anon, authenticated;
grant select on gate.passes, gate.pass_lines to authenticated;
drop policy if exists read_gate on gate.passes;
create policy read_gate on gate.passes for select to authenticated using ((select app.has_perm('gate','view')) or (select app.has_perm('kraya','view')));
drop policy if exists read_gate on gate.pass_lines;
create policy read_gate on gate.pass_lines for select to authenticated using ((select app.has_perm('gate','view')) or (select app.has_perm('kraya','view')));

-- Weighbridge slip photos: private bucket, files under <pass id>/…
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gate-slips', 'gate-slips', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
drop policy if exists gate_slips_add on storage.objects;
create policy gate_slips_add on storage.objects for insert to authenticated
  with check (bucket_id = 'gate-slips' and (select app.has_perm('gate','add')));
drop policy if exists gate_slips_read on storage.objects;
create policy gate_slips_read on storage.objects for select to authenticated
  using (bucket_id = 'gate-slips' and ((select app.has_perm('gate','view')) or (select app.has_perm('kraya','view'))));

-- =====================================================================
-- KRAYA
-- =====================================================================
create schema if not exists kraya;
revoke all on schema kraya from public, anon;
grant usage on schema kraya to authenticated;

-- Approval rules as data: who may approve a PO of this value.
create table if not exists kraya.approval_rules (
  id            serial primary key,
  doc_type      text not null default 'PO' check (doc_type in ('PO')),
  min_value     numeric not null default 0 check (min_value >= 0),
  max_value     numeric check (max_value is null or max_value > min_value),
  approver_role text not null check (approver_role in ('ADMIN','DIRECTOR')),
  note          text
);
alter table kraya.approval_rules enable row level security;
insert into kraya.approval_rules (doc_type, min_value, max_value, approver_role, note)
select * from (values ('PO', 0::numeric, 100000::numeric, 'ADMIN', 'Up to ₹1,00,000: an Admin or a Director'),
                      ('PO', 100000::numeric, null::numeric, 'DIRECTOR', 'Above ₹1,00,000: a Director')) v
where not exists (select 1 from kraya.approval_rules);

create table if not exists kraya.indents (
  id            uuid primary key default gen_random_uuid(),
  indent_no     text not null unique,
  item_id       uuid not null references core.items(id),
  qty           numeric not null check (qty > 0),
  need_by       date not null,
  reason        text not null check (length(trim(reason)) >= 3),
  stock_seen    jsonb,                     -- what free stock looked like when raised (snapshot, not a stock figure)
  status        text not null default 'OPEN' check (status in ('OPEN','ORDERED','CANCELLED')),
  po_line_id    uuid,
  cancel_reason text,
  raised_by     uuid default auth.uid(),
  raised_on     timestamptz not null default now(),
  constraint indent_cancel_reason check (status <> 'CANCELLED' or length(trim(coalesce(cancel_reason, ''))) >= 5)
);
alter table kraya.indents enable row level security;

create table if not exists kraya.po (
  id               uuid primary key default gen_random_uuid(),
  po_no            text not null unique,
  vendor_id        uuid not null references core.parties(id),
  po_type          text not null default 'FIXED' check (po_type in ('FIXED','OPEN')),
  po_date          date not null default app.today_ist(),
  valid_to         date,
  value_cap        numeric check (value_cap > 0),
  delivery_by      date,
  payment_terms    text,
  credit_days      int check (credit_days between 0 and 365),
  remarks          text,
  status           text not null default 'DRAFT' check (status in ('DRAFT','SUBMITTED','SENT_BACK','APPROVED','RELEASED','CLOSED','CANCELLED')),
  created_by       uuid default auth.uid(),
  created_on       timestamptz not null default now(),
  submitted_by     uuid, submitted_at timestamptz,
  approved_by      uuid, approved_at timestamptz,
  sent_back_by     uuid, sent_back_at timestamptz, sent_back_reason text,
  released_by      uuid, released_at timestamptz,
  closed_reason    text, cancel_reason text,
  constraint po_open_needs_validity check (po_type = 'FIXED' or (valid_to is not null and value_cap is not null)),
  constraint po_maker_not_approver check (approved_by is null or approved_by <> created_by)
);
create index if not exists po_vendor_status on kraya.po (vendor_id, status);
alter table kraya.po enable row level security;

create table if not exists kraya.po_lines (
  id        uuid primary key default gen_random_uuid(),
  po_id     uuid not null references kraya.po(id),
  line_no   int not null,
  item_id   uuid not null references core.items(id),
  qty       numeric check (qty > 0),             -- NULL only on OPEN rate contracts
  rate      numeric not null check (rate >= 0),
  disc_pct  numeric not null default 0 check (disc_pct between 0 and 100),
  gst_pct   numeric not null default 18 check (gst_pct in (0, 0.25, 3, 5, 12, 18, 28)),
  net_rate  numeric generated always as (round(rate * (1 - disc_pct / 100), 4)) stored,
  indent_id uuid references kraya.indents(id),
  unique (po_id, item_id)
);
alter table kraya.po_lines enable row level security;

create table if not exists kraya.grn (
  id            uuid primary key default gen_random_uuid(),
  grn_no        text not null unique,
  vendor_id     uuid not null references core.parties(id),
  gate_pass_id  uuid not null references gate.passes(id),
  grn_date      date not null default app.today_ist(),
  invoice_no    text,
  invoice_date  date,
  remarks       text,
  status        text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','CANCELLED')),
  created_by    uuid default auth.uid(),
  created_on    timestamptz not null default now(),
  approved_by   uuid, approved_at timestamptz,
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  constraint grn_cancel_reason check (status <> 'CANCELLED' or length(trim(coalesce(cancel_reason, ''))) >= 5)
);
-- One live GRN per gate pass.
create unique index if not exists grn_one_per_pass on kraya.grn (gate_pass_id) where status <> 'CANCELLED';
alter table kraya.grn enable row level security;

create table if not exists kraya.grn_lines (
  id         uuid primary key default gen_random_uuid(),
  grn_id     uuid not null references kraya.grn(id),
  line_no    int not null,
  po_line_id uuid not null references kraya.po_lines(id),
  item_id    uuid not null references core.items(id),
  qty        numeric not null check (qty > 0),
  rate       numeric not null check (rate >= 0),     -- copied from the PO line's net rate (src: po_line_id)
  unique (grn_id, po_line_id)
);
alter table kraya.grn_lines enable row level security;

-- Received / pending per PO line: derived from APPROVED GRNs only.
create or replace view kraya.v_po_lines with (security_invoker = true) as
select l.*, i.code, i.name, i.uom,
       coalesce((select sum(g.qty) from kraya.grn_lines g join kraya.grn h on h.id = g.grn_id where g.po_line_id = l.id and h.status = 'APPROVED'), 0) as received_qty,
       case when l.qty is null then null
            else l.qty - coalesce((select sum(g.qty) from kraya.grn_lines g join kraya.grn h on h.id = g.grn_id where g.po_line_id = l.id and h.status = 'APPROVED'), 0) end as pending_qty
from kraya.po_lines l join core.items i on i.id = l.item_id;

create or replace view kraya.v_po with (security_invoker = true) as
select p.*, v.name as vendor_name, v.gstin as vendor_gstin,
       (select count(*) from kraya.po_lines l where l.po_id = p.id) as lines,
       case when p.po_type = 'OPEN' then p.value_cap
            else (select round(sum(l.qty * l.net_rate * (1 + l.gst_pct / 100)), 2) from kraya.po_lines l where l.po_id = p.id) end as po_value
from kraya.po p join core.parties v on v.id = p.vendor_id;

-- PO value used for approval (incl. GST; OPEN = value cap).
create or replace function kraya.po_value(p_po_id uuid) returns numeric language sql stable security definer set search_path = kraya, public as $$
  select case when p.po_type = 'OPEN' then p.value_cap
              else coalesce((select round(sum(l.qty * l.net_rate * (1 + l.gst_pct / 100)), 2) from kraya.po_lines l where l.po_id = p.id), 0) end
  from kraya.po p where p.id = p_po_id
$$;

create or replace function kraya.can_approve(p_value numeric) returns boolean language sql stable security definer set search_path = kraya, public as $$
  select app.my_role() = 'DIRECTOR'
      or exists (select 1 from kraya.approval_rules r where r.doc_type = 'PO' and p_value >= r.min_value
                   and (r.max_value is null or p_value <= r.max_value) and r.approver_role = app.my_role())
$$;

-- ---------- Indent ----------
create or replace function kraya.raise_indent(p_item_id uuid, p_qty numeric, p_need_by date, p_reason text) returns jsonb
language plpgsql security definer set search_path = kraya, kit, core, public as $$
declare v_row kraya.indents; v_seen jsonb;
begin
  if not app.has_perm('kraya', 'add') then raise exception 'You need Kraya "add" permission to raise an indent'; end if;
  if not exists (select 1 from core.items where id = p_item_id and is_active and item_class <> 'FG') then raise exception 'Choose an active item (not a finished fan)'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than 0'; end if;
  if p_need_by is null or p_need_by < app.today_ist() then raise exception 'Need-by date cannot be in the past'; end if;
  select jsonb_build_object('erp_on_hand', coalesce((select sum(qty) from kit.stock_ledger where item_id = p_item_id), 0),
                            'ims_available', (select available from kit.v_stock where item_id = p_item_id),
                            'open_indents', (select coalesce(sum(qty), 0) from kraya.indents where item_id = p_item_id and status = 'OPEN'),
                            'on_order', (select coalesce(sum(pl.pending_qty), 0) from kraya.v_po_lines pl join kraya.po p on p.id = pl.po_id
                                         where pl.item_id = p_item_id and p.status in ('SUBMITTED','APPROVED','RELEASED')))
    into v_seen;
  insert into kraya.indents (indent_no, item_id, qty, need_by, reason, stock_seen)
  values (app.next_code('IND'), p_item_id, p_qty, p_need_by, trim(p_reason), v_seen) returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function kraya.cancel_indent(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = kraya, public as $$
begin
  if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission to cancel an indent'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed'; end if;
  update kraya.indents set status = 'CANCELLED', cancel_reason = trim(p_reason) where id = p_id and status = 'OPEN';
  if not found then raise exception 'Only an open indent can be cancelled'; end if;
end $$;

-- ---------- PO: create / edit draft (header + lines reconciled in one transaction) ----------
create or replace function kraya.save_po(p_po_id uuid, p jsonb, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = kraya, core, public as $$
declare v kraya.po; v_id uuid := p_po_id; v_type text := coalesce(p->>'po_type', 'FIXED');
begin
  if not app.has_perm('kraya', 'add') then raise exception 'You need Kraya "add" permission to make a PO'; end if;
  if not exists (select 1 from core.parties where id = (p->>'vendor_id')::uuid and is_active and is_vendor) then
    raise exception 'Choose a supplier from the party list (it must be marked as Supplier)';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one item'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l left join core.items i on i.id = (l->>'item_id')::uuid
             where i.id is null or not i.is_active or i.item_class = 'FG') then
    raise exception 'Every line must be an active item from the item list (not a finished fan)';
  end if;
  if v_type = 'FIXED' and exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'qty')::numeric, 0) <= 0) then
    raise exception 'Every line needs a quantity more than 0';
  end if;
  if (select count(distinct l->>'item_id') from jsonb_array_elements(p_lines) l) <> jsonb_array_length(p_lines) then
    raise exception 'The same item is on two lines. Put it on one line.';
  end if;

  if v_id is null then
    insert into kraya.po (po_no, vendor_id, po_type, valid_to, value_cap, delivery_by, payment_terms, credit_days, remarks)
    values (app.next_code('PO'), (p->>'vendor_id')::uuid, v_type, (p->>'valid_to')::date, (p->>'value_cap')::numeric, (p->>'delivery_by')::date,
            nullif(trim(p->>'payment_terms'), ''), (p->>'credit_days')::int, nullif(trim(p->>'remarks'), ''))
    returning id into v_id;
  else
    select * into v from kraya.po where id = v_id for update;
    if not found then raise exception 'PO not found'; end if;
    if v.status not in ('DRAFT','SENT_BACK') then raise exception 'Only a draft or sent-back PO can be changed (this one is %)', v.status; end if;
    update kraya.po set vendor_id = (p->>'vendor_id')::uuid, po_type = v_type, valid_to = (p->>'valid_to')::date, value_cap = (p->>'value_cap')::numeric,
           delivery_by = (p->>'delivery_by')::date, payment_terms = nullif(trim(p->>'payment_terms'), ''), credit_days = (p->>'credit_days')::int,
           remarks = nullif(trim(p->>'remarks'), '') where id = v_id;
    update kraya.indents set status = 'OPEN', po_line_id = null where po_line_id in (select id from kraya.po_lines where po_id = v_id);
    delete from kraya.po_lines where po_id = v_id;     -- draft only: no GRN can point at these lines yet
  end if;

  insert into kraya.po_lines (po_id, line_no, item_id, qty, rate, disc_pct, gst_pct, indent_id)
  select v_id, x.ord, (x.l->>'item_id')::uuid, nullif(x.l->>'qty', '')::numeric, (x.l->>'rate')::numeric,
         coalesce(nullif(x.l->>'disc_pct', '')::numeric, 0), coalesce(nullif(x.l->>'gst_pct', '')::numeric, 18), nullif(x.l->>'indent_id', '')::uuid
  from jsonb_array_elements(p_lines) with ordinality as x(l, ord);
  update kraya.indents i set status = 'ORDERED', po_line_id = l.id from kraya.po_lines l
   where l.po_id = v_id and l.indent_id = i.id and i.status = 'OPEN';
  return (select to_jsonb(x) from kraya.v_po x where x.id = v_id);
end $$;

-- ---------- PO actions: SUBMIT / APPROVE / SEND_BACK / RELEASE / CLOSE / CANCEL ----------
create or replace function kraya.po_action(p_po_id uuid, p_action text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = kraya, public as $$
declare v kraya.po; v_me uuid := auth.uid(); v_val numeric; r text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into v from kraya.po where id = p_po_id for update;
  if not found then raise exception 'PO not found'; end if;
  v_val := kraya.po_value(p_po_id);
  if p_action = 'SUBMIT' then
    if not app.has_perm('kraya', 'add') then raise exception 'You need Kraya "add" permission'; end if;
    if v.status = 'SUBMITTED' then return to_jsonb(v); end if;
    if v.status not in ('DRAFT','SENT_BACK') then raise exception 'Only a draft or sent-back PO can be submitted'; end if;
    update kraya.po set status = 'SUBMITTED', submitted_by = v_me, submitted_at = now() where id = p_po_id;
  elsif p_action in ('APPROVE','SEND_BACK') then
    if v.status <> 'SUBMITTED' then raise exception 'Only a submitted PO can be approved or sent back (this one is %)', v.status; end if;
    if v.created_by = v_me then raise exception 'You made this PO, so someone else must approve it'; end if;
    if not kraya.can_approve(v_val) then raise exception 'A PO of ₹% needs a higher approver (see approval rules)', to_char(v_val, 'FM99,99,99,990.00'); end if;
    if p_action = 'APPROVE' then
      update kraya.po set status = 'APPROVED', approved_by = v_me, approved_at = now() where id = p_po_id;
    else
      if length(coalesce(r, '')) < 5 then raise exception 'Say what to correct (at least 5 characters)'; end if;
      update kraya.po set status = 'SENT_BACK', sent_back_by = v_me, sent_back_at = now(), sent_back_reason = r where id = p_po_id;
    end if;
  elsif p_action = 'RELEASE' then
    if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission to release a PO'; end if;
    if v.status = 'RELEASED' then return to_jsonb(v); end if;
    if v.status <> 'APPROVED' then raise exception 'Only an approved PO can be released to the supplier'; end if;
    update kraya.po set status = 'RELEASED', released_by = v_me, released_at = now() where id = p_po_id;
  elsif p_action = 'CLOSE' then
    if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission'; end if;
    if v.status <> 'RELEASED' then raise exception 'Only a released PO can be short-closed'; end if;
    if length(coalesce(r, '')) < 5 then raise exception 'A reason of at least 5 characters is needed to short-close'; end if;
    update kraya.po set status = 'CLOSED', closed_reason = r where id = p_po_id;
  elsif p_action = 'CANCEL' then
    if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission'; end if;
    if v.status in ('CLOSED','CANCELLED') then raise exception 'This PO is already %', v.status; end if;
    if exists (select 1 from kraya.grn_lines g join kraya.po_lines l on l.id = g.po_line_id join kraya.grn h on h.id = g.grn_id
               where l.po_id = p_po_id and h.status <> 'CANCELLED') then
      raise exception 'Material has been received on this PO. Short-close it instead of cancelling.';
    end if;
    if length(coalesce(r, '')) < 5 then raise exception 'A reason of at least 5 characters is needed to cancel'; end if;
    update kraya.po set status = 'CANCELLED', cancel_reason = r where id = p_po_id;
    update kraya.indents set status = 'OPEN', po_line_id = null where po_line_id in (select id from kraya.po_lines where po_id = p_po_id);
  else
    raise exception 'Unknown action %', p_action;
  end if;
  return (select to_jsonb(x) from kraya.v_po x where x.id = p_po_id);
end $$;

-- ---------- GRN ----------
-- Draft: against an OPEN inward PURCHASE gate pass of the same supplier, lines from that supplier's RELEASED POs.
create or replace function kraya.save_grn(p_grn_id uuid, p jsonb, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = kraya, gate, public as $$
declare v kraya.grn; g gate.passes; v_id uuid := p_grn_id; bad text;
begin
  if not app.has_perm('kraya', 'add') then raise exception 'You need Kraya "add" permission to make a GRN'; end if;
  select * into g from gate.passes where id = (p->>'gate_pass_id')::uuid for update;
  if not found then raise exception 'Choose the gate pass the material came in on'; end if;
  if g.direction <> 'IN' or g.purpose <> 'PURCHASE' then raise exception 'The gate pass must be an inward PURCHASE pass'; end if;
  if g.status <> 'OPEN' then raise exception 'Gate pass % is %, not open', g.pass_no, g.status; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one received line'; end if;
  select l->>'po_line_id' into bad from jsonb_array_elements(p_lines) l
   left join kraya.po_lines pl on pl.id = (l->>'po_line_id')::uuid left join kraya.po po on po.id = pl.po_id
   where pl.id is null or po.status <> 'RELEASED' or po.vendor_id <> g.party_id limit 1;
  if bad is not null then raise exception 'Every line must come from a RELEASED PO of the same supplier as the gate pass'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'qty')::numeric, 0) <= 0) then raise exception 'Received quantity must be more than 0'; end if;

  if v_id is null then
    insert into kraya.grn (grn_no, vendor_id, gate_pass_id, invoice_no, invoice_date, remarks)
    values (app.next_code('GRN'), g.party_id, g.id, nullif(trim(p->>'invoice_no'), ''), (p->>'invoice_date')::date, nullif(trim(p->>'remarks'), ''))
    returning id into v_id;
  else
    select * into v from kraya.grn where id = v_id for update;
    if not found then raise exception 'GRN not found'; end if;
    if v.status <> 'DRAFT' then raise exception 'Only a draft GRN can be changed'; end if;
    if v.gate_pass_id <> g.id then raise exception 'A GRN cannot be moved to another gate pass'; end if;
    update kraya.grn set invoice_no = nullif(trim(p->>'invoice_no'), ''), invoice_date = (p->>'invoice_date')::date, remarks = nullif(trim(p->>'remarks'), '') where id = v_id;
    delete from kraya.grn_lines where grn_id = v_id;    -- draft only: nothing posted yet
  end if;
  insert into kraya.grn_lines (grn_id, line_no, po_line_id, item_id, qty, rate)
  select v_id, x.ord, pl.id, pl.item_id, (x.l->>'qty')::numeric, pl.net_rate
  from jsonb_array_elements(p_lines) with ordinality as x(l, ord) join kraya.po_lines pl on pl.id = (x.l->>'po_line_id')::uuid;
  return (select to_jsonb(h) from kraya.grn h where h.id = v_id);
end $$;

-- Approve: lock, check pending again, post stock (idempotent), close the gate pass, close fully received POs.
create or replace function kraya.approve_grn(p_grn_id uuid) returns jsonb
language plpgsql security definer set search_path = kraya, kit, gate, public as $$
declare v kraya.grn; over text;
begin
  if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission to approve a GRN'; end if;
  select * into v from kraya.grn where id = p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v.status = 'APPROVED' then return to_jsonb(v); end if;                 -- already done: nothing posts twice
  if v.status <> 'DRAFT' then raise exception 'This GRN is %', v.status; end if;
  perform 1 from kraya.po where id in (select pl.po_id from kraya.grn_lines g join kraya.po_lines pl on pl.id = g.po_line_id where g.grn_id = p_grn_id) for update;
  select i.name into over from kraya.grn_lines g join kraya.v_po_lines pl on pl.id = g.po_line_id join core.items i on i.id = g.item_id
   where g.grn_id = p_grn_id and pl.pending_qty is not null and g.qty > pl.pending_qty limit 1;
  if over is not null then raise exception 'More than ordered: % is above the pending quantity on its PO', over; end if;
  if exists (select 1 from gate.passes where id = v.gate_pass_id and status <> 'OPEN') then raise exception 'The gate pass is no longer open'; end if;

  insert into kit.stock_ledger (item_id, txn_date, qty, rate, src_type, src_id, src_line_id, note)
  select g.item_id, app.today_ist(), g.qty, g.rate, 'GRN', v.id, g.id, v.grn_no from kraya.grn_lines g where g.grn_id = p_grn_id
  on conflict (src_type, src_line_id) do nothing;
  update kraya.grn set status = 'APPROVED', approved_by = auth.uid(), approved_at = now() where id = p_grn_id;
  update gate.passes set status = 'CLOSED', closed_by_type = 'GRN', closed_by_id = v.id, closed_at = now() where id = v.gate_pass_id;
  update kraya.po p set status = 'CLOSED', closed_reason = 'Fully received'
   where p.po_type = 'FIXED' and p.status = 'RELEASED'
     and p.id in (select pl.po_id from kraya.grn_lines g join kraya.po_lines pl on pl.id = g.po_line_id where g.grn_id = p_grn_id)
     and not exists (select 1 from kraya.v_po_lines x where x.po_id = p.id and x.pending_qty > 0);
  return (select to_jsonb(h) from kraya.grn h where h.id = p_grn_id);
end $$;

-- Cancel: the designed reverse. Posts negative entries, reopens the gate pass and auto-closed POs.
create or replace function kraya.cancel_grn(p_grn_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = kraya, kit, gate, public as $$
declare v kraya.grn; short text;
begin
  if not app.has_perm('kraya', 'edit') then raise exception 'You need Kraya "edit" permission to cancel a GRN'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed to cancel a GRN'; end if;
  select * into v from kraya.grn where id = p_grn_id for update;
  if not found then raise exception 'GRN not found'; end if;
  if v.status = 'CANCELLED' then return to_jsonb(v); end if;
  if v.status = 'APPROVED' then
    perform 1 from kit.stock_ledger where item_id in (select item_id from kraya.grn_lines where grn_id = p_grn_id) for update;
    select i.name into short from kraya.grn_lines g join core.items i on i.id = g.item_id
     where g.grn_id = p_grn_id and (select coalesce(sum(qty), 0) from kit.stock_ledger s where s.item_id = g.item_id) < g.qty limit 1;
    if short is not null then raise exception 'Cannot reverse: % from this GRN has already been used. Stock would go below zero.', short; end if;
    insert into kit.stock_ledger (item_id, txn_date, qty, rate, src_type, src_id, src_line_id, note)
    select g.item_id, app.today_ist(), -g.qty, g.rate, 'GRN_CANCEL', v.id, g.id, v.grn_no || ' cancelled' from kraya.grn_lines g where g.grn_id = p_grn_id
    on conflict (src_type, src_line_id) do nothing;
    update gate.passes set status = 'OPEN', closed_by_type = null, closed_by_id = null, closed_at = null
     where id = v.gate_pass_id and closed_by_type = 'GRN' and closed_by_id = v.id;
    update kraya.po set status = 'RELEASED', closed_reason = null
     where status = 'CLOSED' and closed_reason = 'Fully received'
       and id in (select pl.po_id from kraya.grn_lines g join kraya.po_lines pl on pl.id = g.po_line_id where g.grn_id = p_grn_id);
  end if;
  update kraya.grn set status = 'CANCELLED', cancel_reason = trim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_grn_id;
  return (select to_jsonb(h) from kraya.grn h where h.id = p_grn_id);
end $$;

-- Machine-owned columns never change; nothing in Kraya is ever deleted.
create or replace function kraya.tg_guard() returns trigger language plpgsql set search_path = kraya, public as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
    if tg_table_name in ('po_lines','grn_lines') then return old; end if;    -- only the draft reconcile RPCs can reach these
    raise exception 'Purchase documents are never deleted. Cancel them with a reason instead.';
  end if;
  if tg_table_name = 'po' and (new.po_no, new.created_by, new.created_on) is distinct from (old.po_no, old.created_by, old.created_on) then
    raise exception 'PO number, maker and creation time cannot be changed';
  end if;
  if tg_table_name = 'grn' and (new.grn_no, new.created_by, new.created_on, new.gate_pass_id) is distinct from (old.grn_no, old.created_by, old.created_on, old.gate_pass_id) then
    raise exception 'GRN number, maker, creation time and gate pass cannot be changed';
  end if;
  if tg_table_name = 'indents' and (new.indent_no, new.raised_by, new.raised_on, new.item_id, new.qty) is distinct from (old.indent_no, old.raised_by, old.raised_on, old.item_id, old.qty) then
    raise exception 'An indent cannot be changed after raising. Cancel it and raise a new one.';
  end if;
  return coalesce(new, old);
end $$;
do $$ declare t text; begin
  foreach t in array array['indents','po','po_lines','grn','grn_lines'] loop
    execute format('drop trigger if exists guard on kraya.%I', t);
    execute format('create trigger guard before update or delete on kraya.%I for each row execute function kraya.tg_guard()', t);
  end loop; end $$;
revoke execute on function kraya.tg_guard() from public, anon, authenticated;

-- ---------- grants + RLS ----------
revoke all on all tables in schema kraya from public, anon, authenticated;
grant select on kraya.approval_rules, kraya.indents, kraya.po, kraya.po_lines, kraya.grn, kraya.grn_lines, kraya.v_po_lines, kraya.v_po to authenticated;
do $$ declare t text; begin
  foreach t in array array['approval_rules','indents','po','po_lines','grn','grn_lines'] loop
    execute format('drop policy if exists read_kraya on kraya.%I', t);
    execute format('create policy read_kraya on kraya.%I for select to authenticated using ((select app.has_perm(''kraya'',''view'')))', t);
  end loop; end $$;
revoke execute on function kraya.po_value(uuid), kraya.can_approve(numeric), kraya.raise_indent(uuid, numeric, date, text), kraya.cancel_indent(uuid, text),
  kraya.save_po(uuid, jsonb, jsonb), kraya.po_action(uuid, text, text), kraya.save_grn(uuid, jsonb, jsonb), kraya.approve_grn(uuid), kraya.cancel_grn(uuid, text) from public, anon;
grant execute on function kraya.po_value(uuid), kraya.can_approve(numeric), kraya.raise_indent(uuid, numeric, date, text), kraya.cancel_indent(uuid, text),
  kraya.save_po(uuid, jsonb, jsonb), kraya.po_action(uuid, text, text), kraya.save_grn(uuid, jsonb, jsonb), kraya.approve_grn(uuid), kraya.cancel_grn(uuid, text) to authenticated;

-- ---------- portal cards + API exposure ----------
update adm.modules set url = '/depl-gate.html', is_live = true where module_key = 'gate';
update adm.modules set url = '/depl-kraya.html', is_live = true, description = 'Indent, PO, approvals, GRN' where module_key = 'kraya';
alter role authenticator set pgrst.db_schemas = 'public, graphql_public, adm, core, kit, gate, kraya';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
