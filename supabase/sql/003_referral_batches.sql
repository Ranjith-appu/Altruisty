-- Run this in the Supabase SQL Editor, once, AFTER 001_schema.sql and
-- 002_passkey_auth.sql.
--
-- Changes how batches get formed: instead of everyone starting in the same
-- month auto-joining one shared batch, the FIRST intern to sign up for a
-- team (the "team leader") specifies how many total interns will be in
-- their batch and gets a referral code back. Everyone else joins that same
-- batch by entering the referral code at signup — and the code stops
-- working once the batch reaches the size the leader specified.

alter table batches add column if not exists referral_code text unique;
alter table batches add column if not exists team_size int;

-- created_by already exists from 001_schema.sql and already references
-- users(id) — now actually used to record which intern is the team leader.
