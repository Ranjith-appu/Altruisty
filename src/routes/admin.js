const express = require('express');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const supabase = require('../supabaseClient');
const { requireAuth, requireRole } = require('../middleware/auth');
const { generatePasskey } = require('../utils/passkey');
const { toCsv } = require('../utils/csv');

const router = express.Router();

/* ============================================================
   POST /admin/create-user — admin-only. Creates staff or admin accounts.
   (Interns self-signup via POST /auth/signup instead.)

   STAFF accounts: no password is set here — a one-time passkey is
   generated instead. The new hire logs in once with
   POST /auth/login-passkey, then sets their own permanent password from
   inside the dashboard. The plaintext passkey is returned ONLY in this
   response — it's hashed before storage and can never be retrieved
   again after this call.

   ADMIN accounts: passkey login is NOT available for admins. The
   creating admin sets a real password directly, and the new admin logs
   in immediately with POST /auth/login like any password account.
============================================================ */
const createUserSchema = z
  .object({
    name: z.string().min(1),
    email: z.string().email(),
    role: z.enum(['staff', 'admin']),
    title: z.string().optional(),
    password: z.string().min(8).optional(),
  })
  .refine((data) => data.role !== 'admin' || (data.password && data.password.length >= 8), {
    message: 'Admin accounts require a password of at least 8 characters — passkey login is staff-only.',
  });

router.post('/create-user', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.errors?.[0]?.message || 'Invalid input', details: parsed.error.flatten() });
  }
  const { name, email, role, title, password } = parsed.data;

  const { data: existing } = await supabase.from('users').select('id').eq('email', email).maybeSingle();
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }

  let insertData;
  let passkey = null;

  if (role === 'admin') {
    const passwordHash = await bcrypt.hash(password, 12);
    insertData = { name, email, role, password_hash: passwordHash, has_password: true, passkey_hash: null };
  } else {
    passkey = generatePasskey();
    const passkeyHash = await bcrypt.hash(passkey, 12);
    insertData = { name, email, role, password_hash: null, passkey_hash: passkeyHash, has_password: false };
  }

  const { data: user, error } = await supabase
    .from('users')
    .insert(insertData)
    .select('id, name, email, role')
    .single();
  if (error) return res.status(500).json({ error: `Could not create account: ${error.message}` });

  if (role === 'staff') {
    await supabase.from('staff_profiles').insert({ user_id: user.id, title });
  }

  res.status(201).json(passkey ? { ...user, passkey } : { ...user });
});

/* GET /admin/staff — every staff account with quick activity stats and assigned batches */
router.get('/staff', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: staff, error } = await supabase
    .from('users')
    .select('id, name, email, staff_profiles(title)')
    .eq('role', 'staff');

  if (error) return res.status(500).json({ error: 'Could not load staff directory' });

  const results = await Promise.all(
    staff.map(async (s) => {
      const [{ count: attendanceCount }, { count: workdoneCount }, { data: assignments }] = await Promise.all([
        supabase.from('attendance').select('*', { count: 'exact', head: true }).eq('user_id', s.id),
        supabase.from('workdone_entries').select('*', { count: 'exact', head: true }).eq('user_id', s.id),
        supabase.from('batch_staff_assignments').select('batches(batch_code)').eq('staff_user_id', s.id),
      ]);
      return {
        id: s.id,
        name: s.name,
        email: s.email,
        title: s.staff_profiles?.[0]?.title || null,
        daysLogged: attendanceCount || 0,
        workdoneEntries: workdoneCount || 0,
        assignedBatches: (assignments || []).map((a) => a.batches.batch_code),
      };
    })
  );

  res.json(results);
});

/* GET /admin/workflow — company-wide pipeline snapshot */
router.get('/workflow', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: internProfiles, error } = await supabase
    .from('intern_profiles')
    .select('user_id, duration_days, users(name), batches(batch_code)');

  if (error) return res.status(500).json({ error: 'Could not load workflow data' });

  const { count: staffCount } = await supabase
    .from('users')
    .select('*', { count: 'exact', head: true })
    .eq('role', 'staff');
  const { count: batchCount } = await supabase
    .from('batches')
    .select('*', { count: 'exact', head: true });

  const stages = {
    'Stage 1 — Training': [],
    'Stage 2 — Internship': [],
    'Stage 3 — Certification Ready': [],
  };
  let completed = 0;

  for (const p of internProfiles) {
    const { count: daysPresent } = await supabase
      .from('attendance')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', p.user_id);

    const ratio = (daysPresent || 0) / (p.duration_days || 1);
    const entry = {
      userId: p.user_id,
      name: p.users.name,
      batch: p.batches.batch_code,
      daysPresent: daysPresent || 0,
    };

    if (ratio >= 1) {
      stages['Stage 3 — Certification Ready'].push(entry);
      completed++;
    } else if (ratio >= 1 / 3) {
      stages['Stage 2 — Internship'].push(entry);
    } else {
      stages['Stage 1 — Training'].push(entry);
    }
  }

  res.json({
    totalInterns: internProfiles.length,
    totalStaff: staffCount || 0,
    totalBatches: batchCount || 0,
    completed,
    stages,
  });
});

