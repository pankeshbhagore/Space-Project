'use strict';
/**
 * Visualization API — all dashboard endpoints
 *
 * GET /api/visualization/snapshot      — compressed fleet snapshot (3s refresh)
 * GET /api/visualization/groundtrack/:id — 90-min predicted ground track
 * GET /api/visualization/status        — fleet health summary
 * GET /api/visualization/maneuver-log  — burn execution history
 */
const router              = require('express').Router();
const { state, secToIso } = require('../state/stateManager');
const { eciToGeo, propagateHistory } = require('../physics/propagator');
const { allStationsGeo }  = require('../physics/groundStation');

// ── GET /snapshot ─────────────────────────────────────────────────────────────
router.get('/snapshot', (_req, res) => {
  const now = state.simTimeSec;

  // Satellites with full status
  const satellites = [];
  for (const sat of state.satellites.values()) {
    const { lat, lon, alt } = eciToGeo(sat.state, now);
    satellites.push({
      id          : sat.id,
      lat         : +lat.toFixed(4),
      lon         : +lon.toFixed(4),
      alt_km      : +alt.toFixed(2),
      fuel_kg     : +sat.fuel.toFixed(3),
      status      : sat.status,
      dv_total_ms : +(sat.totalDvKms * 1000).toFixed(3),
    });
  }

  // Debris cloud — flat tuple [ID, lat, lon, alt] to minimise payload
  const debris_cloud = [];
  for (const deb of state.debris.values()) {
    const { lat, lon, alt } = eciToGeo(deb.state, now);
    debris_cloud.push([deb.id, +lat.toFixed(3), +lon.toFixed(3), +alt.toFixed(1)]);
  }

  // Top-20 CDMs sorted by miss distance (most critical first)
  const cdms = state.activeCDMs
    .slice()
    .sort((a, b) => a.miss_distance - b.miss_distance)
    .slice(0, 20)
    .map(c => ({
      sat        : c.satelliteId,
      deb        : c.debrisId,
      tca_s      : Math.round(c.tca_offset_s),
      miss_km    : +c.miss_distance.toFixed(4),
      critical   : c.critical,
      approach_az: c.approach_az ?? 0,
    }));

  // Pending maneuver timeline for Gantt chart
  const timeline = [];
  for (const [satId, burns] of state.pendingManeuvers) {
    for (const b of burns) {
      timeline.push({
        satId,
        burn_id         : b.burn_id,
        burnTimeSec     : b.burnTimeSec,
        cooldownEndSec  : b.burnTimeSec + 600,
      });
    }
  }

  res.json({
    timestamp     : secToIso(now),
    satellites,
    debris_cloud,
    cdms,
    timeline,
    stats         : state.getStats(),
    groundStations: allStationsGeo(),
  });
});

// ── GET /groundtrack/:id ──────────────────────────────────────────────────────
router.get('/groundtrack/:id', (req, res) => {
  const sat = state.satellites.get(req.params.id);
  if (!sat) return res.status(404).json({ error: 'Satellite not found' });

  const now  = state.simTimeSec;
  const hist = propagateHistory(sat.state, 5400, 60, 30); // 90 min forward

  const predicted = hist.map(({ t, state: s }) => {
    const { lat, lon } = eciToGeo(s, now + t);
    return { lat: +lat.toFixed(4), lon: +lon.toFixed(4) };
  });

  res.json({ id: sat.id, predicted });
});

// ── GET /status ───────────────────────────────────────────────────────────────
router.get('/status', (_req, res) => {
  res.json({
    ok         : true,
    sim_time   : secToIso(state.simTimeSec),
    satellites : state.satellites.size,
    debris     : state.debris.size,
    cdms       : state.activeCDMs.length,
    collisions : state.collisionCount,
    stats      : state.getStats(),
  });
});

// ── GET /maneuver-log ─────────────────────────────────────────────────────────
router.get('/maneuver-log', (req, res) => {
  const limit   = Math.min(parseInt(req.query.limit) || 100, 500);
  const entries = state.maneuverLog.slice(-limit).map(e => ({
    ...e,
    time_iso: secToIso(e.timeSec),
  }));
  res.json({ count: entries.length, entries });
});

module.exports = router;
