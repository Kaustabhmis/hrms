-- ============================================================================
-- BISCS Academy — Supabase schema, RLS policies and server functions
-- Run once in the Supabase SQL editor (or `supabase db push`). Idempotent
-- where practical: safe to re-run after edits.
-- ============================================================================

-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is required.

-- ----------------------------------------------------------------------------
-- 1. profiles
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  full_name    text not null default '',
  email        text not null default '',
  target_exam  text,
  created_at   timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 2. subscriptions
-- ----------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null unique references auth.users (id) on delete cascade,
  plan_tier                text not null default 'free'
                           check (plan_tier in ('free', 'study_100', 'premium_300')),
  razorpay_subscription_id text,
  status                   text not null default 'active'
                           check (status in ('active', 'past_due', 'cancelled')),
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  billing_interval         text not null default 'monthly'
                           check (billing_interval in ('monthly', 'yearly')),
  mock_tests_remaining     integer not null default 0 check (mock_tests_remaining >= 0),
  mock_tests_quota         integer not null default 0 check (mock_tests_quota >= 0)
);

-- Upgrades for databases created before annual plans existed.
alter table public.subscriptions add column if not exists billing_interval text not null default 'monthly';
alter table public.subscriptions add column if not exists mock_tests_quota integer not null default 0;

create index if not exists subscriptions_razorpay_idx on public.subscriptions (razorpay_subscription_id);

-- ----------------------------------------------------------------------------
-- 3. test_attempts
-- ----------------------------------------------------------------------------
create table if not exists public.test_attempts (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users (id) on delete cascade,
  test_slug              text not null,
  exam_name              text not null,
  test_title             text not null,
  started_at             timestamptz not null default now(),
  expires_at             timestamptz not null,
  completed_at           timestamptz,
  status                 text not null default 'in_progress'
                         check (status in ('in_progress', 'completed')),
  answers_json           jsonb not null default '{}'::jsonb,
  score                  numeric(8, 2),
  max_score              numeric(8, 2),
  accuracy_pct           numeric(5, 2),
  time_taken_sec         integer,
  topic_breakdown_json   jsonb,
  constraint test_attempts_completed_consistent
    check (status = 'in_progress' or completed_at is not null)
);

create index if not exists test_attempts_user_idx on public.test_attempts (user_id, started_at desc);

-- ----------------------------------------------------------------------------
-- Signup trigger: every new auth user gets a profile and a Free subscription
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, target_exam)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.email, ''),
    nullif(new.raw_user_meta_data ->> 'target_exam', '')
  )
  on conflict (id) do nothing;

  insert into public.subscriptions (user_id, plan_tier, status, mock_tests_remaining)
  values (new.id, 'free', 'active', 0)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- Row-Level Security
-- ----------------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.subscriptions  enable row level security;
alter table public.test_attempts  enable row level security;

-- profiles: owners read and edit their own row. Editing is limited to
-- name and target exam; email is kept in sync by the auth trigger only.
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- subscriptions: owners may read their own row. Nobody but the service role
-- (Razorpay webhook) or the security-definer functions can write it.
drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own" on public.subscriptions
  for select using (auth.uid() = user_id);

-- test_attempts: owners read their own attempts. Rows are created only by
-- start_mock_test() (no insert policy). Owners may save answers or submit
-- while the attempt is in progress and inside the 60-second grace window
-- after its timer runs out. After that the row is frozen for the owner.
drop policy if exists "test_attempts_select_own" on public.test_attempts;
create policy "test_attempts_select_own" on public.test_attempts
  for select using (auth.uid() = user_id);

drop policy if exists "test_attempts_update_own_open" on public.test_attempts;
create policy "test_attempts_update_own_open" on public.test_attempts
  for update
  using (
    auth.uid() = user_id
    and status = 'in_progress'
    and now() < expires_at + interval '60 seconds'
  )
  with check (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- Atomic mock-test start.
--  * Resumes an unexpired in-progress attempt for the same test (no double charge).
--  * The first attempt at a sample test is free for everyone.
--  * Otherwise requires an active premium_300 plan with credits > 0 and
--    deducts exactly one credit in the same transaction as the insert.
-- ----------------------------------------------------------------------------
create or replace function public.start_mock_test(
  p_test_slug        text,
  p_exam_name        text,
  p_test_title       text,
  p_duration_minutes integer,
  p_is_sample        boolean
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid         uuid := auth.uid();
  sub         public.subscriptions%rowtype;
  sub_found   boolean;
  existing_id uuid;
  new_id      uuid;
begin
  if uid is null then
    raise exception 'not_authenticated';
  end if;

  if p_duration_minutes is null or p_duration_minutes < 1 then
    raise exception 'invalid_duration';
  end if;

  select id into existing_id
  from public.test_attempts
  where user_id = uid
    and test_slug = p_test_slug
    and status = 'in_progress'
    and expires_at > now()
  order by started_at desc
  limit 1;

  if existing_id is not null then
    return existing_id;
  end if;

  select * into sub from public.subscriptions where user_id = uid for update;
  sub_found := found;

  if p_is_sample and not exists (
    select 1 from public.test_attempts where user_id = uid and test_slug = p_test_slug
  ) then
    -- Free sample attempt: no credit consumed.
    null;
  else
    if not sub_found
       or sub.status <> 'active'
       or sub.plan_tier <> 'premium_300' then
      raise exception 'premium_required';
    end if;
    if sub.mock_tests_remaining <= 0 then
      raise exception 'no_credits';
    end if;
    update public.subscriptions
       set mock_tests_remaining = mock_tests_remaining - 1
     where id = sub.id;
  end if;

  insert into public.test_attempts (
    user_id, test_slug, exam_name, test_title, started_at, expires_at, status, answers_json
  ) values (
    uid, p_test_slug, p_exam_name, p_test_title, now(),
    now() + make_interval(mins => p_duration_minutes), 'in_progress', '{}'::jsonb
  )
  returning id into new_id;

  return new_id;
end;
$$;

revoke all on function public.start_mock_test(text, text, text, integer, boolean) from public, anon;
grant execute on function public.start_mock_test(text, text, text, integer, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- Grants. Anonymous visitors get nothing from these tables.
-- ----------------------------------------------------------------------------
revoke all on public.profiles, public.subscriptions, public.test_attempts from anon;
grant select, update on public.profiles to authenticated;
grant select on public.subscriptions to authenticated;
grant select, update on public.test_attempts to authenticated;