/* ============================================================
   GET /admin/attendance — combined staff + intern attendance monitor.
   Replaces the old admin self-check-in view — admin doesn't mark their
   own attendance from this panel anymore, they monitor everyone else's.
============================================================ */
router.get('/attendance', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: rows, error } = await supabase
    .from('attendance')
    .select('user_id, date, check_in_time, distance_m, check_out_time, check_out_distance_m, users(name, email, role)')
    .order('date', { ascending: false })
    .order('check_in_time', { ascending: false })
    .limit(300);

  if (error) return res.status(500).json({ error: `Could not load attendance: ${error.message}` });

  const todayStr = new Date().toISOString().slice(0, 10);
  const presentTodayIds = new Set(rows.filter((r) => r.date === todayStr).map((r) => r.user_id));

  const [{ count: totalStaff }, { count: totalInterns }] = await Promise.all([
    supabase.from('users').select('*', { count: 'exact', head: true }).eq('role', 'staff'),
    supabase.from('users').select('*', { count: 'exact', head: true }).eq('role', 'intern'),
  ]);

  res.json({
    presentToday: presentTodayIds.size,
    totalStaff: totalStaff || 0,
    totalInterns: totalInterns || 0,
    records: rows.map((r) => ({
      userId: r.user_id,
      name: r.users?.name || 'Unknown',
      email: r.users?.email || '',
      role: r.users?.role || 'unknown',
      date: r.date,
      checkInTime: r.check_in_time,
      distanceM: r.distance_m,
      checkOutTime: r.check_out_time,
      checkOutDistanceM: r.check_out_distance_m,
    })),
  });
});

/* ============================================================
   PATCH /admin/batches/:id/timing — set a batch's session window,
   e.g. ALT260701, 10:30 AM – 12:00 PM.
============================================================ */
const timingSchema = z.object({
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format'),
});

router.patch('/batches/:id/timing', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = timingSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const { error } = await supabase
    .from('batches')
    .update({ start_time: parsed.data.startTime, end_time: parsed.data.endTime })
    .eq('id', req.params.id);

  if (error) return res.status(500).json({ error: `Could not save timing: ${error.message}` });
  res.json({ ok: true });
});

/* ============================================================
   STAFF ↔ BATCH ASSIGNMENT — admin fixes which staff are responsible
   for a given batch.
============================================================ */
const assignStaffSchema = z.object({
  staffUserId: z.string().uuid(),
});

router.post('/batches/:id/assign-staff', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = assignStaffSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input' });
  }

  const { data: staffUser } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', parsed.data.staffUserId)
    .maybeSingle();
  if (!staffUser || staffUser.role !== 'staff') {
    return res.status(404).json({ error: 'That account is not a staff member' });
  }

  const { error } = await supabase
    .from('batch_staff_assignments')
    .upsert(
      { batch_id: req.params.id, staff_user_id: parsed.data.staffUserId },
      { onConflict: 'batch_id,staff_user_id', ignoreDuplicates: true }
    );

  if (error) return res.status(500).json({ error: `Could not assign staff: ${error.message}` });
  res.status(201).json({ ok: true });
});

router.delete('/batches/:id/assign-staff/:staffUserId', requireAuth, requireRole('admin'), async (req, res) => {
  const { error } = await supabase
    .from('batch_staff_assignments')
    .delete()
    .eq('batch_id', req.params.id)
    .eq('staff_user_id', req.params.staffUserId);

  if (error) return res.status(500).json({ error: `Could not remove assignment: ${error.message}` });
  res.json({ ok: true });
});

