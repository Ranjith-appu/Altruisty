const express = require('express');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const config = require('../config');
const supabase = require('../supabaseClient');
const { signAccessToken, signRefreshToken, verifyRefreshToken } = require('../utils/tokens');
const { batchPrefix, batchCodeFromSequence } = require('../utils/batchCode');
const { generateReferralCode } = require('../utils/referralCode');
const { hasAvailableUserSlot, touchActiveUser, releaseActiveUser } = require('../middleware/capacity');

function rejectIfAtCapacity(res, userId) {
  const allowed = userId ? touchActiveUser(userId) : hasAvailableUserSlot();
  if (!allowed) {
    res.status(503).json({
      error: `Simultaneous user limit reached (${config.limits.maxSimultaneousUsers} active users). Please try again later.`,
    });
    return true;
  }
  return false;
}

const router = express.Router();

/* ============================================================
   POST /auth/signup — INTERN self-signup only.
   Staff/admin accounts are created by an admin via /admin/create-user.

   Two ways to sign up now:
     - TEAM LEADER: no referral code provided. Must provide `teamSize`
       (total interns who will be in this batch, leader included). A new
       batch is created with a referral code returned in the response —
       give that to the rest of the team.
     - TEAM MEMBER: provide `referralCode` instead of `teamSize`. Joins
       the leader's existing batch, as long as it hasn't already reached
       the team size the leader specified.
============================================================ */
const internSignupSchema = z
  .object({
    name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(8),
    college: z.string().min(1),
    department: z.string().min(1),
    durationDays: z.number().int().min(1).max(config.limits.maxDurationDays),
    startDate: z.string(), // ISO date, e.g. "2026-07-10"
    teamSize: z.number().int().min(1).max(config.limits.maxTeamSize).optional(),
    referralCode: z.string().min(1).optional(),
  })
  .refine((data) => data.teamSize || data.referralCode, {
    message: 'Provide either teamSize (if you are the team leader) or referralCode (if you are joining a team).',
  });

/**
 * Team leader path — always creates a brand new batch (never reuses one),
 * with a unique referral code and the team size the leader specified.
 */
async function createBatchForLeader(startDate, teamSize, leaderUserId) {
  const prefix = batchPrefix(startDate);

  const { count, error: countErr } = await supabase
    .from('batches')
    .select('id', { count: 'exact', head: true })
    .like('batch_code', `${prefix}%`);

  if (countErr) {
    return { error: `Could not generate batch code: ${countErr.message}` };
  }

  const batchCode = batchCodeFromSequence(startDate, (count || 0) + 1);
  const referralCode = generateReferralCode();

  const { data: batch, error: insertErr } = await supabase
    .from('batches')
    .insert({ batch_code: batchCode, referral_code: referralCode, team_size: teamSize, created_by: leaderUserId })
    .select('id, batch_code, referral_code, team_size')
    .single();

  if (insertErr) {
    return { error: `Could not create batch: ${insertErr.message}` };
  }
  return { batch };
}

/**
 * Team member path — finds the batch for a referral code and checks it
 * hasn't already reached capacity.
 */
async function joinBatchByReferralCode(referralCode) {
  const { data: batch, error: findErr } = await supabase
    .from('batches')
    .select('id, batch_code, referral_code, team_size')
    .eq('referral_code', referralCode)
    .maybeSingle();

  if (findErr) {
    return { error: `Could not look up referral code: ${findErr.message}` };
  }
  if (!batch) {
    return { error: 'That referral code doesn\'t match any team. Double-check it with your team leader.' };
  }

  const { count, error: countErr } = await supabase
    .from('intern_profiles')
    .select('user_id', { count: 'exact', head: true })
    .eq('batch_id', batch.id);

  if (countErr) {
    return { error: `Could not check team capacity: ${countErr.message}` };
  }
  if ((count || 0) >= batch.team_size) {
    return { error: `This referral code has already reached its limit of ${batch.team_size} member${batch.team_size === 1 ? '' : 's'}.` };
  }

  return { batch };
}

