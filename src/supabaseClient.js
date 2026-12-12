const { createClient } = require('@supabase/supabase-js');
const config = require('./config');

// This client uses the service_role key, which bypasses Row Level Security.
// It talks to Supabase over its REST API (HTTPS, port 443) — there is no
// direct Postgres connection anywhere in this backend anymore.
const supabase = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
  auth: { persistSession: false },
});

module.exports = supabase;
