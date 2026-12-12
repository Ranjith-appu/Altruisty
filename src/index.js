const express = require('express');
const path = require('path');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { limitConcurrentRequests, getCapacitySnapshot } = require('./middleware/capacity');

const authRoutes = require('./routes/auth');
const meRoutes = require('./routes/me');
const attendanceRoutes = require('./routes/attendance');
const workdoneRoutes = require('./routes/workdone');
const batchesRoutes = require('./routes/batches');
const evaluationsRoutes = require('./routes/evaluations');
const adminRoutes = require('./routes/admin');
const projectsRoutes = require('./routes/projects');
const documentsRoutes = require('./routes/documents');

const app = express();

// Same-origin now (frontend + API share one port), but CORS stays on in
// case you ever serve the frontend from somewhere else (e.g. a separate
// static host) — harmless either way.
app.use(cors({ origin: config.frontendOrigin }));
app.use(express.json());
app.use(limitConcurrentRequests);

// Rate limit the endpoints most worth protecting from abuse.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
const checkInLimiter = rateLimit({ windowMs: 60 * 1000, max: 5 });
const documentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: config.limits.maxDocumentsPerMinute,
  keyGenerator: () => 'global',
  message: {
    error: `Document generation limit reached (${config.limits.maxDocumentsPerMinute} per minute). Please wait a moment and try again.`,
  },
});

app.use('/auth/login', authLimiter);
app.use('/auth/login-passkey', authLimiter);
app.use('/auth/signup', authLimiter);
app.use('/attendance/check-in', checkInLimiter);
app.use('/attendance/check-out', checkInLimiter);
app.use('/documents/authorize', documentLimiter);
app.use('/admin/reports/daily-roster', documentLimiter);
app.use('/admin/export', documentLimiter);

app.get('/health', (req, res) => res.json({ ok: true, capacity: getCapacitySnapshot() }));

app.use('/auth', authRoutes);
app.use('/me', meRoutes);
app.use('/attendance', attendanceRoutes);
app.use('/workdone', workdoneRoutes);
app.use('/batches', batchesRoutes);
app.use('/evaluations', evaluationsRoutes);
app.use('/admin', adminRoutes);
app.use('/projects', projectsRoutes);
app.use('/documents', documentsRoutes);

/* ============================================================
   FRONTEND — served as static files from this same server/port.
   Visiting http://localhost:3000/ shows the landing page;
   http://localhost:3000/intern-dashboard.html is the app.
   No separate Live Server, no CORS setup between two origins needed.
============================================================ */
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));
app.get('/', (req, res) => res.sendFile(path.join(publicDir, 'altruisty.html')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(config.port, () => {
  console.log(`Altruisty running at http://localhost:${config.port}`);
  console.log(`  Landing page:      http://localhost:${config.port}/`);
  console.log(`  Intern/Staff/Admin http://localhost:${config.port}/intern-dashboard.html`);
});