router.post('/signup', async (req, res) => {
  const parsed = internSignupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const { name, email, password, college, department, durationDays, startDate, teamSize, referralCode } =
    parsed.data;

  const { data: existing } = await supabase
    .from('users')
    .select('id')
    .eq('email', email)
    .maybeSingle();
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }

  // If joining via referral code, validate BEFORE creating the account —
  // no point creating a user row for a signup that's going to fail anyway.
  if (referralCode) {
    const check = await joinBatchByReferralCode(referralCode);
    if (check.error) {
      return res.status(400).json({ error: check.error });
    }
  }

  if (rejectIfAtCapacity(res)) return;

  const passwordHash = await bcrypt.hash(password, 12);

  const { data: user, error: userErr } = await supabase
    .from('users')
    .insert({ name, email, password_hash: passwordHash, role: 'intern' })
    .select('id, name, email, role')
    .single();
  if (userErr) {
    return res.status(500).json({ error: `Could not create account: ${userErr.message}` });
  }

  // Resolve the batch — team leader creates one, team member joins one.
  // Re-check referral capacity here too (closes the race where two people
  // both start signing up with the last open slot at the same moment).
  let batch, isLeader;
  if (teamSize) {
    const result = await createBatchForLeader(startDate, teamSize, user.id);
    if (result.error) {
      await supabase.from('users').delete().eq('id', user.id); // roll back the orphaned user row
      return res.status(500).json({ error: result.error });
    }
    batch = result.batch;
    isLeader = true;
  } else {
    const result = await joinBatchByReferralCode(referralCode);
    if (result.error) {
      await supabase.from('users').delete().eq('id', user.id);
      return res.status(400).json({ error: result.error });
    }
    batch = result.batch;
    isLeader = false;
  }

  const { error: profileErr } = await supabase.from('intern_profiles').insert({
    user_id: user.id,
    college,
    department,
    batch_id: batch.id,
    duration_days: durationDays,
    start_date: startDate,
  });
  if (profileErr) {
    await supabase.from('users').delete().eq('id', user.id);
    return res.status(500).json({ error: `Could not create intern profile: ${profileErr.message}` });
  }

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  touchActiveUser(user.id);

  res.status(201).json({
    user,
    batchCode: batch.batch_code,
    // Only returned for the team leader — that's the code they share with
    // the rest of the team. Members who joined via a code already have it.
    referralCode: isLeader ? batch.referral_code : undefined,
    teamSize: batch.team_size,
    accessToken,
    refreshToken,
  });
});

/* ============================================================
   POST /auth/login
============================================================ */
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  const { email, password } = parsed.data;

  const { data: user } = await supabase
    .from('users')
    .select('id, email, password_hash, has_password, role, name')
    .eq('email', email)
    .maybeSingle();

  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (!user.has_password) {
    return res.status(401).json({ error: 'This account hasn\'t set a password yet — use the passkey your admin gave you instead.' });
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (rejectIfAtCapacity(res, user.id)) return;

  await supabase.from('users').update({ last_login_at: new Date().toISOString() }).eq('id', user.id);

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);

  res.json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    accessToken,
    refreshToken,
  });
});

/* ============================================================
   POST /auth/login-passkey — first-time login for STAFF accounts an
   admin created (see routes/admin.js). Works exactly once the account
   has a real password set — after that, use POST /auth/login instead.
   Admin accounts never use this — they're created with a real password
   directly and log in via POST /auth/login from the start.
============================================================ */
const passkeyLoginSchema = z.object({
  email: z.string().email(),
  passkey: z.string().min(1),
});

router.post('/login-passkey', async (req, res) => {
  const parsed = passkeyLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  const { email, passkey } = parsed.data;

  const { data: user } = await supabase
    .from('users')
    .select('id, email, passkey_hash, has_password, role, name')
    .eq('email', email)
    .maybeSingle();

  if (!user || !user.passkey_hash || user.role === 'admin') {
    return res.status(401).json({ error: 'Invalid email or passkey' });
  }

  const valid = await bcrypt.compare(passkey, user.passkey_hash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid email or passkey' });
  }

  if (rejectIfAtCapacity(res, user.id)) return;

  await supabase.from('users').update({ last_login_at: new Date().toISOString() }).eq('id', user.id);

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);

  res.json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    hasPassword: user.has_password,
    accessToken,
    refreshToken,
  });
});

/* ============================================================
   POST /auth/refresh
============================================================ */
router.post('/refresh', async (req, res) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken) {
    return res.status(401).json({ error: 'No refresh token provided' });
  }
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired refresh token' });
  }

  const { data: user } = await supabase
    .from('users')
    .select('id, email, role, name')
    .eq('id', payload.sub)
    .maybeSingle();
  if (!user) {
    return res.status(401).json({ error: 'User no longer exists' });
  }

  if (rejectIfAtCapacity(res, user.id)) return;

  const accessToken = signAccessToken(user);
  const newRefreshToken = signRefreshToken(user);

  res.json({ accessToken, refreshToken: newRefreshToken });
});

/* ============================================================
   POST /auth/logout
   Nothing to invalidate server-side with this simple JWT scheme —
   the frontend just discards its stored tokens. Kept as a named
   endpoint for a predictable frontend integration point.
============================================================ */
const { requireAuth } = require('../middleware/auth');

router.post('/logout', requireAuth, (req, res) => {
  releaseActiveUser(req.user.id);
  res.json({ ok: true });
});

module.exports = router;
