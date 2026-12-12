const express = require('express');
const { z } = require('zod');
const supabase = require('../supabaseClient');
const { requireAuth, requireSelfOrRole } = require('../middleware/auth');
const { haversineMeters } = require('../utils/geo');

const router = express.Router();

function todayStr() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

/* ============================================================
   POST /attendance/check-in
   Client sends raw lat/lng — the SERVER computes distance-from-office
   and decides whether to accept it. This is the fix for the
   client-spoofable geofence check from the original prototype.
============================================================ */
const checkInSchema = z.object({ lat: z.number(), lng: z.number() });

router.post('/check-in', requireAuth, async (req, res) => {
  const parsed = checkInSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'lat/lng required' });
  }
  const { lat, lng } = parsed.data;
  const today = todayStr();

  const { data: already } = await supabase
    .from('attendance')
    .select('*')
    .eq('user_id', req.user.id)
    .eq('date', today)
    .maybeSingle();
  if (already) {
    return res.status(409).json({ error: 'Already checked in today', attendance: already });
  }

  // Single default office for now — see README for multi-office notes.
  const { data: office } = await supabase.from('office_locations').select('*').limit(1).maybeSingle();
  if (!office) {
    return res.status(500).json({ error: 'No office location configured' });
  }

  const distanceM = Math.round(haversineMeters(lat, lng, office.lat, office.lng));
  if (distanceM > office.radius_meters) {
    return res.status(403).json({
      error: 'Outside office geofence',
      distanceM,
      allowedRadiusM: office.radius_meters,
    });
  }

  const { data: attendance, error } = await supabase
    .from('attendance')
    .insert({
      user_id: req.user.id,
      date: today,
      lat,
      lng,
      distance_m: distanceM,
      office_id: office.id,
    })
    .select('*')
    .single();

  if (error) return res.status(500).json({ error: 'Could not record attendance' });
  res.status(201).json(attendance);
});

/* ============================================================
   POST /attendance/check-out
   Same geofence validation as check-in — you have to actually be at the
   office to check out, not just remember to click the button later from
   home. Requires today's check-in to already exist and not already have
   a checkout recorded.
============================================================ */
router.post('/check-out', requireAuth, async (req, res) => {
  const parsed = checkInSchema.safeParse(req.body); // same shape: { lat, lng }
  if (!parsed.success) {
    return res.status(400).json({ error: 'lat/lng required' });
  }
  const { lat, lng } = parsed.data;
  const today = todayStr();

  const { data: todayRow } = await supabase
    .from('attendance')
    .select('*')
    .eq('user_id', req.user.id)
    .eq('date', today)
    .maybeSingle();

  if (!todayRow) {
    return res.status(404).json({ error: 'You need to check in before you can check out.' });
  }
  if (todayRow.check_out_time) {
    return res.status(409).json({ error: 'Already checked out today', attendance: todayRow });
  }

  const { data: office } = await supabase.from('office_locations').select('*').limit(1).maybeSingle();
  if (!office) {
    return res.status(500).json({ error: 'No office location configured' });
  }

  const distanceM = Math.round(haversineMeters(lat, lng, office.lat, office.lng));
  if (distanceM > office.radius_meters) {
    return res.status(403).json({
      error: 'Outside office geofence',
      distanceM,
      allowedRadiusM: office.radius_meters,
    });
  }

  const { data: attendance, error } = await supabase
    .from('attendance')
    .update({
      check_out_time: new Date().toISOString(),
      check_out_lat: lat,
      check_out_lng: lng,
      check_out_distance_m: distanceM,
    })
    .eq('id', todayRow.id)
    .select('*')
    .single();

  if (error) return res.status(500).json({ error: 'Could not record checkout' });
  res.json(attendance);
});

/* GET /attendance/me */
router.get('/me', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('attendance')
    .select('*')
    .eq('user_id', req.user.id)
    .order('date', { ascending: true });
  if (error) return res.status(500).json({ error: 'Could not load attendance' });
  res.json(data);
});

/* GET /attendance/:userId — self, or staff/admin viewing someone else */
router.get('/:userId', requireAuth, requireSelfOrRole('userId', 'staff', 'admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('attendance')
    .select('*')
    .eq('user_id', req.params.userId)
    .order('date', { ascending: true });
  if (error) return res.status(500).json({ error: 'Could not load attendance' });
  res.json(data);
});

module.exports = router;
