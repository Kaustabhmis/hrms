-- =====================================================================
-- DEPL ERP · PHASE 0 · MOVE 3 — Server functions, triggers, old-ERP lock
-- Depends on 0020. Re-runnable (OR REPLACE / IF EXISTS / IF NOT EXISTS).
-- =====================================================================

-- ---------- 1. Small table changes for the archive / re-join path --------
-- Email must be unique only among live logins: an archived (deleted) login keeps its
-- email for history, and the same person can sign up again.
alter table adm.users drop constraint if exists users_email_key;
create unique index if not exists users_email_live on adm.users (email) where archived_at is null;
-- Birth certificate (Law 13): when a person signs up again, the new row points at the old one.
alter table adm.users add column if not exists previous_user_id uuid;

-- ---------- 2. Financial year helper (Asia/Kolkata, April-March) ---------
create or replace function app.fy_label(p_at timestamptz default now())
returns text
language sql stable
set search_path = app, public
as $$
  select to_char(y % 100, 'FM00') || '-' || to_char((y + 1) % 100, 'FM00')
  from (select case when extract(month from (p_at at time zone 'Asia/Kolkata')) >= 4
                    then extract(year from (p_at at time zone 'Asia/Kolkata'))::int
                    else extract(year from (p_at at time zone 'Asia/Kolkata'))::int - 1 end as y) s
$$;
grant execute on function app.fy_label(timestamptz) to authenticated;

-- ---------- 3. app.next_code(series): SERIES/DEPL/26-27/0001 ------------
-- One atomic statement: the row lock taken by ON CONFLICT DO UPDATE makes two
-- simultaneous callers wait for each other, so numbers never repeat.
-- Not granted to the browser: only module RPCs call it, so numbers are never wasted.
create or replace function app.next_code(p_series text)
returns text
language plpgsql security definer
set search_path = app, public
as $$
declare
  v_fy text := app.fy_label(now());
  v_no int;
begin
  if auth.uid() is not null and app.my_role() is null then
    raise exception 'Your login is not switched on, so you cannot get a document number';
  end if;
  if not exists (select 1 from app.code_series_def d where d.series = p_series) then
    raise exception 'Unknown document series: %', coalesce(p_series, '(empty)');
  end if;
  insert into app.code_series as c (series, fy, last_no) values (p_series, v_fy, 1)
  on conflict (series, fy) do update set last_no = c.last_no + 1
  returning c.last_no into v_no;
  return p_series || '/DEPL/' || v_fy || '/' || case when v_no < 10000 then lpad(v_no::text, 4, '0') else v_no::text end;
end $$;
revoke execute on function app.next_code(text) from public, anon, authenticated;

-- ---------- 4. Guards on adm.users and adm.user_audit -------------------
create or replace function adm.tg_users_guard()
returns trigger
language plpgsql
set search_path = adm, public
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.zztest_sweep', true) = 'on' and old.email like 'zztest%' then
      return old;
    end if;
    raise exception 'Users are never deleted. Switch them off instead.';
  end if;
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id cannot be changed';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'created_at is set by the system and cannot be changed';
  end if;
  if old.archived_at is not null and new.archived_at is null then
    raise exception 'An archived login cannot be brought back. The person signs in again to get a new account.';
  end if;
  if new.email is distinct from old.email
     and new.email is distinct from (select lower(a.email) from auth.users a where a.id = new.user_id) then
    raise exception 'Email follows the sign-in account and cannot be typed in';
  end if;
  return new;
end $$;
drop trigger if exists users_guard on adm.users;
create trigger users_guard before update or delete on adm.users
  for each row execute function adm.tg_users_guard();

create or replace function adm.tg_audit_append_only()
returns trigger
language plpgsql
set search_path = adm, public
as $$
begin
  if tg_op = 'DELETE' and current_setting('app.zztest_sweep', true) = 'on' then
    return old;
  end if;
  raise exception 'Change history cannot be edited or deleted';
end $$;
drop trigger if exists user_audit_append_only on adm.user_audit;
create trigger user_audit_append_only before update or delete on adm.user_audit
  for each row execute function adm.tg_audit_append_only();

-- ---------- 5. Sign-up, email change and delete on auth.users -------------
-- Company accounts (@dynamicengineers.in) are switched on at once with NO permissions.
-- Outside accounts stay switched off until an Admin switches them on.
create or replace function adm.tg_auth_user_created()
returns trigger
language plpgsql security definer
set search_path = adm, public
as $$
declare
  v_email text := lower(new.email);
  v_company boolean := lower(new.email) like '%@dynamicengineers.in';
  v_prev adm.users;
  v_row adm.users;
