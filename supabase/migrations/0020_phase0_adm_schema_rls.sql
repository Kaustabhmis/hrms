-- =====================================================================
-- DEPL ERP · PHASE 0 · MOVE 2 — Schema + RLS (adm, app)
-- Additive only: creates two new schemas. Touches nothing in public.
-- Re-runnable: every object uses IF NOT EXISTS / OR REPLACE / ON CONFLICT.
-- =====================================================================

-- ---------- 1. Schemas -------------------------------------------------
create schema if not exists adm;   -- who may sign in, and what they may do
create schema if not exists app;   -- shared helpers: roles, permissions, numbering

revoke all on schema adm from public, anon;
revoke all on schema app from public, anon;
grant usage on schema adm to authenticated;
grant usage on schema app to authenticated;

-- ---------- 2. adm.modules: the list of modules ------------------------
-- The admin permission grid and the portal home cards are drawn from this table.
create table if not exists adm.modules (
  module_key   text primary key check (module_key ~ '^[a-z]{2,12}$'),
  display_name text not null check (length(trim(display_name)) between 2 and 30),
  description  text,
  icon         text,
  sort_order   int  not null default 100,
  is_live      boolean not null default false,       -- false = "coming soon" card
  actions      text[] not null default array['view','add','edit','admin']
               check (actions <@ array['view','add','edit','admin']::text[] and cardinality(actions) > 0)
);
alter table adm.modules enable row level security;

insert into adm.modules (module_key, display_name, description, icon, sort_order, is_live) values
  ('admin',   'Admin',    'Users, roles and permissions',                 '🛡️', 10,  true),
  ('core',    'Masters',  'Company profile, items, parties, machines',    '📚', 20,  false),
  ('gate',    'Gate',     'Security gate: arrivals and despatches',       '🚚', 30,  false),
  ('kraya',   'Kraya',    'Indent, RFQ, PO, GRN, bills, stock ledger',    '🧾', 40,  false),
  ('jobber',  'Jobber',   'Job work out and returnables',                 '🔁', 50,  false),
  ('prod',    'Prod',     'Production, BOM, backflush, yield and scrap',  '🏭', 60,  false),
  ('qc',      'LabQC',    'Incoming QC and OEM testing lab',              '🔬', 70,  false),
  ('doc',     'Doc',      'Test certificates and controlled documents',   '📄', 80,  false),
  ('iso',     'ISO',      'Calibration, certificates, licences',          '🏅', 90,  false),
  ('sampark', 'Sampark',  'OEM sales, dispatch, invoices, receivables',   '🤝', 100, false),
  ('acc',     'Kartavya', 'Delegations and checklists',                   '✅', 110, false),
  ('hr',      'Manav',    'Employees, attendance, payroll',               '👥', 120, false),
  ('chg',     'Badlav',   'Change requests and corrections',              '✏️', 130, false),
  ('tally',   'Tally',    'Read-only mirror of Tally books',              '📊', 140, false)
on conflict (module_key) do nothing;

-- ---------- 3. adm.users: one row per person who can sign in -----------
-- Key = auth.users.id. No foreign key on purpose: deleting a login in Supabase Auth must
-- ARCHIVE this row (Move 3 trigger), never cascade-delete it.
create table if not exists adm.users (
  user_id            uuid primary key,
  email              text not null unique check (email = lower(email) and email like '%_@_%'),
  is_company_account boolean generated always as (email like '%@dynamicengineers.in') stored,
  full_name          text,
  department         text,
  role               text not null default 'STAFF' check (role in ('DIRECTOR','ADMIN','STAFF','PUBLIC')),
  permissions_json   jsonb not null default '{}'::jsonb check (jsonb_typeof(permissions_json) = 'object'),
  is_active          boolean not null default false,
  is_super_admin     boolean not null default false,
  employee_id        uuid,                                 -- linked to hr.employees in Phase 6
  created_at         timestamptz not null default now(),   -- machine-owned; Move 3 trigger blocks edits
  approved_by        uuid,
  approved_at        timestamptz,
  deactivated_at     timestamptz,
  deactivated_reason text,
  archived_at        timestamptz,                          -- login deleted in Supabase Auth
  -- The founder lock: the super admin is always an active DIRECTOR.
  constraint users_super_admin_is_active_director check (not is_super_admin or (role = 'DIRECTOR' and is_active and archived_at is null)),
  -- A deactivation always carries a real reason.
  constraint users_deactivation_needs_reason check (deactivated_at is null or length(trim(coalesce(deactivated_reason, ''))) >= 5),
  -- Archived logins can never be active.
  constraint users_archived_not_active check (archived_at is null or not is_active)
);
-- Exactly one super admin, ever.
create unique index if not exists users_one_super_admin on adm.users (is_super_admin) where is_super_admin;
create index if not exists users_role_active on adm.users (role, is_active);
alter table adm.users enable row level security;

