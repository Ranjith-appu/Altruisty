-- Run this in the Supabase SQL Editor, once, AFTER 001/002/003.
-- Adds a session timing window to each batch (e.g. "10:30 AM – 12:00 PM"),
-- which admin sets from the batches view.

alter table batches add column if not exists start_time time;
alter table batches add column if not exists end_time time;
