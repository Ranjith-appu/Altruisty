-- Altruisty backend schema — run this ONCE in the Supabase Dashboard's
-- SQL Editor (Project → SQL Editor → New query → paste this whole file → Run).
--
-- This replaces `prisma migrate dev` entirely. Since the SQL Editor runs in
-- your browser against Supabase directly, this works even if your network
-- blocks outbound Postgres ports (5432/6543) — it's just a webpage.

create extension if not exists "uuid-ossp";

create type role as enum ('intern', 'staff', 'admin');
create type eval_rating as enum ('needs_improvement', 'satisfactory', 'good', 'excellent');

-- ============================================================
-- Users (our own table — NOT Supabase Auth's auth.users).
-- Passwords are hashed with bcrypt in the Express backend before
-- ever reaching this table.
-- ============================================================
create table users (
  id uuid primary key default uuid_generate_v4(),
  email text unique not null,
  password_hash text not null,
  role role not null,
  name text not null,
  created_at timestamptz default now(),
  last_login_at timestamptz
);

create table batches (
  id uuid primary key default uuid_generate_v4(),
  batch_code text unique not null,
  created_by uuid references users(id),
  created_at timestamptz default now()
);

create table intern_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  college text not null,
  department text not null,
  batch_id uuid not null references batches(id),
  duration_days int not null,
  start_date date not null,
  end_date date
);

create table staff_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  title text
);

create table office_locations (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  lat double precision not null,
  lng double precision not null,
  radius_meters int not null
);

create table attendance (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references users(id) on delete cascade,
  date date not null,
  check_in_time timestamptz default now(),
  lat double precision not null,
  lng double precision not null,
  distance_m int not null,
  office_id uuid not null references office_locations(id),
  unique (user_id, date)
);

create table workdone_entries (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references users(id) on delete cascade,
  date date not null,
  title text,
  hours numeric(4,1),
  description text not null,
  created_at timestamptz default now()
);

create table evaluations (
  id uuid primary key default uuid_generate_v4(),
  intern_user_id uuid not null unique references users(id) on delete cascade,
  supervisor_user_id uuid not null references users(id),
  ratings jsonb not null,
  overall eval_rating not null,
  comments text,
  submitted boolean default false,
  submitted_at timestamptz,
  updated_at timestamptz default now()
);

-- ============================================================
-- Seed the default office location (edit these three values to your
-- real office coordinates before running, or update the row afterward).
-- ============================================================
insert into office_locations (name, lat, lng, radius_meters)
values ('Altruisty HQ', 20.0000, 78.0000, 100);

-- ============================================================
-- Row Level Security: locked down by default. All access goes through
-- the Express backend using the service_role key, which bypasses RLS
-- entirely — that's intentional, since the geofence check, the
-- "attendance before workdone" rule, and role checks are enforced once,
-- in application code, rather than duplicated as SQL policies.
--
-- If you ever want the frontend to query Supabase directly (skipping the
-- backend for simple reads), you'd add specific SELECT policies here.
-- For now, RLS is on with NO policies, meaning the anon/authenticated
-- roles can't read anything — only the backend's service_role key can.
-- ============================================================
alter table users enable row level security;
alter table batches enable row level security;
alter table intern_profiles enable row level security;
alter table staff_profiles enable row level security;
alter table office_locations enable row level security;
alter table attendance enable row level security;
alter table workdone_entries enable row level security;
alter table evaluations enable row level security;
