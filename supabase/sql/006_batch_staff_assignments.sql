-- Run this in the Supabase SQL Editor, once, AFTER 001–005.
-- Lets admin assign one or more staff as responsible for a batch.
-- Many-to-many: a batch can have multiple staff, a staff member can be
-- assigned to multiple batches.

create table batch_staff_assignments (
  batch_id uuid not null references batches(id) on delete cascade,
  staff_user_id uuid not null references users(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  primary key (batch_id, staff_user_id)
);

alter table batch_staff_assignments enable row level security;
-- No policies — same pattern as every other table here, access goes
-- through the Express backend's service_role key.
