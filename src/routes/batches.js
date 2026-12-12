const express = require('express');
const supabase = require('../supabaseClient');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

/* GET /batches — every batch, with intern counts, team/referral/timing info, and assigned staff */
router.get('/', requireAuth, requireRole('staff', 'admin'), async (req, res) => {
  const { data: batches, error } = await supabase
    .from('batches')
    .select(
      'id, batch_code, referral_code, team_size, start_time, end_time, created_at, intern_profiles(user_id), batch_staff_assignments(staff_user_id, users(id, name))'
    )
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: 'Could not load batches' });

  res.json(
    batches.map((b) => ({
      id: b.id,
      batchCode: b.batch_code,
      internCount: b.intern_profiles.length,
      teamSize: b.team_size,
      referralCode: b.referral_code,
      startTime: b.start_time,
      endTime: b.end_time,
      createdAt: b.created_at,
      assignedStaff: (b.batch_staff_assignments || []).map((a) => ({ id: a.users.id, name: a.users.name })),
    }))
  );
});

/* GET /batches/:id/interns — interns in a batch, with quick stats */
router.get('/:id/interns', requireAuth, requireRole('staff', 'admin'), async (req, res) => {
  const { data: profiles, error } = await supabase
    .from('intern_profiles')
    .select('user_id, college, department, duration_days, start_date, users(name, email)')
    .eq('batch_id', req.params.id);

  if (error) return res.status(500).json({ error: 'Could not load batch interns' });

  const results = await Promise.all(
    profiles.map(async (p) => {
      const [{ count: attendanceCount }, { count: workdoneCount }, { data: project }] = await Promise.all([
        supabase.from('attendance').select('*', { count: 'exact', head: true }).eq('user_id', p.user_id),
        supabase.from('workdone_entries').select('*', { count: 'exact', head: true }).eq('user_id', p.user_id),
        supabase.from('project_submissions').select('status').eq('intern_user_id', p.user_id).maybeSingle(),
      ]);
      return {
        userId: p.user_id,
        name: p.users.name,
        email: p.users.email,
        college: p.college,
        department: p.department,
        durationDays: p.duration_days,
        startDate: p.start_date,
        daysPresent: attendanceCount || 0,
        workdoneEntries: workdoneCount || 0,
        projectStatus: project ? project.status : null,
      };
    })
  );

  res.json(results);
});

module.exports = router;
