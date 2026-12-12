# Altruisty — Backend + Frontend, One Server

Express API for the Altruisty intern/staff/admin portal, **now also serving
the frontend directly** — one `npm run dev` starts everything on one port.
No separate Live Server, no CORS matching between two different origins.

**Supabase is used purely as the database** — accessed through its REST API
via `supabase-js`, never through a direct Postgres connection. Auth is our
own bcrypt + JWT, not Supabase Auth.

## Why this version exists

Two earlier versions of this backend used Prisma with a direct Postgres
connection (ports 5432/6543). That kept failing with `P1001: Can't reach
database server` — most likely a network blocking those ports outbound.

This version never opens a raw Postgres connection at all. Every database
operation goes through `supabase-js`, which talks HTTPS (port 443) to
Supabase's REST API (PostgREST) — the same port your browser already uses
for every website, so it's essentially never blocked.

The frontend also moved into this project (`public/altruisty.html` and
`public/intern-dashboard.html`) so there's only one thing to start, not two.

**Trade-off to know about:** no Prisma means no type-safe query builder or
migration tool. Table creation is one plain SQL script you paste into
Supabase's SQL Editor (a webpage) instead of `prisma migrate dev`.

## One-time Supabase setup

1. **supabase.com** → New Project. Save the database password somewhere (you won't actually need it for this backend, but Supabase asks for one anyway).
2. Once created, open the **SQL Editor** (left sidebar) → New query → paste in the entire contents of `supabase/sql/001_schema.sql` from this project → **Run**. This creates every table and seeds the default office location. No local connection, no ports — this runs directly in your browser against Supabase.
3. **Then run `supabase/sql/002_passkey_auth.sql` the same way** (new query → paste → Run). This adds passkey-based first login for **staff** accounts — an admin generates a one-time passkey instead of setting a password, the new hire logs in with it once, then sets their own permanent password from inside the dashboard. (Admin accounts don't use this — see the note below.)
4. **Then `supabase/sql/003_referral_batches.sql`** — adds team-leader/referral-code batch joining (a batch's first intern sets the team size and gets a referral code; others join with that code until it's full).
5. **Then `supabase/sql/004_batch_timing.sql`** — adds a session timing window (e.g. 10:30 AM – 12:00 PM) admin can set per batch.
6. **Then `supabase/sql/005_project_submissions.sql`** — adds final project submissions (interns submit title/description/links, staff/admin review and leave feedback).
7. **Then `supabase/sql/006_batch_staff_assignments.sql`** — lets admin assign staff to oversee specific batches.
8. **Then `supabase/sql/007_checkout_time.sql`** — adds checkout, alongside check-in, for interns and staff (also geofenced).
9. Go to **Project Settings → API** and copy two values:
   - **Project URL** → `SUPABASE_URL`
   - **service_role key** (under Project API keys) → `SUPABASE_SERVICE_ROLE_KEY` — ⚠️ never expose this to a frontend, it bypasses all security rules

That's genuinely everything needed from Supabase. No connection strings, no ports, no pooler modes.

## Local setup

```bash
cd altruisty-backend
npm install

# Windows: copy .env.example .env
# Mac/Linux: cp .env.example .env
copy .env.example .env
```

Open `.env` and fill in:
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (from step 3 above)
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` — generate each with:
  ```
  node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
  ```
  (run it twice, once per secret — they should be different strings)

Then:

```bash
npm run seed     # optional — creates a first admin account if SEED_ADMIN_* are set in .env
npm run dev       # starts everything on http://localhost:3000
```

No `npx prisma` anything. If `npm run dev` prints something like:
```
Altruisty running at http://localhost:3000
  Landing page:      http://localhost:3000/
  Intern/Staff/Admin http://localhost:3000/intern-dashboard.html
```
...the setup worked. Open `http://localhost:3000/` in your browser — that's
the whole app, frontend and backend together, from one command.

## How auth works in this version

This backend signs its own JWTs (not Supabase's) and returns them directly
in the response body — the frontend is responsible for storing
`accessToken`/`refreshToken` (e.g. in memory or `sessionStorage`) and
sending `Authorization: Bearer <accessToken>` on every request after that.

```bash
# Intern signup
curl -X POST http://localhost:3000/auth/signup \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Ada Lovelace",
    "email": "ada@example.com",
    "password": "correcthorsebattery",
    "college": "XYZ Institute of Tech",
    "department": "Computer Science",
    "batchCode": "BATCH-09",
    "durationDays": 15,
    "startDate": "2026-07-10"
  }'
# → { "user": {...}, "accessToken": "...", "refreshToken": "..." }

# Login
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"correcthorsebattery"}'

# Authenticated request
curl http://localhost:3000/me -H "Authorization: Bearer <accessToken>"
```

Staff/admin accounts are created by an existing admin via
`POST /admin/create-user` — not public self-signup. **Staff** accounts get
a one-time passkey (see above). **Admin** accounts do not — the creating
admin sets a real password directly for the new admin, who logs in with
`POST /auth/login` immediately, same as anyone else with a password.
`POST /auth/login-passkey` rejects admin accounts even if one somehow has
a passkey hash left over from before this change.

Every login form (intern, staff, admin) also checks that the account's
actual role matches the form used — logging into the Intern form with a
staff or admin account's credentials returns a clear "use the Staff/Admin
Login instead" message rather than letting them into the wrong dashboard.

## API quick reference

Every route below (except `/health`, `/auth/signup`, `/auth/login`,
`/auth/refresh`) expects `Authorization: Bearer <accessToken>`.

```bash
TOKEN="paste-a-real-access-token-here"

# Check in — server computes distance from office, rejects if too far
curl -X POST http://localhost:3000/attendance/check-in \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"lat":20.0000,"lng":78.0000}'

# Log today's workdone (requires the check-in above to have succeeded)
curl -X POST http://localhost:3000/workdone \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Built login API","hours":4,"description":"Wired up Supabase as a REST-only data layer."}'
```

## Frontend

`public/altruisty.html` (landing page) and `public/intern-dashboard.html`
(the actual app) are served directly by this Express server via
`express.static` — see `src/index.js`. There's nothing separate to run:

- `http://localhost:3000/` → landing page
- `http://localhost:3000/intern-dashboard.html` → intern/staff/admin login and dashboards

The dashboard's `API_BASE` is set to `''` (empty string), meaning every
`fetch()` call goes to a relative path like `/auth/login` — which resolves
to this same server automatically, since it's the same origin serving the
page. If you ever split the frontend back out to a different host (e.g. a
separate static site), change `API_BASE` in `public/intern-dashboard.html`
back to a full URL and make sure `FRONTEND_ORIGIN` in `.env` matches it.

## Row Level Security note

`supabase/sql/001_schema.sql` enables RLS on every table with **no
policies** — meaning nothing is readable except through this backend's
`service_role` key, which bypasses RLS entirely. That's intentional: the
geofence check, the "attendance before workdone" rule, and role checks
live once, in this Express code, rather than being partially duplicated as
SQL policies.

## Application Specifications & Capacity Limits (Small Cohort)

The server enforces configurable small-cohort limits via `src/config.js` (overridable in `.env`) and Express middleware (`src/middleware/capacity.js`, `src/index.js`):

| Metric | Limit / Value | Scope & Enforcement |
| :--- | :--- | :--- |
| **Simultaneous active users** | **50 users** (`MAX_SIMULTANEOUS_USERS=50`) | Tracked across authenticated sessions with a **15-minute** sliding window (`ACTIVE_USER_WINDOW_MIN=15`); freed immediately on `POST /auth/logout`. Returns HTTP `503` when full. |
| **Concurrent in-flight requests** | **50 requests** (`MAX_CONCURRENT_REQUESTS=50`) | Server-wide in-flight request guard (excludes `/health`). Returns HTTP `503` when full. |
| **Document / report generations** | **10 documents / minute** (`MAX_DOCUMENTS_PER_MIN=10`) | Global rate limit on `POST /documents/authorize` (all client-side printable reports & AICTE sheets), `GET /admin/reports/daily-roster`, and `GET /admin/export/*.csv`. Returns HTTP `429` when exceeded. |
| **Interns per batch** | **1 to 10 interns** (`MAX_TEAM_SIZE=10`) | Enforced in `POST /auth/signup` (`teamSize`) and signup form UI. |
| **Internship duration** | **1 to 180 days** (`MAX_DURATION_DAYS=180`) | Enforced in `POST /auth/signup` (`durationDays`) and signup form UI. |
| **Auth endpoint rate limit** | **20 requests / 15 min / IP** | Applied to `/auth/login`, `/auth/login-passkey`, and `/auth/signup`. |
| **Attendance rate limit** | **5 requests / 1 min / IP** | Applied to `/attendance/check-in` and `/attendance/check-out`. |
| **Office geofence radius** | **100 meters** (`DEFAULT_OFFICE_RADIUS_M=100`) | Server-side Haversine check (`6,371,000 m` Earth radius); 1 check-in and 1 check-out per user per UTC day. |
| **Admin attendance monitor cap** | **300 records** | `GET /admin/attendance` returns up to the 300 most recent rows. |
| **Token lifetimes & passwords** | **15m** access / **7d** refresh; **8+ char** password; **12** `bcrypt` rounds | Staff passkeys are `10` chars (`XXXXX-XXXXX`, 30-char alphabet); team referral codes are `REF-` + `6` chars. |
| **Workdone & project limits** | **0–24 hrs** (UI: **0–16 hrs**), **2,000** chars API (**1,000** UI) | 1 project submission and 1 evaluation per intern; 3 project statuses; 4 evaluation rating levels. |
| **JSON payload limit** | **100 KB** | Express default `express.json()` body limit. |

Check live capacity metrics anytime via `GET /health` (returns `{ ok: true, capacity: { ... } }`).

## What's still not built

- Server-rendered PDF reports (the frontend's client-side "open HTML, print to PDF" approach still works fine against this API)
- Multi-office support (schema supports it via `office_locations`, but `/attendance/check-in` always uses the first row — see the comment in `routes/attendance.js`)
- Refresh token revocation (logout just tells the frontend to discard tokens; there's no server-side token blacklist)
