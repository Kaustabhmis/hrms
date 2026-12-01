-- =====================================================================
-- KITTING 360 (copy of the original app) on the Master BOM + ERP stock.
-- Planning settings (daily use, lead time, safety, max), week plan, 7-day forecast plan,
-- dispatch by BOM, stock correction, stoppage log, and the read views the screens need.
-- Planning data is entered later; empty settings show as gaps, never as made-up numbers.
-- =====================================================================
insert into app.code_series_def (series, description) values ('DSP', 'Dispatch (deducts BOM)') on conflict (series) do nothing;

-- ---------- settings: season used for max level / days of cover ----------
create table if not exists kit.settings (
  key   text primary key check (key in ('season')),
  value text not null,
  constraint settings_season check (key <> 'season' or value in ('LOW','NORMAL','PEAK'))
);
alter table kit.settings enable row level security;
insert into kit.settings values ('season', 'NORMAL') on conflict (key) do nothing;

-- ---------- per-item planning (like IMS: ADU by season, lead time, safety factor) ----------
create table if not exists kit.item_plan (
  item_id       uuid primary key references core.items(id),
  adu_low       numeric check (adu_low >= 0),
  adu_normal    numeric check (adu_normal >= 0),
  adu_peak      numeric check (adu_peak >= 0),
  lead_days     numeric check (lead_days >= 0),
  safety_factor numeric check (safety_factor >= 0),
  updated_by    uuid, updated_at timestamptz
);
alter table kit.item_plan enable row level security;

-- ---------- margin per fan (throughput priority) ----------
create table if not exists kit.fg_margin (
  fg_item_id     uuid primary key references core.items(id),
  margin_per_fan numeric not null check (margin_per_fan >= 0),
  updated_by uuid, updated_at timestamptz
);
alter table kit.fg_margin enable row level security;

