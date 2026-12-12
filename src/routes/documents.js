const express = require('express');
const { z } = require('zod');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const authorizeSchema = z.object({
  type: z.enum([
    'project_report',
    'attendance_report',
    'attendance_sheet',
    'evaluation_sheet',
    'daily_register',
  ]),
});

/**
 * POST /documents/authorize
 * Reserves one slot under the server-wide document generation rate limit
 * before the browser compiles a printable/PDF document.
 */
router.post('/authorize', requireAuth, (req, res) => {
  const parsed = authorizeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid document type' });
  }
  res.json({
    ok: true,
    type: parsed.data.type,
    authorizedAt: new Date().toISOString(),
  });
});

module.exports = router;
