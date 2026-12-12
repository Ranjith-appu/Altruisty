-- Run this in the Supabase SQL Editor, once, AFTER 001–004.
-- One final project submission per intern, reviewable by staff/admin.

create type project_status as enum ('submitted', 'needs_revision', 'approved');

create table project_submissions (
  id uuid primary key default uuid_generate_v4(),
  intern_user_id uuid not null unique references users(id) on delete cascade,
  title text not null,
  description text not null,
  github_url text,
  live_url text,
  tech_stack text,
  status project_status not null default 'submitted',
  staff_feedback text,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table project_submissions enable row level security;
-- No policies added — same pattern as every other table here. All access
-- goes through the Express backend's service_role key.
