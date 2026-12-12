-- Run this in the Supabase SQL Editor, once, AFTER 001_schema.sql.
-- Adds passkey-based first login for staff/admin accounts an admin creates:
-- admin generates a one-time passkey instead of setting a password, the new
-- hire logs in with that passkey, then sets their own permanent password.

alter table users add column if not exists passkey_hash text;
alter table users add column if not exists has_password boolean not null default true;

-- Existing accounts (interns who signed up normally, or any admin/staff
-- created before this migration) already have a real password — only
-- accounts created after this point via /admin/create-user will start
-- with has_password = false and a passkey_hash set instead.
alter table users alter column password_hash drop not null;
