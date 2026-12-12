/**
 * Seeds a first admin account so you're not locked out of
 * POST /admin/create-user (which itself requires an existing admin).
 *
 * Run with: npm run seed
 * (Requires SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD set in .env)
 */
require('dotenv').config();
const bcrypt = require('bcrypt');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME || 'Admin';

  if (!email || !password) {
    console.log('No SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD set in .env — nothing to seed.');
    return;
  }

  const { data: existing } = await supabase.from('users').select('id').eq('email', email).maybeSingle();
  if (existing) {
    console.log('– Admin account already exists, skipping');
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const { error } = await supabase
    .from('users')
    .insert({ name, email, password_hash: passwordHash, role: 'admin' });

  if (error) {
    console.error('✗ Failed to seed admin:', error.message);
    return;
  }

  console.log(`✓ Seeded first admin account: ${email}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