/* ============================================================
   CSV EXPORTS — interns and staff, downloaded separately.
============================================================ */
router.get('/export/interns.csv', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: profiles, error } = await supabase
    .from('intern_profiles')
    .select('user_id, college, department, duration_days, start_date, users(name, email), batches(batch_code)');

  if (error) return res.status(500).json({ error: `Could not export interns: ${error.message}` });

  const rows = await Promise.all(
    profiles.map(async (p) => {
      const [{ count: daysPresent }, { count: workdoneCount }] = await Promise.all([
        supabase.from('attendance').select('*', { count: 'exact', head: true }).eq('user_id', p.user_id),
        supabase.from('workdone_entries').select('*', { count: 'exact', head: true }).eq('user_id', p.user_id),
      ]);
      return {
        name: p.users.name,
        email: p.users.email,
        college: p.college,
        department: p.department,
        batchCode: p.batches.batch_code,
        durationDays: p.duration_days,
        startDate: p.start_date,
        daysPresent: daysPresent || 0,
        workdoneEntries: workdoneCount || 0,
      };
    })
  );

  const csv = toCsv(rows, [
    { label: 'Name', get: (r) => r.name },
    { label: 'Email', get: (r) => r.email },
    { label: 'College', get: (r) => r.college },
    { label: 'Department', get: (r) => r.department },
    { label: 'Batch', get: (r) => r.batchCode },
    { label: 'Duration (days)', get: (r) => r.durationDays },
    { label: 'Start Date', get: (r) => r.startDate },
    { label: 'Days Present', get: (r) => r.daysPresent },
    { label: 'Workdone Entries', get: (r) => r.workdoneEntries },
  ]);

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="interns.csv"');
  res.send(csv);
});

router.get('/export/staff.csv', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: staff, error } = await supabase
    .from('users')
    .select('id, name, email, staff_profiles(title)')
    .eq('role', 'staff');

  if (error) return res.status(500).json({ error: `Could not export staff: ${error.message}` });

  const rows = await Promise.all(
    staff.map(async (s) => {
      const [{ count: daysLogged }, { count: workdoneCount }, { data: assignments }] = await Promise.all([
        supabase.from('attendance').select('*', { count: 'exact', head: true }).eq('user_id', s.id),
        supabase.from('workdone_entries').select('*', { count: 'exact', head: true }).eq('user_id', s.id),
        supabase.from('batch_staff_assignments').select('batches(batch_code)').eq('staff_user_id', s.id),
      ]);
      return {
        name: s.name,
        email: s.email,
        title: s.staff_profiles?.[0]?.title || '',
        daysLogged: daysLogged || 0,
        workdoneEntries: workdoneCount || 0,
        assignedBatches: (assignments || []).map((a) => a.batches.batch_code).join('; '),
      };
    })
  );

  const csv = toCsv(rows, [
    { label: 'Name', get: (r) => r.name },
    { label: 'Email', get: (r) => r.email },
    { label: 'Title', get: (r) => r.title },
    { label: 'Days Logged', get: (r) => r.daysLogged },
    { label: 'Workdone Entries', get: (r) => r.workdoneEntries },
    { label: 'Assigned Batches', get: (r) => r.assignedBatches },
  ]);

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="staff.csv"');
  res.send(csv);
});

/* ============================================================
   GET /admin/reports/daily-roster?date=YYYY-MM-DD
   Full roster (everyone, not just who checked in) for a given date —
   the raw data behind the "daily register" document the frontend builds.
   Defaults to today if no date is given.
============================================================ */
router.get('/reports/daily-roster', requireAuth, requireRole('admin'), async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);

  const { data: people, error: peopleErr } = await supabase
    .from('users')
    .select('id, name, email, role, intern_profiles(batches(batch_code))')
    .in('role', ['staff', 'intern']);

  if (peopleErr) return res.status(500).json({ error: `Could not load roster: ${peopleErr.message}` });

  const { data: attendanceToday, error: attErr } = await supabase
    .from('attendance')
    .select('user_id, check_in_time, distance_m')
    .eq('date', date);

  if (attErr) return res.status(500).json({ error: `Could not load attendance: ${attErr.message}` });

  const attByUser = new Map(attendanceToday.map((a) => [a.user_id, a]));

  const roster = people
    .map((p) => {
      const att = attByUser.get(p.id);
      return {
        userId: p.id,
        name: p.name,
        email: p.email,
        role: p.role,
        batchCode: p.intern_profiles?.batches?.batch_code || null,
        present: !!att,
        checkInTime: att ? att.check_in_time : null,
        distanceM: att ? att.distance_m : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({ date, roster });
});

module.exports = router;
