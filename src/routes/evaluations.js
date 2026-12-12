const express = require('express');
const { z } = require('zod');
const supabase = require('../supabaseClient');
const { requireAuth, requireRole, requireSelfOrRole } = require('../middleware/auth');

const router = express.Router();

const ratingEnum = z.enum(['needs_improvement', 'satisfactory', 'good', 'excellent']);

const evalSchema = z.object({
  ratings: z.record(z.string(), ratingEnum),
  overall: ratingEnum,
  comments: z.string().optional(),
});

/* POST /evaluations/:internUserId — staff/admin only, create or update */
router.post('/:internUserId', requireAuth, requireRole('staff', 'admin'), async (req, res) => {
  const parsed = evalSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const { data: intern } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', req.params.internUserId)
    .maybeSingle();
  if (!intern || intern.role !== 'intern') {
    return res.status(404).json({ error: 'Intern not found' });
  }

  const { data: evaluation, error } = await supabase
    .from('evaluations')
    .upsert(
      {
        intern_user_id: req.params.internUserId,
        supervisor_user_id: req.user.id,
        ratings: parsed.data.ratings,
        overall: parsed.data.overall,
        comments: parsed.data.comments,
        submitted: true,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'intern_user_id' }
    )
    .select('*')
    .single();

  if (error) return res.status(500).json({ error: 'Could not save evaluation' });
  res.status(201).json(evaluation);
});

/* GET /evaluations/:internUserId — intern (own only) or staff/admin */
router.get(
  '/:internUserId',
  requireAuth,
  requireSelfOrRole('internUserId', 'staff', 'admin'),
  async (req, res) => {
    const { data: evaluation } = await supabase
      .from('evaluations')
      .select('*, supervisor:supervisor_user_id(name)')
      .eq('intern_user_id', req.params.internUserId)
      .maybeSingle();

    if (!evaluation || !evaluation.submitted) {
      return res.status(404).json({ error: 'No evaluation submitted yet' });
    }
    res.json(evaluation);
  }
);

module.exports = router;
