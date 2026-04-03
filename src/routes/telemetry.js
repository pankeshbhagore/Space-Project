'use strict';
/**
 * POST /api/telemetry
 * Ingest high-frequency ECI state vectors for satellites and debris.
 */
const router        = require('express').Router();
const { state }     = require('../state/stateManager');
const logger        = require('../utils/logger');
const EPOCH_MS      = Date.parse('2026-01-01T00:00:00.000Z');

router.post('/', (req, res) => {
  const { timestamp, objects } = req.body;

  if (!Array.isArray(objects) || objects.length === 0) {
    return res.status(400).json({ error: 'objects[] array is required and must not be empty' });
  }

  // Advance simulation clock if incoming timestamp is newer
  if (timestamp) {
    const inSec = (Date.parse(timestamp) - EPOCH_MS) / 1000;
    if (inSec > state.simTimeSec) state.simTimeSec = inSec;
  }

  let processed = 0;
  for (const obj of objects) {
    // Validate required fields
    if (!obj.id || !obj.type || !obj.r || !obj.v) {
      logger.warn('Skipping malformed object', { id: obj.id });
      continue;
    }
    // Validate numeric state vector
    const vals = [obj.r.x, obj.r.y, obj.r.z, obj.v.x, obj.v.y, obj.v.z];
    if (vals.some(v => typeof v !== 'number' || !isFinite(v))) {
      logger.warn('Non-finite state vector — skipping', { id: obj.id });
      continue;
    }
    state.upsertObject(obj);
    processed++;
  }

  res.json({
    status              : 'ACK',
    processed_count     : processed,
    active_cdm_warnings : state.activeCDMs.length,
  });
});

module.exports = router;
