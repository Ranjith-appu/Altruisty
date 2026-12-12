const express = require('express');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const supabase = require('../supabaseClient');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  const { data: user, error } = await supabase
    .from('users')
    .select(
      'id, name, email, role, created_at, has_password, intern_profiles(*, batches(batch_code)), staff_profiles(*)'
    )
    .eq('id', req.user.id)
    .maybeSingle();

  if (error || !user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

/* ============================================================
   POST /me/set-password — for staff/admin accounts that logged in via
   passkey (see /auth/login-passkey). Sets a real password and disables
   the passkey — from then on, the account uses normal /auth/login.
============================================================ */
const setPasswordSchema = z.object({
  password: z.string().min(8),
});

router.post('/set-password', requireAuth, async (req, res) => {
  const parsed = setPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);

  const { error } = await supabase
    .from('users')
    .update({ password_hash: passwordHash, has_password: true, passkey_hash: null })
    .eq('id', req.user.id);

  if (error) return res.status(500).json({ error: `Could not set password: ${error.message}` });
  res.json({ ok: true });
});

module.exports = router;
