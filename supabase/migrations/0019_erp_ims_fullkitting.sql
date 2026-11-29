-- IMS and Full Kitting, built to work exactly like the "IMS V.02 Final" and "FULLKITTING SHEET" Google Sheets.
--   Max level        = daily average consumption for the season (Low / Normal / Peak) x lead time x safety factor
--   Total available  = all inward + opening stock - all production consumption
--   Available %      = total available / max level x 100   -> Below 33% / 33 to 66% / 66 to 100% / Greater than 100%
--   Consumption need = sum over models of (planned quantity x BOM quantity per fan)
--   Full kitting     = total available - consumption need  (negative = short)

create table if not exists public.ims_sku (
  sku_code text primary key,
  category text,
  item_name text not null,
  alias text,
  uom text,
  adu_low numeric(16,3),
  adu_normal numeric(16,3),
  adu_peak numeric(16,3),
  season text not null default 'Peak' check (season in ('Low', 'Normal', 'Peak')),
  lead_time numeric(8,2),
  safety_factor numeric(6,2),
  opening_qty numeric(18,3) not null default 0,
  rate numeric(14,2),
  vendor_name text,
  sale_price numeric(14,2),
  buyer text,
  material_owner text,
  owner_email text,
  l1_vendor text, l2_vendor text, l3_vendor text, l4_vendor text,
  sort_order int,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.ims_inward (
  id bigint generated always as identity primary key,
  entered_at timestamptz not null default now(),
  sku_code text not null references public.ims_sku(sku_code) on update cascade,
  item_name text,
  qty numeric(18,3) not null check (qty <> 0),
  unit text,
  source text not null default 'form' check (source in ('form', 'import')),
  entered_by uuid default auth.uid()
);
create index if not exists ims_inward_sku on public.ims_inward (sku_code);

create table if not exists public.ims_model (
  id serial primary key,
  size text not null,
  brand text not null,
  variant text not null,
  col_order int,
  unique (size, brand, variant)
);

create table if not exists public.ims_production (
  id bigint generated always as identity primary key,
  prod_date date not null default current_date,
  model_id int not null references public.ims_model(id),
  qty numeric(14,2) not null check (qty > 0),
  remarks text,
  entered_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.ims_consumption (
  id bigint generated always as identity primary key,
  use_date date not null default current_date,
  sku_code text not null references public.ims_sku(sku_code) on update cascade,
  qty numeric(18,3) not null,
  source text not null check (source in ('production', 'import', 'manual')),
  production_id bigint references public.ims_production(id) on delete cascade,
  remarks text,
  entered_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists ims_consumption_sku on public.ims_consumption (sku_code);

create table if not exists public.ims_bom_part (
  id serial primary key,
  part_name text not null unique,
  detail text,
  unit text,
  sku_code text references public.ims_sku(sku_code) on update cascade,
  row_order int
);

create table if not exists public.ims_bom (
  part_id int not null references public.ims_bom_part(id) on delete cascade,
  model_id int not null references public.ims_model(id) on delete cascade,
  qty_per numeric(14,4) not null,
  primary key (part_id, model_id)
);

create table if not exists public.ims_plan (
  model_id int primary key references public.ims_model(id) on delete cascade,
  planned_qty numeric(14,2) not null default 0 check (planned_qty >= 0),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ims_remark (
  id bigint generated always as identity primary key,
  sku_code text not null references public.ims_sku(sku_code) on update cascade,
  remark_date date not null default current_date,
  remark text not null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists ims_remark_sku on public.ims_remark (sku_code, remark_date desc);

do $$
declare t text;
begin
  foreach t in array array['ims_sku', 'ims_inward', 'ims_model', 'ims_production', 'ims_consumption', 'ims_bom_part', 'ims_bom', 'ims_plan', 'ims_remark'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "signed_in_all" on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- One row per SKU with every number the Inventory and Full Kitting tabs show.
create or replace view public.ims_status with (security_invoker = true) as
with inw as (select sku_code, sum(qty) as q from public.ims_inward group by sku_code),
     used as (select sku_code, sum(qty) as q from public.ims_consumption group by sku_code),
     need as (
       select p.sku_code, sum(b.qty_per * pl.planned_qty) as q
         from public.ims_bom b
         join public.ims_bom_part p on p.id = b.part_id
         join public.ims_plan pl on pl.model_id = b.model_id
        where p.sku_code is not null and pl.planned_qty > 0
        group by p.sku_code),
     base as (
       select s.*,
              case s.season when 'Low' then s.adu_low when 'Normal' then s.adu_normal else s.adu_peak end
                * s.lead_time * s.safety_factor as max_level,
              round(coalesce(inw.q, 0) + s.opening_qty - coalesce(used.q, 0), 2) as available,
              coalesce(inw.q, 0) as total_inward,
              coalesce(used.q, 0) as total_used,
              round(coalesce(need.q, 0), 3) as kit_need
         from public.ims_sku s
         left join inw on inw.sku_code = s.sku_code
         left join used on used.sku_code = s.sku_code
         left join need on need.sku_code = s.sku_code)
select base.*,
       case when max_level > 0 then round(available / max_level * 100, 2) end as available_pct,
       case when max_level is null or max_level <= 0 then null
            when available / max_level * 100 < 33 then 'Below 33%'
            when available / max_level * 100 < 66 then '33 to 66%'
            when available / max_level * 100 <= 100 then '66 to 100%'
            else 'Greater than 100%' end as zone,
       round(available - kit_need, 3) as full_kit
  from base;

-- Daily production entry: production per model, and the parts it used (BOM x quantity), in one go.
create or replace function public.ims_record_production(p_date date, p_rows jsonb, p_remarks text default null)
returns jsonb language plpgsql set search_path = public
as $$
declare r jsonb; pid bigint; n_prod int := 0; n_use int := 0; unmapped int := 0; q numeric;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    q := (r->>'qty')::numeric;
    if q is null or q <= 0 then continue; end if;
    insert into public.ims_production (prod_date, model_id, qty, remarks)
    values (coalesce(p_date, current_date), (r->>'model_id')::int, q, p_remarks) returning id into pid;
    n_prod := n_prod + 1;
    insert into public.ims_consumption (use_date, sku_code, qty, source, production_id, remarks)
    select coalesce(p_date, current_date), p.sku_code, b.qty_per * q, 'production', pid, p_remarks
      from public.ims_bom b join public.ims_bom_part p on p.id = b.part_id
     where b.model_id = (r->>'model_id')::int and p.sku_code is not null and b.qty_per <> 0;
    get diagnostics n_use = row_count;
    select count(*) into unmapped from public.ims_bom b join public.ims_bom_part p on p.id = b.part_id
     where b.model_id = (r->>'model_id')::int and p.sku_code is null;
  end loop;
  return jsonb_build_object('models', n_prod, 'last_model_parts', n_use, 'parts_without_sku', unmapped);
end $$;
revoke all on function public.ims_record_production(date, jsonb, text) from public, anon;
grant execute on function public.ims_record_production(date, jsonb, text) to authenticated;
