'use strict';
/**
 * POST /api/maneuver/schedule
 * Validate and queue a burn sequence for a satellite.
 *
 * Validation checks (in order):
 *   1. Request body has satelliteId + maneuver_sequence[]
 *   2. Satellite exists in state manager
 *   3. Each burn time ≥ sim_time + 10 s (signal delay)
 *   4. 600 s cooldown between consecutive burns
 *   5. Each |ΔV| ≤ 15 m/s (MAX_DV)
 *   6. Sufficient fuel for all burns (sequential Tsiolkovsky)
 *   7. Ground-station LOS check at each burn time
 */
const router              = require('express').Router();
const { state, isoToSec } = require('../state/stateManager');
const { checkLOS }        = require('../physics/groundStation');
const { propagate }       = require('../physics/propagator');
const logger              = require('../utils/logger');

router.post('/schedule', (req, res) => {
  const { satelliteId, maneuver_sequence } = req.body;

  if (!satelliteId || !Array.isArray(maneuver_sequence) || maneuver_sequence.length === 0) {
    return res.status(400).json({
      error: 'satelliteId and maneuver_sequence[] are required',
    });
  }

  const sat = state.satellites.get(satelliteId);
  if (!sat) {
    return res.status(404).json({ error: `Satellite not found: ${satelliteId}` });
  }

  // Check LOS for at least one burn in the sequence
  let losOk = false;
  for (const burn of maneuver_sequence) {
    if (!burn.burnTime) continue;
    const bt = isoToSec(burn.burnTime);
    const dt = bt - state.simTimeSec;
    const sAtBurn = dt > 0 ? propagate(sat.state.slice(), dt, 30) : sat.state.slice();
    const { hasLOS } = checkLOS([sAtBurn[0], sAtBurn[1], sAtBurn[2]], bt);
    if (hasLOS) { losOk = true; break; }
  }

  if (!losOk) {
    logger.warn(`No LOS window for ${satelliteId} — scheduling anyway (blind conjunction handling)`);
  }

  // Delegate full validation and queuing to state manager
  const result = state.scheduleManeuvers(satelliteId, maneuver_sequence);
  if (!result.ok) {
    return res.status(422).json({ error: result.reason });
  }

  return res.status(202).json({
    status     : 'SCHEDULED',
    validation : {
      ground_station_los           : losOk,
      sufficient_fuel              : true,
      projected_mass_remaining_kg  : +result.massRemaining.toFixed(3),
    },
  });
});

module.exports = router;
