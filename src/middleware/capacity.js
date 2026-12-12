const config = require('../config');

let inFlightRequests = 0;
const activeUsers = new Map(); // userId -> lastSeenMs

function pruneExpiredUsers(now = Date.now()) {
  const windowMs = config.limits.activeUserWindowMs;
  for (const [userId, lastSeen] of activeUsers.entries()) {
    if (now - lastSeen > windowMs) {
      activeUsers.delete(userId);
    }
  }
}

function hasAvailableUserSlot() {
  pruneExpiredUsers();
  return activeUsers.size < config.limits.maxSimultaneousUsers;
}

/**
 * Checks whether a user can hold an active session slot (up to
 * config.limits.maxSimultaneousUsers within the sliding window).
 * Existing active users refresh their timestamp without taking a new slot.
 */
function touchActiveUser(userId) {
  const now = Date.now();
  pruneExpiredUsers(now);
  if (!activeUsers.has(userId) && activeUsers.size >= config.limits.maxSimultaneousUsers) {
    return false;
  }
  activeUsers.set(userId, now);
  return true;
}

function releaseActiveUser(userId) {
  if (userId) activeUsers.delete(userId);
}

/**
 * Caps total simultaneous in-flight HTTP requests across the server.
 */
function limitConcurrentRequests(req, res, next) {
  if (req.path === '/health') return next();
  if (inFlightRequests >= config.limits.maxConcurrentRequests) {
    return res.status(503).json({
      error: `Server is at maximum concurrent capacity (${config.limits.maxConcurrentRequests} requests). Please retry shortly.`,
    });
  }

  inFlightRequests += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    inFlightRequests = Math.max(0, inFlightRequests - 1);
  };
  res.on('finish', release);
  res.on('close', release);
  next();
}

function getCapacitySnapshot() {
  pruneExpiredUsers();
  return {
    activeUsers: activeUsers.size,
    maxSimultaneousUsers: config.limits.maxSimultaneousUsers,
    inFlightRequests,
    maxConcurrentRequests: config.limits.maxConcurrentRequests,
    maxDocumentsPerMinute: config.limits.maxDocumentsPerMinute,
    maxTeamSize: config.limits.maxTeamSize,
    maxDurationDays: config.limits.maxDurationDays,
  };
}

module.exports = {
  limitConcurrentRequests,
  hasAvailableUserSlot,
  touchActiveUser,
  releaseActiveUser,
  getCapacitySnapshot,
};
