const jwt = require('jsonwebtoken');
const config = require('../config');
const { touchActiveUser } = require('./capacity');

/**
 * Verifies the access token sent as `Authorization: Bearer <token>`.
 * Since we're back to signing our own tokens (not Supabase Auth), the
 * role/email are already inside the token payload — no extra database
 * lookup needed on every request.
 */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  try {
    const payload = jwt.verify(token, config.jwt.accessSecret);
    if (!touchActiveUser(payload.sub)) {
      return res.status(503).json({
        error: `Simultaneous user limit reached (${config.limits.maxSimultaneousUsers} active users). Please try again later.`,
      });
    }
    req.user = { id: payload.sub, role: payload.role, email: payload.email };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Not authorized for this resource' });
    }
    next();
  };
}

function requireSelfOrRole(paramName, ...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    const targetId = req.params[paramName];
    if (req.user.id === targetId || roles.includes(req.user.role)) {
      return next();
    }
    return res.status(403).json({ error: 'Not authorized for this resource' });
  };
}

module.exports = { requireAuth, requireRole, requireSelfOrRole };
