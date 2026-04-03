'use strict';
/**
 * POST /api/simulate/step
 *
 * Full 8-Step Simulation Tick + Autonomous COLA Pipeline:
 *   1. Execute pending burns within [sim_time, sim_time + step_seconds]
 *   2. Propagate all satellites + debris with RK4+J2
 *   3. Update station-keeping status (NOMINAL / OUT_OF_SLOT)
 *   4. Run conjunction assessment (K-d tree, 24h TCA search)
 *   5. Autonomous COLA — plan & schedule evasion + recovery for critical CDMs
 *   6. EOL / Graveyard management
 *   7. Collision detection — actual miss < 100 m
 *   8. Advance simulation clock
 */
const router = require('express').Router();

const { state, secToIso }                          = require('../state/stateManager');
const { assessConjunctions }                       = require('../physics/conjunction');
const { planEvasion, planRecovery, planGraveyard } = require('../physics/maneuver');
const { checkLOS, nextLOSWindow }                  = require('../physics/groundStation');
const { dist3 }                                    = require('../physics/propagator');
const {
  COLLISION_THRESHOLD, COOLDOWN_S, SIGNAL_DELAY_S, INITIAL_FUEL,
} = require('../physics/constants');
const logger = require('../utils/logger');

router.post('/step', (req, res) => {
  const { step_seconds } = req.body;

  if (typeof step_seconds !== 'number' || step_seconds <= 0) {
    return res.status(400).json({ error: 'step_seconds must be a positive number' });
  }

  const stepEnd = state.simTimeSec + step_seconds;

  // ── Step 1: Execute pending burns ──────────────────────────────────────────
  const maneuvered = state.executePendingBurns(stepEnd);

  // ── Step 2: Propagate all objects ──────────────────────────────────────────
  state.propagateAll(step_seconds);

  // ── Step 3: Station-keeping status update ──────────────────────────────────
  state.updateStationKeeping(step_seconds);

  // ── Step 4: Conjunction assessment ────────────────────────────────────────
  const allCDMs = assessConjunctions(state.satellites, state.debris);
  state.activeCDMs = allCDMs;

  // ── Step 5: Autonomous COLA ───────────────────────────────────────────────
  const criticals   = allCDMs.filter(c => c.critical);
  let colaScheduled = 0;

  for (const cdm of criticals) {
    const sat = state.satellites.get(cdm.satelliteId);
    const deb = state.debris.get(cdm.debrisId);
    if (!sat || !deb || sat.status === 'EOL') continue;

    // Skip if there is already a pending burn before TCA
    const pending = state.pendingManeuvers.get(cdm.satelliteId) || [];
    const hasBurnBeforeTCA = pending.some(
      b => b.burnTimeSec < state.simTimeSec + cdm.tca_offset_s
    );
    if (hasBurnBeforeTCA) continue;

    // Determine burn window — find LOS if currently in blackout
    let burnStartSec = state.simTimeSec;
    const { hasLOS } = checkLOS(
      [sat.state[0], sat.state[1], sat.state[2]], state.simTimeSec
    );
    if (!hasLOS) {
      const win = nextLOSWindow(sat.state, state.simTimeSec);
      if (!win || win >= state.simTimeSec + cdm.tca_offset_s) {
        logger.warn(`COLA blocked (no LOS before TCA) for ${cdm.satelliteId}`);
        continue;
      }
      burnStartSec = win;
    }

    // Respect cooldown
    if (sat.lastBurnTime > -Infinity) {
      const earliest = sat.lastBurnTime + COOLDOWN_S + SIGNAL_DELAY_S;
      if (burnStartSec < earliest) burnStartSec = earliest;
    }

    // Plan evasion burn
    const evasion = planEvasion(sat, deb, cdm, burnStartSec);
    if (!evasion) {
      logger.warn(`planEvasion returned null for ${cdm.satelliteId} vs ${cdm.debrisId}`);
      continue;
    }

    // Plan recovery burn (fires after cooldown + buffer)
    const recoveryTimeSec = evasion.burnTime + COOLDOWN_S + 300;
    const recovery = planRecovery(
      { ...sat, state: evasion.satStateAfterBurn },
      sat.nominalSlot,
      recoveryTimeSec,
      state.simTimeSec
    );

    // Build burn sequence
    const burns = [
      {
        burn_id      : `AUTO_EVASION_${cdm.debrisId}_${Date.now()}`,
        burnTime     : secToIso(evasion.burnTime),
        deltaV_vector: { x: evasion.dvECI[0], y: evasion.dvECI[1], z: evasion.dvECI[2] },
      },
    ];
    if (recovery) {
      burns.push({
        burn_id      : `AUTO_RECOVERY_${cdm.debrisId}_${Date.now() + 1}`,
        burnTime     : secToIso(recoveryTimeSec),
        deltaV_vector: { x: recovery.dvECI[0], y: recovery.dvECI[1], z: recovery.dvECI[2] },
      });
    }

    const result = state.scheduleManeuvers(cdm.satelliteId, burns);
    if (result.ok) {
      colaScheduled++;
      logger.info(
        `COLA: ${cdm.satelliteId} vs ${cdm.debrisId} | `+
        `miss=${cdm.miss_distance.toFixed(3)} km → `+
        `ΔV=${(evasion.dvMag*1000).toFixed(2)} m/s`
      );
    } else {
      logger.warn(`COLA scheduling failed for ${cdm.satelliteId}: ${result.reason}`);
    }
  }

  // ── Step 6: EOL / Graveyard management ───────────────────────────────────
  for (const sat of state.satellites.values()) {
    if (sat.status !== 'EOL') continue;
    const pending = state.pendingManeuvers.get(sat.id) || [];
    if (pending.length > 0) continue; // already has a graveyard burn queued

    const grav = planGraveyard(sat, state.simTimeSec);
    if (sat.fuel < grav.fuelUsed) {
      logger.warn(`${sat.id} cannot reach graveyard — fuel exhausted`);
      continue;
    }

    state.scheduleManeuvers(sat.id, [{
      burn_id      : `GRAVEYARD_${sat.id}_${Date.now()}`,
      burnTime     : secToIso(grav.burnTime),
      deltaV_vector: { x: grav.dvECI[0], y: grav.dvECI[1], z: grav.dvECI[2] },
    }]);
    logger.info(`Graveyard burn scheduled for EOL satellite ${sat.id}`);
  }

  // ── Step 7: Collision detection ───────────────────────────────────────────
  let collisionsThisTick = 0;
  for (const sat of state.satellites.values()) {
    if (sat.status === 'EOL') continue;
    for (const deb of state.debris.values()) {
      if (dist3(sat.state, deb.state) < COLLISION_THRESHOLD) {
        collisionsThisTick++;
        state.collisionCount++;
        sat.status = 'EOL';
        sat.collisions = (sat.collisions || 0) + 1;
        logger.error(`COLLISION: ${sat.id} ↔ ${deb.id}`);
        break; // one collision per satellite per tick
      }
    }
  }

  // ── Step 8: Advance simulation clock ─────────────────────────────────────
  state.advanceClock(step_seconds);

  res.json({
    status             : 'STEP_COMPLETE',
    new_timestamp      : secToIso(state.simTimeSec),
    collisions_detected: collisionsThisTick,
    maneuvers_executed : maneuvered,
    active_cdm_count   : state.activeCDMs.length,
    critical_cdms      : criticals.length,
    cola_scheduled     : colaScheduled,
    stats              : state.getStats(),
  });
});

module.exports = router;
