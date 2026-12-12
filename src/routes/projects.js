const express = require('express');
const { z } = require('zod');
const supabase = require('../supabaseClient');
const { requireAuth, requireRole, requireSelfOrRole } = require('../middleware/auth');

const router = express.Router();

/* ============================================================
   POST /projects — intern submits (or updates) their final project.
   One submission per intern — resubmitting overwrites the previous one
   and resets status back to 'submitted' so staff sees it needs another look.
============================================================ */
const submitSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  githubUrl: z.string().url().optional().or(z.literal('')),
  liveUrl: z.string().url().optional().or(z.literal('')),
  techStack: z.string().optional(),
});

router.post('/', requireAuth, requireRole('intern'), async (req, res) => {
  const parsed = submitSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const { title, description, githubUrl, liveUrl, techStack } = parsed.data;

  const { data: submission, error } = await supabase
    .from('project_submissions')
    .upsert(
      {
        intern_user_id: req.user.id,
        title,
        description,
        github_url: githubUrl || null,
        live_url: liveUrl || null,
        tech_stack: techStack || null,
        status: 'submitted',
        staff_feedback: null,
        reviewed_by: null,
        reviewed_at: null,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'intern_user_id' }
    )
    .select('*')
    .single();

  if (error) return res.status(500).json({ error: `Could not save project: ${error.message}` });
  res.status(201).json(submission);
});

/* GET /projects/me */
router.get('/me', requireAuth, async (req, res) => {
  const { data: submission } = await supabase
    .from('project_submissions')
    .select('*')
    .eq('intern_user_id', req.user.id)
    .maybeSingle();

  if (!submission) return res.status(404).json({ error: 'No project submitted yet' });
  res.json(submission);
});

/* GET /projects/:internUserId — self, or staff/admin reviewing someone else */
router.get('/:internUserId', requireAuth, requireSelfOrRole('internUserId', 'staff', 'admin'), async (req, res) => {
  const { data: submission } = await supabase
    .from('project_submissions')
    .select('*, reviewer:reviewed_by(name)')
    .eq('intern_user_id', req.params.internUserId)
    .maybeSingle();

  if (!submission) return res.status(404).json({ error: 'No project submitted yet' });
  res.json(submission);
});

/* ============================================================
   PATCH /projects/:internUserId/review — staff/admin corrects and
   overviews an intern's submitted project: sets a status and feedback.
============================================================ */
const reviewSchema = z.object({
  status: z.enum(['submitted', 'needs_revision', 'approved']),
  feedback: z.string().optional(),
});

router.patch('/:internUserId/review', requireAuth, requireRole('staff', 'admin'), async (req, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const { data: submission, error } = await supabase
    .from('project_submissions')
    .update({
      status: parsed.data.status,
      staff_feedback: parsed.data.feedback || null,
      reviewed_by: req.user.id,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('intern_user_id', req.params.internUserId)
    .select('*')
    .single();

  if (error) return res.status(500).json({ error: `Could not save review: ${error.message}` });
  if (!submission) return res.status(404).json({ error: 'No project submitted yet for this intern' });

  res.json(submission);
});

module.exports = router;
