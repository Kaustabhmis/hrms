-- Step notifications: when a stage is completed, the people who do the next stage are told.
-- A notification is addressed to a module + right (e.g. qc/add = whoever may record inspections),
-- so it reaches everyone who holds that right today — no per-person lists to keep up to date.
-- The table is reached only through the three functions below (RLS on, no policies).
create table if not exists maxerp.notifications (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  from_uid uuid,
  from_name text,
  to_mod text not null,
  to_right text not null default 'add',
  title text not null,
  body text,
  href text,
  ref text,
  stage text
);
create index if not exists notifications_created_idx on maxerp.notifications (created_at desc);
create index if not exists notifications_ref_idx on maxerp.notifications (ref, to_mod, stage);
create table if not exists maxerp.notification_reads (
  nid bigint not null references maxerp.notifications(id) on delete cascade,
  uid uuid not null,
  read_at timestamptz not null default now(),
  primary key (nid, uid)
);
alter table maxerp.notifications enable row level security;
alter table maxerp.notification_reads enable row level security;
revoke all on maxerp.notifications, maxerp.notification_reads from public, anon, authenticated;

create or replace function app.can_open_any() returns boolean
language sql stable security definer set search_path = adm, public as $$
  select exists (select 1 from adm.users u where u.user_id = auth.uid() and u.is_active and u.archived_at is null
                  and (u.role in ('DIRECTOR','ADMIN') or (u.role = 'STAFF' and exists
                       (select 1 from jsonb_each(coalesce(u.permissions_json,'{}'::jsonb)) m where (m.value->>'view') = 'true'))));
$$;
revoke all on function app.can_open_any() from public;

-- p: one notification object or an array of up to 20:
--   {to_mod, to_right?, title, body?, href?, ref?, stage?}
-- The same ref + module + stage is not sent twice within 10 minutes.
create or replace function public.maxerp_notify(p jsonb) returns integer
language plpgsql security definer set search_path = public, maxerp as $$
declare arr jsonb; n jsonb; v_name text; k integer := 0; m text; r text;
begin
  if auth.uid() is null or not app.can_open_any() then
    raise exception 'Your login is not switched on yet.' using errcode = '42501'; end if;
  arr := case when jsonb_typeof(p) = 'array' then p else jsonb_build_array(p) end;
  if jsonb_array_length(arr) > 20 then raise exception 'Too many notifications at once.'; end if;
  select coalesce(nullif(u.full_name,''), u.email) into v_name from adm.users u where u.user_id = auth.uid();
  for n in select * from jsonb_array_elements(arr) loop
    m := lower(coalesce(n->>'to_mod','')); r := lower(coalesce(n->>'to_right','add'));
    if m !~ '^[a-z]{2,12}$' or r not in ('view','add','edit','admin') or coalesce(n->>'title','') = '' then continue; end if;
    if coalesce(n->>'ref','') <> '' and exists (select 1 from maxerp.notifications x
         where x.ref = n->>'ref' and x.to_mod = m and coalesce(x.stage,'') = coalesce(n->>'stage','')
           and x.created_at > now() - interval '10 minutes') then continue; end if;
    insert into maxerp.notifications (from_uid, from_name, to_mod, to_right, title, body, href, ref, stage)
    values (auth.uid(), v_name, m, r, left(n->>'title', 200), left(n->>'body', 1000),
            case when coalesce(n->>'href','') ~ '^#/' then left(n->>'href', 300) else null end,
            left(n->>'ref', 200), left(n->>'stage', 40));
    k := k + 1;
  end loop;
  delete from maxerp.notifications where created_at < now() - interval '90 days';
  return k;
end $$;
revoke all on function public.maxerp_notify(jsonb) from public;
grant execute on function public.maxerp_notify(jsonb) to authenticated;

-- The signed-in person's notifications of the last 30 days (not their own), newest first.
create or replace function public.maxerp_my_notifications(p_limit integer default 60) returns jsonb
language plpgsql stable security definer set search_path = public, maxerp as $$
declare res jsonb;
begin
  if auth.uid() is null or not app.can_open_any() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc), '[]'::jsonb) into res from (
    select x.id, x.created_at, x.from_name, x.to_mod, x.to_right, x.title, x.body, x.href, x.ref, x.stage,
           exists (select 1 from maxerp.notification_reads rd where rd.nid = x.id and rd.uid = auth.uid()) as read
      from maxerp.notifications x
     where x.created_at > now() - interval '30 days'
       and x.from_uid is distinct from auth.uid()
       and app.has_perm(x.to_mod, x.to_right)
     order by x.created_at desc
     limit least(greatest(coalesce(p_limit, 60), 1), 200)) t;
  return res;
end $$;
revoke all on function public.maxerp_my_notifications(integer) from public;
grant execute on function public.maxerp_my_notifications(integer) to authenticated;

-- Mark as read: the given ids, or (null) everything addressed to the person.
create or replace function public.maxerp_notify_read(p_ids bigint[] default null) returns integer
language plpgsql security definer set search_path = public, maxerp as $$
declare k integer;
begin
  if auth.uid() is null or not app.can_open_any() then return 0; end if;
  insert into maxerp.notification_reads (nid, uid)
  select x.id, auth.uid() from maxerp.notifications x
   where (p_ids is null or x.id = any(p_ids)) and x.created_at > now() - interval '30 days'
     and app.has_perm(x.to_mod, x.to_right)
  on conflict do nothing;
  get diagnostics k = row_count;
  return k;
end $$;
revoke all on function public.maxerp_notify_read(bigint[]) from public;
grant execute on function public.maxerp_notify_read(bigint[]) to authenticated;
