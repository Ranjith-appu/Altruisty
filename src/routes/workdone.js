const express = require('express');
const { z } = require('zod');
const supabase = require('../supabaseClient');
const { requireAuth, requireSelfOrRole } = require('../middleware/auth');

const router = express.Router();

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/* ============================================================
   POST /workdone — only allowed if today's attendance already exists.
============================================================ */
const workdoneSchema = z.object({
  title: z.string().optional(),
  hours: z.number().min(0).max(24).optional(),
  description: z.string().min(1).max(2000),
});

router.post('/', requireAuth, async (req, res) => {
  const parsed = workdoneSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const today = todayStr();
  const { data: attendanceToday } = await supabase
    .from('attendance')
    .select('id')
    .eq('user_id', req.user.id)
    .eq('date', today)
    .maybeSingle();

  if (!attendanceToday) {
    return res.status(403).json({ error: 'Mark attendance before logging workdone for today' });
  }

  const { data: entry, error } = await supabase
    .from('workdone_entries')
    .insert({
      user_id: req.user.id,
      date: today,
      title: parsed.data.title,
      hours: parsed.data.hours,
      description: parsed.data.description,
    })
    .select('*')
    .single();

  if (error) return res.status(500).json({ error: 'Could not save workdone entry' });
  res.status(201).json(entry);
});

/* GET /workdone/me */
router.get('/me', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('workdone_entries')
    .select('*')
    .eq('user_id', req.user.id)
    .order('date', { ascending: false });
  if (error) return res.status(500).json({ error: 'Could not load workdone entries' });
  res.json(data);
});

/* GET /workdone/:userId — self, or staff/admin */
router.get('/:userId', requireAuth, requireSelfOrRole('userId', 'staff', 'admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('workdone_entries')
    .select('*')
    .eq('user_id', req.params.userId)
    .order('date', { ascending: false });
  if (error) return res.status(500).json({ error: 'Could not load workdone entries' });
  res.json(data);
});

module.exports = router;
