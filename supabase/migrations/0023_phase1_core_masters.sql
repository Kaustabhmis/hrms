-- =====================================================================
-- DEPL ERP · PHASE 1 — Core masters (core.*)
-- company_profile, uoms, items (11-digit master code), item_aliases,
-- parties (one GSTIN = one row) + party_aliases, machines, audit.
-- Additive. Reads old MAX ERP tables only to copy Expert parties (src_ref kept).
-- =====================================================================
create extension if not exists pg_trgm with schema extensions;

create schema if not exists core;
revoke all on schema core from public, anon;
grant usage on schema core to authenticated;

-- ---------- helper: may this person read master data? ---------------
-- Directors/Admins, or Staff with "view" on any module. Masters are shared reference data.
create or replace function app.has_any_view()
returns boolean language sql stable security definer set search_path = adm, public as $$
  select coalesce((
    select case when u.role in ('DIRECTOR','ADMIN') then true
                when u.role = 'STAFF' then exists (select 1 from jsonb_each(u.permissions_json) e where e.value ->> 'view' = 'true')
                else false end
    from adm.users u where u.user_id = auth.uid() and u.is_active and u.archived_at is null), false)
$$;
revoke execute on function app.has_any_view() from public, anon;
grant execute on function app.has_any_view() to authenticated;

