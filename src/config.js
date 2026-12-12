require('dotenv').config();

function required(name) {
  const val = process.env[name];
  if (!val) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return val;
}

module.exports = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:3000',

  supabase: {
    url: required('SUPABASE_URL'),
    // Service role key — server-side only, NEVER send this to the frontend.
    // This is what lets the backend talk to Supabase's REST API instead of
    // connecting to Postgres directly, which sidesteps port-blocking issues.
    serviceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  },

  jwt: {
    accessSecret: required('JWT_ACCESS_SECRET'),
    refreshSecret: required('JWT_REFRESH_SECRET'),
    accessTtl: process.env.ACCESS_TOKEN_TTL || '15m',
    refreshTtl: process.env.REFRESH_TOKEN_TTL || '7d',
  },

  defaultOffice: {
    name: process.env.DEFAULT_OFFICE_NAME || 'Altruisty HQ',
    lat: Number(process.env.DEFAULT_OFFICE_LAT || 20.0000),
    lng: Number(process.env.DEFAULT_OFFICE_LNG || 78.0000),
    radiusMeters: Number(process.env.DEFAULT_OFFICE_RADIUS_M || 100),
  },

  limits: {
    maxSimultaneousUsers: Number(process.env.MAX_SIMULTANEOUS_USERS || 50),
    activeUserWindowMs: Number(process.env.ACTIVE_USER_WINDOW_MIN || 15) * 60 * 1000,
    maxConcurrentRequests: Number(process.env.MAX_CONCURRENT_REQUESTS || 50),
    maxDocumentsPerMinute: Number(process.env.MAX_DOCUMENTS_PER_MIN || 10),
    maxTeamSize: Number(process.env.MAX_TEAM_SIZE || 10),
    maxDurationDays: Number(process.env.MAX_DURATION_DAYS || 180),
  },
};