begin
  if new.email is null then
    return new;                                   -- phone/anonymous logins get no ERP row
  end if;
  select * into v_prev from adm.users u
   where u.email = v_email and u.archived_at is not null
   order by u.archived_at desc limit 1;
  insert into adm.users (user_id, email, full_name, department, role, is_active, approved_at, previous_user_id)
  values (new.id, v_email,
          coalesce(nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name')), ''), v_prev.full_name),
          v_prev.department, 'STAFF', v_company, case when v_company then now() end, v_prev.user_id)
  on conflict (user_id) do nothing
  returning * into v_row;
  if v_row.user_id is not null then
    insert into adm.user_audit (user_id, changed_by, action, after, reason)
    values (v_row.user_id, null, case when v_prev.user_id is null then 'CREATED' else 'RESTORED' end, to_jsonb(v_row),
            case when v_company then 'Signed up with a company account: switched on, no permissions yet'
                 else 'Signed up with an outside account: waiting for an Admin to switch it on' end
            || case when v_prev.user_id is not null then ' (signed up again; old account ' || v_prev.user_id || ')' else '' end);
  end if;
  return new;
end $$;

create or replace function adm.tg_auth_user_email_changed()
returns trigger
language plpgsql security definer
set search_path = adm, public
as $$
declare v_before jsonb; v_row adm.users;
begin
  if new.email is null or lower(new.email) = lower(old.email) then
    return new;
  end if;
  select to_jsonb(u) into v_before from adm.users u where u.user_id = new.id;
  update adm.users set email = lower(new.email) where user_id = new.id and archived_at is null returning * into v_row;
  if v_row.user_id is not null then
    insert into adm.user_audit (user_id, changed_by, action, before, after, reason)
    values (new.id, null, 'PROFILE', v_before, to_jsonb(v_row), 'Sign-in email changed');
  end if;
  return new;
end $$;

create or replace function adm.tg_auth_user_deleted()
returns trigger
language plpgsql security definer
set search_path = adm, public
as $$
declare v_before jsonb; v_row adm.users;
begin
  if exists (select 1 from adm.users u where u.user_id = old.id and u.is_super_admin) then
    raise exception 'The founder login cannot be deleted';
  end if;
  select to_jsonb(u) into v_before from adm.users u where u.user_id = old.id;
  update adm.users
     set is_active = false, archived_at = now(),
         deactivated_at = coalesce(deactivated_at, now()),
         deactivated_reason = coalesce(deactivated_reason, 'Login deleted in Supabase Auth')
   where user_id = old.id and archived_at is null
  returning * into v_row;
  if v_row.user_id is not null then
    insert into adm.user_audit (user_id, changed_by, action, before, after, reason)
    values (old.id, null, 'ARCHIVED', v_before, to_jsonb(v_row), 'Login deleted in Supabase Auth; row kept for history');
  end if;
  return old;
end $$;

drop trigger if exists depl_user_created on auth.users;
create trigger depl_user_created after insert on auth.users
  for each row execute function adm.tg_auth_user_created();
drop trigger if exists depl_user_email_changed on auth.users;
create trigger depl_user_email_changed after update of email on auth.users
  for each row execute function adm.tg_auth_user_email_changed();
drop trigger if exists depl_user_deleted on auth.users;
create trigger depl_user_deleted before delete on auth.users
  for each row execute function adm.tg_auth_user_deleted();

revoke execute on function adm.tg_users_guard(), adm.tg_audit_append_only(), adm.tg_auth_user_created(),
  adm.tg_auth_user_email_changed(), adm.tg_auth_user_deleted() from public, anon, authenticated;

-- ---------- 6. adm.save_user: the only way to change a user ---------------
-- Pass NULL for anything you are not changing. Returns the saved row.
create or replace function adm.save_user(
  p_user_id     uuid,
  p_role        text    default null,
  p_permissions jsonb   default null,
  p_is_active   boolean default null,
  p_full_name   text    default null,
  p_department  text    default null,
  p_reason      text    default null)
returns jsonb
language plpgsql security definer
set search_path = adm, public
as $$
declare
  v_me     uuid := auth.uid();
  v_myrole text := app.my_role();
  v_super  boolean := app.is_super_admin();
  v_old    adm.users;
  v_new    adm.users;
  v_perms  jsonb := '{}'::jsonb;
  v_mod    text; v_acts jsonb; v_act text; v_val jsonb; v_allowed text[]; v_one jsonb;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_myrole is null or v_myrole not in ('DIRECTOR', 'ADMIN') then
    raise exception 'Only an Admin or Director can change users';
  end if;

  select * into v_old from adm.users where user_id = p_user_id for update;
  if not found then
    raise exception 'User not found';
  end if;
  if v_old.archived_at is not null then
    raise exception 'This login was deleted and cannot be changed';
  end if;
  if v_old.is_super_admin and not v_super then
    raise exception 'Only the founder can change the founder account';
  end if;
  if v_old.is_super_admin and ((p_role is not null and p_role <> 'DIRECTOR') or p_is_active = false) then
    raise exception 'The founder account must stay an active Director';
  end if;
  if p_role is not null and p_role not in ('DIRECTOR', 'ADMIN', 'STAFF', 'PUBLIC') then
    raise exception 'Role must be DIRECTOR, ADMIN, STAFF or PUBLIC';
  end if;
  if v_myrole <> 'DIRECTOR' and v_old.role = 'DIRECTOR' then
    raise exception 'Only a Director can change a Director';
  end if;
  if v_myrole <> 'DIRECTOR' and p_role = 'DIRECTOR' then
    raise exception 'Only a Director can make someone a Director';
  end if;
  if p_user_id = v_me and p_role is not null and p_role <> v_old.role then
    raise exception 'You cannot change your own role';
  end if;
  if p_user_id = v_me and p_is_active = false then
    raise exception 'You cannot switch yourself off';
  end if;
  if p_is_active = false and v_old.is_active and length(coalesce(v_reason, '')) < 5 then
    raise exception 'A reason of at least 5 characters is needed to switch someone off';
  end if;

  -- Validate and tidy permissions: only known modules and actions, only true/false.
  -- Stored form keeps only the TRUE ticks, e.g. {"kraya":{"view":true,"add":true}}.
  if p_permissions is not null then
    if jsonb_typeof(p_permissions) <> 'object' then
      raise exception 'Permissions must be a list of modules';
    end if;
    for v_mod, v_acts in select key, value from jsonb_each(p_permissions) loop
      select m.actions into v_allowed from adm.modules m where m.module_key = v_mod;
      if v_allowed is null then
        raise exception 'Unknown module in permissions: %', v_mod;
      end if;
      if jsonb_typeof(v_acts) <> 'object' then
        raise exception 'Permissions for % must list actions', v_mod;
      end if;
      v_one := '{}'::jsonb;
      for v_act, v_val in select key, value from jsonb_each(v_acts) loop
        if not (v_act = any (v_allowed)) then
          raise exception 'Unknown action "%" for module %', v_act, v_mod;
        end if;
        if jsonb_typeof(v_val) <> 'boolean' then
          raise exception 'Permission %.% must be true or false', v_mod, v_act;
        end if;
        if v_val = 'true'::jsonb then
          v_one := v_one || jsonb_build_object(v_act, true);
        end if;
      end loop;
      if v_one <> '{}'::jsonb then
        v_perms := v_perms || jsonb_build_object(v_mod, v_one);
      end if;
    end loop;
  end if;

  update adm.users u set
    role               = coalesce(p_role, u.role),
    permissions_json   = case when p_permissions is null then u.permissions_json else v_perms end,
    full_name          = coalesce(nullif(trim(p_full_name), ''), u.full_name),
    department         = coalesce(nullif(trim(p_department), ''), u.department),
    is_active          = coalesce(p_is_active, u.is_active),
    approved_by        = case when p_is_active and not u.is_active then v_me else u.approved_by end,
    approved_at        = case when p_is_active and not u.is_active then now() else u.approved_at end,
    deactivated_at     = case when p_is_active = false and u.is_active then now()
                              when p_is_active and not u.is_active then null else u.deactivated_at end,
    deactivated_reason = case when p_is_active = false and u.is_active then v_reason
                              when p_is_active and not u.is_active then null else u.deactivated_reason end
  where u.user_id = p_user_id
  returning * into v_new;

  -- One history line per kind of change. Saving with no change writes nothing.
  if v_new.role is distinct from v_old.role then
    insert into adm.user_audit (user_id, changed_by, action, before, after, reason)
    values (p_user_id, v_me, 'ROLE', jsonb_build_object('role', v_old.role), jsonb_build_object('role', v_new.role), v_reason);
  end if;
  if v_new.permissions_json is distinct from v_old.permissions_json then
    insert into adm.user_audit (user_id, changed_by, action, before, after, reason)
    values (p_user_id, v_me, 'PERMISSIONS', v_old.permissions_json, v_new.permissions_json, v_reason);
  end if;
  if v_new.is_active is distinct from v_old.is_active then
    insert into adm.user_audit (user_id, changed_by, action, before, after, reason)
    values (p_user_id, v_me, case when v_new.is_active then 'ACTIVATED' else 'DEACTIVATED' end,
            jsonb_build_object('is_active', v_old.is_active), jsonb_build_object('is_active', v_new.is_active), v_reason);
  end if;
  if (v_new.full_name, v_new.department) is distinct from (v_old.full_name, v_old.department) then
    insert into adm.user_audit (user_id, changed_by, action, before, after, reason)
    values (p_user_id, v_me, 'PROFILE', jsonb_build_object('full_name', v_old.full_name, 'department', v_old.department),
            jsonb_build_object('full_name', v_new.full_name, 'department', v_new.department), v_reason);
  end if;
  return to_jsonb(v_new);
end $$;
revoke execute on function adm.save_user(uuid, text, jsonb, boolean, text, text, text) from public, anon;
grant  execute on function adm.save_user(uuid, text, jsonb, boolean, text, text, text) to authenticated;

-- ---------- 7. Front-door gate for every API request --------------------
-- PostgREST runs this before each request. A signed-in person whose login is not switched on
-- may only reach the adm schema (to see "waiting for an Admin"); everything else is refused,
-- including the old MAX ERP functions. Visitors without a login (anon) are not affected here.
-- SECURITY INVOKER on purpose: current_user must be the caller's role (anon/authenticated).
create or replace function app.request_gate()
returns void
language plpgsql security invoker
set search_path = app, public
as $$
declare
  v_h jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_profile text := coalesce(v_h->>'accept-profile', v_h->>'content-profile', 'public');
begin
  if current_user = 'authenticated' and v_profile <> 'adm' then   -- nested IF: anon never calls my_role()
    if app.my_role() is null then
      raise exception 'Your login is not switched on yet. Ask an Admin to switch it on.'
        using errcode = '42501';
    end if;
  end if;
end $$;
grant usage on schema app to anon;
revoke execute on function app.request_gate() from public;
grant execute on function app.request_gate() to anon, authenticated;
alter role authenticator set pgrst.db_pre_request = 'app.request_gate';
notify pgrst, 'reload config';

-- ---------- 8. Old MAX ERP lock (approved) ------------------------------
-- Before: any signed-in login could read/write. After: only an active adm.users login.
-- (select ...) makes Postgres check the role once per query, not once per row.
drop policy if exists signed_in_all on public.vendor;
create policy signed_in_all on public.vendor for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.uom;
create policy signed_in_all on public.uom for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.bom_header;
create policy signed_in_all on public.bom_header for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.bom_line;
create policy signed_in_all on public.bom_line for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.po_line;
create policy signed_in_all on public.po_line for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.inspection_lot;
create policy signed_in_all on public.inspection_lot for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.purchase_order;
create policy signed_in_all on public.purchase_order for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.item;
create policy signed_in_all on public.item for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.grn_line;
create policy signed_in_all on public.grn_line for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.grn;
create policy signed_in_all on public.grn for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.purchase_return;
create policy signed_in_all on public.purchase_return for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.customer;
create policy signed_in_all on public.customer for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.customer_order;
create policy signed_in_all on public.customer_order for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.customer_order_line;
create policy signed_in_all on public.customer_order_line for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.purchase_requisition;
create policy signed_in_all on public.purchase_requisition for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.po_followup;
create policy signed_in_all on public.po_followup for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.production_record;
create policy signed_in_all on public.production_record for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_sku;
create policy signed_in_all on public.ims_sku for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_inward;
create policy signed_in_all on public.ims_inward for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_model;
create policy signed_in_all on public.ims_model for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_production;
create policy signed_in_all on public.ims_production for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_consumption;
create policy signed_in_all on public.ims_consumption for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_bom_part;
create policy signed_in_all on public.ims_bom_part for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_bom;
create policy signed_in_all on public.ims_bom for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_plan;
create policy signed_in_all on public.ims_plan for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_all on public.ims_remark;
create policy signed_in_all on public.ims_remark for all to authenticated
  using ((select app.my_role()) is not null) with check ((select app.my_role()) is not null);
drop policy if exists signed_in_read on public.expert_import;
create policy signed_in_read on public.expert_import for select to authenticated
  using ((select app.my_role()) is not null);
drop policy if exists signed_in_read on public.stock_balance;
create policy signed_in_read on public.stock_balance for select to authenticated
  using ((select app.my_role()) is not null);
drop policy if exists signed_in_read on public.stock_ledger;
create policy signed_in_read on public.stock_ledger for select to authenticated
  using ((select app.my_role()) is not null);
drop policy if exists signed_in_read on public.po_change_log;
create policy signed_in_read on public.po_change_log for select to authenticated
  using ((select app.my_role()) is not null);
drop policy if exists signed_in_read on public.expert_purchase_line;
create policy signed_in_read on public.expert_purchase_line for select to authenticated
  using ((select app.my_role()) is not null);
drop policy if exists signed_in_read on public.expert_seen_challan;
create policy signed_in_read on public.expert_seen_challan for select to authenticated
  using ((select app.my_role()) is not null);
