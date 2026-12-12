-- Run this in the Supabase SQL Editor, once, AFTER 001–006.
-- Adds a checkout timestamp alongside the existing check-in — interns and
-- staff can now mark when they leave, not just when they arrive.

alter table attendance add column if not exists check_out_time timestamptz;
alter table attendance add column if not exists check_out_lat double precision;
alter table attendance add column if not exists check_out_lng double precision;
alter table attendance add column if not exists check_out_distance_m int;