-- ---------- week plan (date / unit / model / qty) ----------
create table if not exists kit.week_plan (
  id         uuid primary key default gen_random_uuid(),
  plan_date  date not null,
  unit       text not null check (unit in ('U2/1','U2/2','U1','U3')),
  fg_item_id uuid not null references core.items(id),
  qty        numeric not null check (qty > 0),
  is_active  boolean not null default true,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index if not exists week_plan_date on kit.week_plan (plan_date) where is_active;
alter table kit.week_plan enable row level security;

-- ---------- 7-day forecast plan (priority order) ----------
create table if not exists kit.forecast_plan (
  id         uuid primary key default gen_random_uuid(),
  seq        int not null,
  day_label  text,
  fg_item_id uuid not null references core.items(id),
  qty        numeric not null check (qty > 0),
  is_active  boolean not null default true,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table kit.forecast_plan enable row level security;

-- ---------- dispatch by BOM ----------
create table if not exists kit.dispatches (
  id            uuid primary key default gen_random_uuid(),
  dispatch_no   text not null unique,
  dispatch_date date not null default app.today_ist(),
  warehouse_id  uuid not null references kit.warehouses(id),
  bill_note     text,
  status        text not null default 'POSTED' check (status in ('POSTED','CANCELLED')),
  created_by    uuid default auth.uid(), created_at timestamptz not null default now(),
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  constraint dsp_cancel_reason check (status <> 'CANCELLED' or length(trim(coalesce(cancel_reason, ''))) >= 5)
);
alter table kit.dispatches enable row level security;
create table if not exists kit.dispatch_lines (
  id          uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references kit.dispatches(id),
  fg_item_id  uuid not null references core.items(id),
  bom_id      uuid not null references kit.bom_header(id),
  qty         numeric not null check (qty > 0),
  note        text
);
alter table kit.dispatch_lines enable row level security;

-- ---------- stoppage log ----------
create table if not exists kit.stoppages (
  id           uuid primary key default gen_random_uuid(),
  stop_date    date not null default app.today_ist(),
  unit         text not null check (unit in ('U2/1','U2/2','U1','U3')),
  item_id      uuid references core.items(id),
  cause        text not null check (length(trim(cause)) >= 3),
  minutes_lost int  not null check (minutes_lost between 1 and 1440),
  action_taken text,
  resolved     boolean not null default false,
  created_by   uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table kit.stoppages enable row level security;

-- ledger source types for dispatch
alter table kit.stock_ledger drop constraint if exists stock_ledger_src_type_check;
alter table kit.stock_ledger add constraint stock_ledger_src_type_check
  check (src_type in ('GRN','GRN_CANCEL','STE','STE_CANCEL','SRC','SRC_CANCEL','DSP','DSP_CANCEL'));

-- ===================== RPCs =====================
create or replace function kit.set_season(p_season text) returns void language plpgsql security definer set search_path = kit, public as $$
begin
  if not app.has_perm('kit', 'admin') then raise exception 'Changing the season needs Kitting 360 "admin"'; end if;
  if p_season not in ('LOW','NORMAL','PEAK') then raise exception 'Season must be LOW, NORMAL or PEAK'; end if;
  update kit.settings set value = p_season where key = 'season';
end $$;

-- rows: [{item_id, adu_low, adu_normal, adu_peak, lead_days, safety_factor}] — empty value = not answered yet
create or replace function kit.save_item_plan(p_rows jsonb) returns int language plpgsql security definer set search_path = kit, public as $$
declare n int;
begin
  if not app.has_perm('kit', 'admin') then raise exception 'Planning settings need Kitting 360 "admin"'; end if;
  insert into kit.item_plan (item_id, adu_low, adu_normal, adu_peak, lead_days, safety_factor, updated_by, updated_at)
  select (r->>'item_id')::uuid, nullif(r->>'adu_low','')::numeric, nullif(r->>'adu_normal','')::numeric, nullif(r->>'adu_peak','')::numeric,
         nullif(r->>'lead_days','')::numeric, nullif(r->>'safety_factor','')::numeric, auth.uid(), now()
  from jsonb_array_elements(p_rows) r
  on conflict (item_id) do update set adu_low = excluded.adu_low, adu_normal = excluded.adu_normal, adu_peak = excluded.adu_peak,
     lead_days = excluded.lead_days, safety_factor = excluded.safety_factor, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  get diagnostics n = row_count; return n;
end $$;

create or replace function kit.save_fg_margin(p_rows jsonb) returns int language plpgsql security definer set search_path = kit, public as $$
declare n int;
begin
  if not app.has_perm('kit', 'admin') then raise exception 'Margins need Kitting 360 "admin"'; end if;
  insert into kit.fg_margin (fg_item_id, margin_per_fan, updated_by, updated_at)
  select (r->>'fg_item_id')::uuid, (r->>'margin_per_fan')::numeric, auth.uid(), now() from jsonb_array_elements(p_rows) r where nullif(r->>'margin_per_fan','') is not null
  on conflict (fg_item_id) do update set margin_per_fan = excluded.margin_per_fan, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  get diagnostics n = row_count; return n;
end $$;

create or replace function kit.add_week_row(p_date date, p_unit text, p_fg uuid, p_qty numeric) returns jsonb language plpgsql security definer set search_path = kit, public as $$
declare v kit.week_plan;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" to plan'; end if;
  if not exists (select 1 from kit.bom_header where fg_item_id = p_fg and is_active) then raise exception 'That fan has no active BOM'; end if;
  insert into kit.week_plan (plan_date, unit, fg_item_id, qty) values (p_date, p_unit, p_fg, p_qty) returning * into v;
  return to_jsonb(v);
end $$;
create or replace function kit.remove_week_rows(p_ids uuid[]) returns int language plpgsql security definer set search_path = kit, public as $$
declare n int;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" to plan'; end if;
  update kit.week_plan set is_active = false where id = any(p_ids) and is_active; get diagnostics n = row_count; return n;
end $$;

-- Replace the active 7-day plan in one go (old rows are kept, switched off).
create or replace function kit.save_forecast_plan(p_rows jsonb) returns int language plpgsql security definer set search_path = kit, public as $$
declare n int;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" to plan'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r where not exists (select 1 from kit.bom_header h where h.fg_item_id = (r->>'fg_item_id')::uuid and h.is_active)) then
    raise exception 'Every plan row needs a fan with an active BOM';
  end if;
  update kit.forecast_plan set is_active = false where is_active;
  insert into kit.forecast_plan (seq, day_label, fg_item_id, qty)
  select x.ord, nullif(trim(x.r->>'day_label'), ''), (x.r->>'fg_item_id')::uuid, (x.r->>'qty')::numeric from jsonb_array_elements(p_rows) with ordinality as x(r, ord);
  get diagnostics n = row_count; return n;
end $$;

-- Dispatch: deduct the full BOM of each fan from one store. Refused if any component would go below zero.
create or replace function kit.post_dispatch(p_wh uuid, p_bill text, p_lines jsonb) returns jsonb language plpgsql security definer set search_path = kit, core, public as $$
declare v kit.dispatches; bad text;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" to post a dispatch'; end if;
  if not exists (select 1 from kit.warehouses where id = p_wh and not is_group and is_active) then raise exception 'Choose the store the material is taken from'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one fan'; end if;
  select coalesce(i.name, l->>'fg_item_id') into bad from jsonb_array_elements(p_lines) l left join core.items i on i.id = (l->>'fg_item_id')::uuid
   where i.id is null or coalesce((l->>'qty')::numeric, 0) <= 0
      or not exists (select 1 from kit.bom_header h where h.fg_item_id = i.id and h.is_active) limit 1;
  if bad is not null then raise exception 'Check %: it needs a quantity and an active BOM', bad; end if;
  insert into kit.dispatches (dispatch_no, warehouse_id, bill_note) values (app.next_code('DSP'), p_wh, nullif(trim(p_bill), '')) returning * into v;
  insert into kit.dispatch_lines (dispatch_id, fg_item_id, bom_id, qty, note)
  select v.id, (l->>'fg_item_id')::uuid, h.id, (l->>'qty')::numeric, nullif(trim(l->>'note'), '')
  from jsonb_array_elements(p_lines) l join kit.bom_header h on h.fg_item_id = (l->>'fg_item_id')::uuid and h.is_active;
  -- one ledger row per (dispatch line, component): src_line_id is a stable id made from both
  perform kit.post_moves((select jsonb_agg(jsonb_build_object('item_id', b.item_id, 'warehouse_id', p_wh,
      'qty', -round(d.qty * b.qty_per * (1 + b.scrap_pct / 100), 6), 'src_type', 'DSP', 'src_id', v.id,
      'src_line_id', md5(d.id::text || b.item_id::text)::uuid, 'note', v.dispatch_no || ' · ' || f.name,
      'rate', (select s.rate from kit.stock_ledger s where s.item_id = b.item_id and s.rate is not null and s.qty > 0 order by s.id desc limit 1)))
    from kit.dispatch_lines d join kit.bom_line b on b.bom_id = d.bom_id join core.items f on f.id = d.fg_item_id where d.dispatch_id = v.id));
  return to_jsonb(v);
end $$;

create or replace function kit.cancel_dispatch(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = kit, public as $$
declare v kit.dispatches;
begin
  if not app.has_perm('kit', 'edit') then raise exception 'You need Kitting 360 "edit" to cancel a dispatch'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'A reason of at least 5 characters is needed'; end if;
  select * into v from kit.dispatches where id = p_id for update;
  if not found then raise exception 'Dispatch not found'; end if;
  if v.status = 'CANCELLED' then return to_jsonb(v); end if;
  perform kit.post_moves(coalesce((select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'warehouse_id', l.warehouse_id, 'qty', -l.qty, 'rate', l.rate,
      'src_type', 'DSP_CANCEL', 'src_id', v.id, 'src_line_id', l.src_line_id, 'note', v.dispatch_no || ' cancelled'))
    from kit.stock_ledger l where l.src_type = 'DSP' and l.src_id = v.id), '[]'));
  update kit.dispatches set status = 'CANCELLED', cancel_reason = trim(p_reason), cancelled_by = auth.uid(), cancelled_at = now() where id = p_id;
  return (select to_jsonb(d) from kit.dispatches d where d.id = p_id);
end $$;

-- Stock correction: set to / change by, with a reason. Recorded as a one-line recount (kept for history).
create or replace function kit.correct_stock(p_item uuid, p_wh uuid, p_mode text, p_qty numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = kit, core, public as $$
declare v_id uuid; v_line uuid; v_sys numeric; v_new numeric; v_no text;
begin
  if not app.has_perm('kit', 'edit') then raise exception 'You need Kitting 360 "edit" to correct stock'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why (at least 5 characters)'; end if;
  if p_mode not in ('SET','CHANGE') then raise exception 'Mode must be SET or CHANGE'; end if;
  if not exists (select 1 from kit.warehouses where id = p_wh and not is_group and is_active) then raise exception 'Choose a real warehouse'; end if;
  if not exists (select 1 from core.items where id = p_item and item_class <> 'FG') then raise exception 'Choose a component item'; end if;
  perform pg_advisory_xact_lock(hashtext('stock:' || p_item::text || ':' || p_wh::text));
  select coalesce(sum(qty), 0) into v_sys from kit.stock_ledger where item_id = p_item and warehouse_id = p_wh;
  v_new := case p_mode when 'SET' then p_qty else v_sys + p_qty end;
  if v_new is null or v_new < 0 then raise exception 'Stock cannot go below zero (now %, asked %)', v_sys, v_new; end if;
  if v_new = v_sys then raise exception 'Nothing to change: the store already shows %', v_sys; end if;
  v_no := app.next_code('SRC');
  insert into kit.stock_counts (count_no, purpose, warehouse_id, remarks, status, submitted_by, submitted_at)
  values (v_no, 'RECOUNT', p_wh, 'Correction: ' || trim(p_reason), 'SUBMITTED', auth.uid(), now()) returning id into v_id;
  insert into kit.stock_count_lines (count_id, item_id, counted_qty, system_qty) values (v_id, p_item, v_new, v_sys) returning id into v_line;
  perform kit.post_moves(jsonb_build_array(jsonb_build_object('item_id', p_item, 'warehouse_id', p_wh, 'qty', v_new - v_sys, 'src_type', 'SRC', 'src_id', v_id,
     'src_line_id', v_line, 'note', v_no || ' correction',
     'rate', (select s.rate from kit.stock_ledger s where s.item_id = p_item and s.rate is not null and s.qty > 0 order by s.id desc limit 1))));
  return jsonb_build_object('count_no', v_no, 'was', v_sys, 'now', v_new);
end $$;

create or replace function kit.log_stoppage(p jsonb) returns jsonb language plpgsql security definer set search_path = kit, public as $$
declare v kit.stoppages;
begin
  if not app.has_perm('kit', 'add') then raise exception 'You need Kitting 360 "add" to log a stoppage'; end if;
  if (p->>'stop_date')::date > app.today_ist() then raise exception 'Stoppage date cannot be in the future'; end if;
  insert into kit.stoppages (stop_date, unit, item_id, cause, minutes_lost, action_taken, resolved)
  values (coalesce((p->>'stop_date')::date, app.today_ist()), p->>'unit', nullif(p->>'item_id','')::uuid, trim(p->>'cause'), (p->>'minutes_lost')::int,
          nullif(trim(p->>'action_taken'), ''), coalesce((p->>'resolved')::boolean, false)) returning * into v;
  return to_jsonb(v);
end $$;
create or replace function kit.set_stoppage_resolved(p_id uuid, p_resolved boolean, p_action text default null) returns void language plpgsql security definer set search_path = kit, public as $$
begin
  if not app.has_perm('kit', 'edit') then raise exception 'You need Kitting 360 "edit"'; end if;
  update kit.stoppages set resolved = p_resolved, action_taken = coalesce(nullif(trim(p_action), ''), action_taken) where id = p_id;
  if not found then raise exception 'Stoppage not found'; end if;
end $$;

-- ===================== read views =====================
-- Active BOM lines for every fan (component data only; stock joined in the screen).
create or replace view kit.v_bom_lines with (security_invoker = true) as
select h.fg_item_id, f.code as fg_code, f.name as fg_name, f.brand, f.spec, f.size_inch, h.version,
       l.item_id, i.code, i.name, i.uom, i.item_class, i.bom_usage, l.qty_per, l.scrap_pct, l.line_no,
       (select count(distinct h2.fg_item_id) from kit.bom_line l2 join kit.bom_header h2 on h2.id = l2.bom_id and h2.is_active where l2.item_id = l.item_id) as used_in_models
from kit.bom_header h join kit.bom_line l on l.bom_id = h.id join core.items f on f.id = h.fg_item_id join core.items i on i.id = l.item_id
where h.is_active;

-- Live inventory per component: usable stock (all stores except Rejected and FG), planning settings,
-- max level = ADU(season) × lead × safety, buffer %, zone, days of cover, reorder-in days. Blank settings stay blank.
create or replace view kit.v_inventory with (security_invoker = true) as
with st as (select l.item_id, sum(l.qty) as stock, sum(l.value) as value from kit.stock_ledger l join kit.warehouses w on w.id = l.warehouse_id
            where w.wh_type not in ('REJECTED','FG') group by l.item_id),
     se as (select value as season from kit.settings where key = 'season'),
     base as (
       select i.id as item_id, i.code, i.name, i.uom, i.item_class, i.bom_usage, coalesce(st.stock, 0) as stock, st.value,
              p.adu_low, p.adu_normal, p.adu_peak, p.lead_days, p.safety_factor, se.season,
              case se.season when 'LOW' then p.adu_low when 'PEAK' then p.adu_peak else p.adu_normal end as adu,
              (select count(distinct h.fg_item_id) from kit.bom_line b join kit.bom_header h on h.id = b.bom_id and h.is_active where b.item_id = i.id) as used_in_models
       from core.items i cross join se left join st on st.item_id = i.id left join kit.item_plan p on p.item_id = i.id
       where i.item_class <> 'FG' and i.is_active)
select b.*, b.adu * b.lead_days * b.safety_factor as max_level,
       case when b.adu * b.lead_days * b.safety_factor > 0 then round(b.stock / (b.adu * b.lead_days * b.safety_factor) * 100, 1) end as buffer_pct,
       case when b.stock <= 0 then 'ZERO'
            when coalesce(b.adu * b.lead_days * b.safety_factor, 0) = 0 then 'NO_PLAN'
            when b.stock / (b.adu * b.lead_days * b.safety_factor) < 0.33 then 'RED'
            when b.stock / (b.adu * b.lead_days * b.safety_factor) < 0.66 then 'YELLOW' else 'GREEN' end as zone,
       case when b.adu > 0 then round(b.stock / b.adu, 1) end as days_cover,
       case when b.adu > 0 then round((b.stock - b.lead_days * coalesce(b.safety_factor, 1) * b.adu) / b.adu, 1) end as reorder_in_days
from base b;

-- Purchase history per master item: approved Kraya GRNs + Expert purchase bills (through the item/party links).
create or replace view kit.v_purchases with (security_invoker = true) as
select l.item_id, h.grn_date as bill_date, p.name as supplier, p.id as party_id, l.qty, l.rate, 'GRN ' || h.grn_no as ref
from kraya.grn_lines l join kraya.grn h on h.id = l.grn_id and h.status = 'APPROVED' join core.parties p on p.id = h.vendor_id
union all
select a.item_id, e.bill_date, coalesce(pt.name, v.name) as supplier, pt.id as party_id,
       case when e.kind = 'PR' then -e.qty else e.qty end, e.rate, 'Expert ' || e.bill_no
from public.expert_purchase_line e
join public.item ei on ei.id = e.item_id
join core.item_aliases a on a.system = 'EXPERT' and a.is_active and a.alias_code = ei.item_code
left join public.vendor v on v.id = e.vendor_id
left join core.party_aliases pa on pa.system = 'MAXERP_VENDOR' and pa.alias_code = e.vendor_id::text
left join core.parties pt on pt.id = pa.party_id;

-- Inventory value at each month end (ERP stores), for the dashboard trend.
create or replace view kit.v_value_by_month with (security_invoker = true) as
select m.month, (select coalesce(sum(l.value), 0) from kit.stock_ledger l where l.txn_date < (m.month + interval '1 month')::date) as value
from (select distinct date_trunc('month', txn_date)::date as month from kit.stock_ledger) m;

create or replace view kit.v_dispatches with (security_invoker = true) as
select d.*, w.name as wh_name,
       (select string_agg(f.name || ' × ' || trim(to_char(l.qty, 'FM999999990.###')), ', ') from kit.dispatch_lines l join core.items f on f.id = l.fg_item_id where l.dispatch_id = d.id) as fans,
       (select sum(l.qty) from kit.dispatch_lines l where l.dispatch_id = d.id) as total_qty
from kit.dispatches d join kit.warehouses w on w.id = d.warehouse_id;

-- ===================== guards, grants, RLS =====================
create or replace function kit.tg_ditto_guard() returns trigger language plpgsql set search_path = kit, public as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
    raise exception 'Kitting 360 records are never deleted. Cancel or switch them off instead.';
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['week_plan','forecast_plan','dispatches','dispatch_lines','stoppages'] loop
    execute format('drop trigger if exists guard on kit.%I', t);
    execute format('create trigger guard before delete on kit.%I for each row execute function kit.tg_ditto_guard()', t);
  end loop; end $$;
revoke execute on function kit.tg_ditto_guard() from public, anon, authenticated;

grant select on kit.settings, kit.item_plan, kit.fg_margin, kit.week_plan, kit.forecast_plan, kit.dispatches, kit.dispatch_lines, kit.stoppages,
  kit.v_bom_lines, kit.v_inventory, kit.v_purchases, kit.v_value_by_month, kit.v_dispatches to authenticated;
do $$ declare t text; begin
  foreach t in array array['settings','item_plan','fg_margin','week_plan','forecast_plan','dispatches','dispatch_lines','stoppages'] loop
    execute format('drop policy if exists read_kit on kit.%I', t);
    execute format('create policy read_kit on kit.%I for select to authenticated using ((select app.has_perm(''kit'',''view'')))', t);
  end loop; end $$;
revoke execute on function kit.set_season(text), kit.save_item_plan(jsonb), kit.save_fg_margin(jsonb), kit.add_week_row(date, text, uuid, numeric), kit.remove_week_rows(uuid[]),
  kit.save_forecast_plan(jsonb), kit.post_dispatch(uuid, text, jsonb), kit.cancel_dispatch(uuid, text), kit.correct_stock(uuid, uuid, text, numeric, text),
  kit.log_stoppage(jsonb), kit.set_stoppage_resolved(uuid, boolean, text) from public, anon;
grant execute on function kit.set_season(text), kit.save_item_plan(jsonb), kit.save_fg_margin(jsonb), kit.add_week_row(date, text, uuid, numeric), kit.remove_week_rows(uuid[]),
  kit.save_forecast_plan(jsonb), kit.post_dispatch(uuid, text, jsonb), kit.cancel_dispatch(uuid, text), kit.correct_stock(uuid, uuid, text, numeric, text),
  kit.log_stoppage(jsonb), kit.set_stoppage_resolved(uuid, boolean, text) to authenticated;
notify pgrst, 'reload schema';