-- ---------- core.audit: append-only change history for every master ------
create table if not exists core.audit (
  id         bigint generated always as identity primary key,
  table_name text not null,
  row_id     text not null,
  action     text not null check (action in ('INSERT','UPDATE')),
  before     jsonb,
  after      jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists audit_row on core.audit (table_name, row_id, changed_at desc);
alter table core.audit enable row level security;

create or replace function core.tg_audit()
returns trigger language plpgsql security definer set search_path = core, public as $$
begin
  insert into core.audit (table_name, row_id, action, before, after, changed_by)
  values (tg_table_name, coalesce(to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'code'), tg_op,
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  return new;
end $$;

create or replace function core.tg_audit_append_only()
returns trigger language plpgsql set search_path = core, public as $$
begin
  raise exception 'Change history cannot be edited or deleted';
end $$;
drop trigger if exists audit_append_only on core.audit;
create trigger audit_append_only before update or delete on core.audit
  for each row execute function core.tg_audit_append_only();

-- Stamps who/when, keeps created_* and codes unchangeable, and refuses deletes (deactivate instead).
create or replace function core.tg_stamp()
returns trigger language plpgsql set search_path = core, public as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' then return old; end if;
    raise exception 'Masters are never deleted. Switch the row off (is_active = false) instead.';
  end if;
  if tg_op = 'INSERT' then
    new.created_at := now(); new.created_by := auth.uid();
  else
    if new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by then
      raise exception 'created_at and created_by are set by the system and cannot be changed';
    end if;
    if (to_jsonb(new) ? 'code') and (to_jsonb(new) ->> 'code') is distinct from (to_jsonb(old) ->> 'code') then
      raise exception 'A code cannot be changed once saved. Switch this row off and create a new one.';
    end if;
  end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $$;
revoke execute on function core.tg_audit(), core.tg_audit_append_only(), core.tg_stamp() from public, anon, authenticated;

-- ---------- core.company_profile (single row) -------------------------
create table if not exists core.company_profile (
  id            smallint primary key default 1 check (id = 1),
  legal_name    text not null,
  short_name    text not null,
  address_line1 text, address_line2 text, city text, state text,
  state_code    text check (state_code ~ '^\d{2}$'),
  pincode       text check (pincode ~ '^\d{6}$'),
  gstin         text check (gstin ~ '^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  pan           text generated always as (substr(gstin, 3, 10)) stored,
  cin           text, phone text, email text, website text,
  bank_name text, bank_account_no text, bank_ifsc text check (bank_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'), bank_branch text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid,
  constraint company_state_matches_gstin check (gstin is null or state_code is null or left(gstin, 2) = state_code)
);
alter table core.company_profile enable row level security;
insert into core.company_profile (legal_name, short_name, address_line1, city, state, state_code, pincode, gstin, website)
values ('Dynamic Engineers Private Limited', 'DEPL', '28 Barrackpore Trunk Road', 'Kolkata', 'West Bengal', '19', '700002', '19AABCD0345D1Z5', 'https://dynamicengineers.in')
on conflict (id) do nothing;

-- ---------- core.uoms ------------------------------------------------
create table if not exists core.uoms (
  code     text primary key check (code ~ '^[A-Z]{1,6}$'),
  name     text not null,
  decimals smallint not null default 0 check (decimals between 0 and 4)
);
alter table core.uoms enable row level security;
insert into core.uoms (code, name, decimals) values
  ('NOS','Numbers',0), ('PCS','Pieces',0), ('SET','Sets',0), ('KG','Kilograms',3), ('GM','Grams',2),
  ('MTR','Metres',3), ('LTR','Litres',3), ('ML','Millilitres',1), ('ROLL','Rolls',0)
on conflict (code) do nothing;

-- ---------- core.items: the 11-digit master code ----------------------
-- Class comes from the first two digits, so it can never disagree with the code:
-- 11 RM · 12 BOP · 13 WIP · 14 PACKING · 15 CONSUMABLE · 16 FG
create table if not exists core.items (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique check (code ~ '^\d{11}$'),
  item_class    text generated always as (case left(code, 2) when '11' then 'RM' when '12' then 'BOP' when '13' then 'WIP'
                                             when '14' then 'PACKING' when '15' then 'CONSUMABLE' when '16' then 'FG' end) stored
                check (item_class is not null),
  name          text not null check (length(trim(name)) between 2 and 60),
  uom           text references core.uoms(code),             -- NULL = unit not answered yet (shown as a gap)
  hsn           text check (hsn ~ '^\d{4,8}$'),              -- NULL = not answered yet
  std_weight_kg numeric check (std_weight_kg > 0),
  size_inch     smallint check (size_inch between 4 and 72),
  brand         text, spec text,                             -- finished fans: brand and WF/PF || CB/MB || Cu/Al || Bush/Bearing
  bom_usage     text check (bom_usage in ('Common','Uncommon','Not used')),
  is_active     boolean not null default true,
  src           text not null default 'MANUAL' check (src in ('MASTER_BOM','MANUAL')),
  src_ref       text,                                        -- birth certificate: file + row
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
create index if not exists items_name_trgm on core.items using gin (name extensions.gin_trgm_ops);
alter table core.items enable row level security;

-- Codes from other systems pointing at one master item (Expert 70-…, IMS ST18001A, …).
create table if not exists core.item_aliases (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references core.items(id),
  system     text not null check (system in ('EXPERT','IMS')),
  alias_code text not null,
  alias_name text,
  method     text not null check (method in ('EXACT_NAME','MANUAL')),
  is_active  boolean not null default true,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
-- One live link per outside code (a code can point to only one master item).
create unique index if not exists item_alias_one_live on core.item_aliases (system, alias_code) where is_active;
create index if not exists item_alias_item on core.item_aliases (item_id) where is_active;
alter table core.item_aliases enable row level security;

-- ---------- core.parties: one GSTIN = one row -------------------------
create sequence if not exists core.party_no;
create table if not exists core.parties (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique default ('PTY-' || lpad(nextval('core.party_no')::text, 5, '0')),
  name             text not null check (length(trim(name)) between 2 and 120),
  gstin            text check (gstin ~ '^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  gstin_as_imported text,                                    -- what Expert had, kept when it was not a valid GSTIN
  state_code       text generated always as (left(gstin, 2)) stored,
  pan              text generated always as (substr(gstin, 3, 10)) stored,
  address          text, pincode text check (pincode ~ '^\d{6}$'),
  phone text, email text,
  is_customer boolean not null default false, is_vendor boolean not null default false, is_jobber boolean not null default false,
  is_transporter boolean not null default false, is_broker boolean not null default false,
  credit_days      int check (credit_days between 0 and 365),
  payment_terms    text,
  lead_time_days   int check (lead_time_days between 1 and 365),
  is_active        boolean not null default true,
  src              text not null default 'MANUAL' check (src in ('EXPERT','MANUAL')),
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid,
  constraint party_has_a_role check (is_customer or is_vendor or is_jobber or is_transporter or is_broker)
);
create unique index if not exists parties_one_gstin on core.parties (gstin) where gstin is not null;
create index if not exists parties_name_trgm on core.parties using gin (name extensions.gin_trgm_ops);
alter table core.parties enable row level security;

create table if not exists core.party_aliases (
  id         uuid primary key default gen_random_uuid(),
  party_id   uuid not null references core.parties(id),
  system     text not null check (system in ('EXPERT','MAXERP_VENDOR','MAXERP_CUSTOMER')),
  alias_code text not null,
  alias_name text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid,
  unique (system, alias_code)
);
alter table core.party_aliases enable row level security;

-- ---------- core.machines --------------------------------------------
create table if not exists core.machines (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique check (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  name         text not null check (length(trim(name)) between 2 and 80),
  kind         text not null check (kind in ('DIE','MOULD','WINDING','PRESS','CNC','LAB_RIG','OTHER')),
  plant_unit   text not null check (plant_unit in ('Shafts & Machining','Gearbox','Die Casting','Injection Molding',
                                                    'Stator Winding P1','Stator Winding P2','Final Assembly','Testing Lab')),
  make text, model text, serial_no text,
  cavities     int check (cavities between 1 and 64),
  installed_on date,
  notes        text,
  is_active    boolean not null default true,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
alter table core.machines enable row level security;

-- ---------- triggers on every master ----------------------------------
do $$
declare t text;
begin
  foreach t in array array['company_profile','items','item_aliases','parties','party_aliases','machines'] loop
    execute format('drop trigger if exists stamp on core.%I', t);
    execute format('create trigger stamp before insert or update or delete on core.%I for each row execute function core.tg_stamp()', t);
    execute format('drop trigger if exists audit on core.%I', t);
    execute format('create trigger audit after insert or update on core.%I for each row execute function core.tg_audit()', t);
  end loop;
end $$;

-- ---------- grants + RLS (plain English above each) -------------------
revoke all on all tables in schema core from public, anon, authenticated;
grant select on all tables in schema core to authenticated;
grant insert, update on core.items, core.parties, core.machines, core.company_profile to authenticated;
grant usage on sequence core.party_no to authenticated;

-- Anyone with at least one module can read masters (they are shared reference data).
do $$
declare t text;
begin
  foreach t in array array['company_profile','uoms','items','item_aliases','parties','party_aliases','machines'] loop
    execute format('drop policy if exists read_masters on core.%I', t);
    execute format('create policy read_masters on core.%I for select to authenticated using ((select app.has_any_view()))', t);
  end loop;
end $$;
-- Masters "add" may create items, parties and machines.
drop policy if exists add_items on core.items;
create policy add_items on core.items for insert to authenticated with check ((select app.has_perm('core','add')));
drop policy if exists add_parties on core.parties;
create policy add_parties on core.parties for insert to authenticated with check ((select app.has_perm('core','add')));
drop policy if exists add_machines on core.machines;
create policy add_machines on core.machines for insert to authenticated with check ((select app.has_perm('core','add')));
-- Masters "edit" may change them (codes and created_* stay locked by the trigger).
drop policy if exists edit_items on core.items;
create policy edit_items on core.items for update to authenticated using ((select app.has_perm('core','edit'))) with check ((select app.has_perm('core','edit')));
drop policy if exists edit_parties on core.parties;
create policy edit_parties on core.parties for update to authenticated using ((select app.has_perm('core','edit'))) with check ((select app.has_perm('core','edit')));
drop policy if exists edit_machines on core.machines;
create policy edit_machines on core.machines for update to authenticated using ((select app.has_perm('core','edit'))) with check ((select app.has_perm('core','edit')));
-- Only Masters "admin" may change the company letterhead / GSTIN / bank details.
drop policy if exists edit_company on core.company_profile;
create policy edit_company on core.company_profile for update to authenticated using ((select app.has_perm('core','admin'))) with check ((select app.has_perm('core','admin')));
-- History: Masters viewers only.
drop policy if exists read_audit on core.audit;
create policy read_audit on core.audit for select to authenticated using ((select app.has_perm('core','view')));
-- item_aliases / party_aliases: no browser writes; links are made by core.link_item_alias below.

-- ---------- RPC: link / unlink an outside code to a master item ------------
create or replace function core.link_item_alias(p_item_id uuid, p_system text, p_alias_code text, p_alias_name text default null)
returns jsonb language plpgsql security definer set search_path = core, public as $$
declare v_row core.item_aliases; v_existing core.item_aliases;
begin
  if not app.has_perm('core', 'edit') then raise exception 'You need Masters "edit" permission to link codes'; end if;
  if p_system not in ('EXPERT','IMS') then raise exception 'System must be EXPERT or IMS'; end if;
  if not exists (select 1 from core.items where id = p_item_id and is_active) then raise exception 'Master item not found or switched off'; end if;
  perform 1 from core.item_aliases where system = p_system and alias_code = p_alias_code and is_active for update;
  select * into v_existing from core.item_aliases where system = p_system and alias_code = p_alias_code and is_active;
  if v_existing.id is not null then
    if v_existing.item_id = p_item_id then return to_jsonb(v_existing); end if;   -- already linked: nothing to do
    raise exception '% code % is already linked to another master item. Unlink it first.', p_system, p_alias_code;
  end if;
  insert into core.item_aliases (item_id, system, alias_code, alias_name, method)
  values (p_item_id, p_system, p_alias_code, p_alias_name, 'MANUAL') returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function core.unlink_item_alias(p_alias_id uuid)
returns void language plpgsql security definer set search_path = core, public as $$
begin
  if not app.has_perm('core', 'edit') then raise exception 'You need Masters "edit" permission to unlink codes'; end if;
  update core.item_aliases set is_active = false where id = p_alias_id and is_active;
  if not found then raise exception 'Link not found or already removed'; end if;
end $$;
revoke execute on function core.link_item_alias(uuid, text, text, text), core.unlink_item_alias(uuid) from public, anon;
grant execute on function core.link_item_alias(uuid, text, text, text), core.unlink_item_alias(uuid) to authenticated;

-- ---------- one-time copy of Expert parties (one GSTIN = one row) ----------
-- Source: public.vendor / public.customer loaded from the Expert backup. DEMO- rows are skipped.
-- Rows with the same valid GSTIN merge into one party; every Expert account is kept as an alias.
do $$
declare r record; v_party uuid;
begin
  if exists (select 1 from core.parties where src = 'EXPERT') then return; end if;   -- already copied
  for r in
    with src as (
      select 'V' as k, v.id, v.expert_code, v.vendor_code as code, trim(v.name) as name, upper(trim(v.gstin)) as g, v.address, v.payment_terms, v.lead_time_days
        from public.vendor v where v.vendor_code not like 'DEMO%' and v.expert_code is not null
      union all
      select 'C', c.id, c.expert_code, c.customer_code, trim(c.name), upper(trim(c.gstin)), c.address, null, null
        from public.customer c where c.customer_code not like 'DEMO%' and c.expert_code is not null)
    select *, (g ~ '^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$') as valid from src order by g nulls last, k desc, expert_code
  loop
    v_party := null;
    if r.valid then select id into v_party from core.parties where gstin = r.g; end if;
    if v_party is null then
      insert into core.parties (name, gstin, gstin_as_imported, address, is_vendor, is_customer, payment_terms, lead_time_days,
                                credit_days, src)
      values (r.name, case when r.valid then r.g end, case when not r.valid and coalesce(r.g, '') <> '' then r.g end,
              nullif(r.address, ''), r.k = 'V', r.k = 'C', nullif(r.payment_terms, ''), r.lead_time_days,
              case when r.payment_terms ~ '^\d+ days$' then least(365, split_part(r.payment_terms, ' ', 1)::int) end, 'EXPERT')
      returning id into v_party;
    else
      update core.parties set is_vendor = is_vendor or r.k = 'V', is_customer = is_customer or r.k = 'C',
             payment_terms = coalesce(payment_terms, nullif(r.payment_terms, '')),
             lead_time_days = coalesce(lead_time_days, r.lead_time_days)
       where id = v_party;
    end if;
    insert into core.party_aliases (party_id, system, alias_code, alias_name) values (v_party, 'EXPERT', r.k || ':' || r.expert_code, r.name)
      on conflict do nothing;
    insert into core.party_aliases (party_id, system, alias_code, alias_name)
      values (v_party, case r.k when 'V' then 'MAXERP_VENDOR' else 'MAXERP_CUSTOMER' end, r.id::text, r.code)
      on conflict do nothing;
  end loop;
end $$;