-- ---------- 4. adm.user_audit: append-only change history ---------------
create table if not exists adm.user_audit (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  changed_by uuid,                                         -- null = system (sign-up trigger, seed)
  action     text not null check (action in ('CREATED','ROLE','PERMISSIONS','ACTIVATED','DEACTIVATED','PROFILE','ARCHIVED','RESTORED','SEED')),
  before     jsonb,
  after      jsonb,
  reason     text,
  changed_at timestamptz not null default now()
);
create index if not exists user_audit_user on adm.user_audit (user_id, changed_at desc);
alter table adm.user_audit enable row level security;

-- ---------- 5. app.code_series: FY document numbering --------------------
-- Only app.next_code() (Move 3) reads or writes these. No browser access at all.
create table if not exists app.code_series_def (
  series      text primary key check (series ~ '^[A-Z]{2,6}$'),
  description text not null,
  created_at  timestamptz not null default now()
);
create table if not exists app.code_series (
  series  text not null references app.code_series_def(series),
  fy      text not null check (fy ~ '^\d{2}-\d{2}$'),
  last_no int  not null default 0 check (last_no >= 0),
  primary key (series, fy)
);
alter table app.code_series_def enable row level security;
alter table app.code_series     enable row level security;

-- ---------- 6. Role and permission helpers (used by every RLS policy) ----
-- Role of the signed-in person. NULL when unknown, inactive or archived = no access,
-- even if their session token is still valid.
create or replace function app.my_role()
returns text
language sql stable security definer
set search_path = adm, public
as $$
  select u.role from adm.users u
  where u.user_id = auth.uid() and u.is_active and u.archived_at is null
$$;

-- May the signed-in person do <action> in <module>?
-- DIRECTOR and ADMIN: yes everywhere. STAFF: only what permissions_json says. PUBLIC/none: no.
create or replace function app.has_perm(p_module text, p_action text)
returns boolean
language sql stable security definer
set search_path = adm, public
as $$
  select coalesce((
    select case
             when u.role in ('DIRECTOR','ADMIN') then true
             when u.role = 'STAFF' then (u.permissions_json -> p_module ->> p_action) = 'true'
             else false
           end
    from adm.users u
    where u.user_id = auth.uid() and u.is_active and u.archived_at is null
  ), false)
$$;

create or replace function app.is_super_admin()
returns boolean
language sql stable security definer
set search_path = adm, public
as $$
  select coalesce((select u.is_super_admin from adm.users u
                   where u.user_id = auth.uid() and u.is_active and u.archived_at is null), false)
$$;

revoke execute on function app.my_role(), app.has_perm(text, text), app.is_super_admin() from public, anon;
grant  execute on function app.my_role(), app.has_perm(text, text), app.is_super_admin() to authenticated;

-- ---------- 7. Table grants: read only. All writes go through Move 3 RPCs --
revoke all on all tables in schema adm from public, anon, authenticated;
revoke all on all tables in schema app from public, anon, authenticated;
grant select on adm.users, adm.modules, adm.user_audit to authenticated;

-- ---------- 8. RLS policies (plain English above each) --------------------
-- Everyone can see their own user row (needed for the "waiting / no permissions" screen).
drop policy if exists users_read_own on adm.users;
create policy users_read_own on adm.users for select to authenticated
  using (user_id = auth.uid());

-- People allowed to view Admin can see every user row.
drop policy if exists users_read_admin on adm.users;
create policy users_read_admin on adm.users for select to authenticated
  using (app.has_perm('admin', 'view'));

-- Any active person can read the module list (to draw their home cards).
drop policy if exists modules_read_active on adm.modules;
create policy modules_read_active on adm.modules for select to authenticated
  using (app.my_role() is not null);

-- Only people allowed to view Admin can read the change history.
drop policy if exists audit_read_admin on adm.user_audit;
create policy audit_read_admin on adm.user_audit for select to authenticated
  using (app.has_perm('admin', 'view'));

-- app.code_series_def / app.code_series: RLS on, NO policies, NO grants = browser sees nothing.
-- No insert/update/delete policy exists on any adm table: the browser can never write directly.

-- ---------- 9. Founder seed --------------------------------------------
insert into adm.users (user_id, email, full_name, role, is_active, is_super_admin, approved_at)
select u.id, lower(u.email), 'MIS (Founder account)', 'DIRECTOR', true, true, now()
from auth.users u
where lower(u.email) = 'mis@dynamicengineers.in'
on conflict (user_id) do nothing;

insert into adm.user_audit (user_id, changed_by, action, after, reason)
select u.user_id, null, 'SEED', to_jsonb(u), 'Phase 0 founder seed'
from adm.users u
where u.is_super_admin
  and not exists (select 1 from adm.user_audit a where a.user_id = u.user_id and a.action = 'SEED');
