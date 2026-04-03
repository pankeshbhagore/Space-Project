'use strict';
/**
 * State Manager — Single Source of Truth for the ACM Simulation
 *
 * Manages:
 *   satellites      Map<id, SatelliteEntry>
 *   debris          Map<id, DebrisEntry>
 *   pendingManeuvers Map<satId, BurnCommand[]>
 *   activeCDMs      CDM[]
 *   maneuverLog     LogEntry[]
 *   simTimeSec      number — simulation clock
 */
const logger = require('../utils/logger');
const {
  DRY_MASS, INITIAL_FUEL, EOL_FUEL_FRACTION, STATION_KEEPING_RADIUS,
} = require('../physics/constants');

// Simulation epoch — all ISO timestamps are relative to this
const EPOCH_ISO = '2026-01-01T00:00:00.000Z';
const EPOCH_MS  = Date.parse(EPOCH_ISO);

class StateManager {
  constructor() {
    /** @type {Map<string, object>} */
    this.satellites       = new Map();
    /** @type {Map<string, object>} */
    this.debris           = new Map();
    /** @type {Map<string, object[]>} */
    this.pendingManeuvers = new Map();
    /** @type {object[]} */
    this.activeCDMs       = [];
    /** @type {object[]} */
    this.maneuverLog      = [];
    /** @type {number} Simulation clock in seconds since EPOCH */
    this.simTimeSec       = 0;
    /** @type {number} Cumulative collision counter */
    this.collisionCount   = 0;
    /** @type {number} Fleet-wide total ΔV consumed (km/s) */
    this.totalDvConsumed  = 0;
  }

  // ── Telemetry ingestion ────────────────────────────────────────────────────

  /**
   * Upsert an object's ECI state from incoming telemetry.
   * @param {{ id, type, r:{x,y,z}, v:{x,y,z} }} obj
   */
  upsertObject(obj) {
    const state = [obj.r.x, obj.r.y, obj.r.z, obj.v.x, obj.v.y, obj.v.z];

    if (obj.type === 'DEBRIS') {
      this.debris.set(obj.id, { id: obj.id, state });
      return;
    }

    // Satellite — create new entry if first telemetry
    if (!this.satellites.has(obj.id)) {
      this.satellites.set(obj.id, {
        id           : obj.id,
        state,
        fuel         : INITIAL_FUEL,            // kg
        status       : 'NOMINAL',
        nominalSlot  : state.slice(),            // first telemetry = nominal
        lastBurnTime : -Infinity,
        totalOutageSec : 0,
        totalDvKms   : 0,
        collisions   : 0,
      });
      logger.info(`Satellite registered: ${obj.id}`);
    } else {
      // Update state only — preserve fuel/status
      this.satellites.get(obj.id).state = state;
    }
  }

  // ── Maneuver scheduling ────────────────────────────────────────────────────

  /**
   * Validate and queue a burn sequence for a satellite.
   * @param {string}   satId
   * @param {object[]} burns  [{ burn_id, burnTime (ISO string), deltaV_vector:{x,y,z} }]
   * @returns {{ ok: boolean, reason?: string, massRemaining?: number }}
   */
  scheduleManeuvers(satId, burns) {
    const sat = this.satellites.get(satId);
    if (!sat) return { ok: false, reason: `Unknown satellite: ${satId}` };

    // Simulate cumulative mass + validate each burn
    let mass         = DRY_MASS + sat.fuel;
    let lastBurnTime = sat.lastBurnTime;

    for (const burn of burns) {
      const bt  = isoToSec(burn.burnTime);
      const dv  = burn.deltaV_vector;
      const mag = Math.sqrt(dv.x**2 + dv.y**2 + dv.z**2);

      if (mag > 0.015 + 1e-9)
        return { ok: false, reason: `Burn ${burn.burn_id}: exceeds MAX_DV (${(mag*1000).toFixed(2)} m/s)` };
      if (bt < this.simTimeSec + 10)
        return { ok: false, reason: `Burn ${burn.burn_id}: too early (< sim_time + 10 s)` };
      if (lastBurnTime > -Infinity && bt - lastBurnTime < 600)
        return { ok: false, reason: `Burn ${burn.burn_id}: violates 600 s cooldown` };

      // Tsiolkovsky consumption
      const ratio = Math.exp(-mag / (300 * 9.80665e-3));
      mass        = mass * ratio;
      if (mass < DRY_MASS - 1e-6)
        return { ok: false, reason: `Burn ${burn.burn_id}: insufficient fuel` };

      lastBurnTime = bt;
    }

    // All checks passed — enqueue burns
    const commands = burns.map(b => ({
      burn_id     : b.burn_id,
      burnTimeSec : isoToSec(b.burnTime),
      dvECI       : [b.deltaV_vector.x, b.deltaV_vector.y, b.deltaV_vector.z],
    }));

    const existing = this.pendingManeuvers.get(satId) || [];
    const merged   = [...existing, ...commands].sort((a, b) => a.burnTimeSec - b.burnTimeSec);
    this.pendingManeuvers.set(satId, merged);

    logger.info(`Scheduled ${burns.length} burn(s) for ${satId} | mass after: ${mass.toFixed(2)} kg`);
    return { ok: true, massRemaining: mass };
  }

  // ── Simulation tick helpers ────────────────────────────────────────────────

  /**
   * Execute all pending burns whose burnTime ≤ stepEndSec.
   * Applies the burn to the satellite state and deducts fuel.
   * @param {number} stepEndSec  end of current tick window
   * @returns {number} count of burns executed
   */
  executePendingBurns(stepEndSec) {
    const { applyBurn, fuelBurn } = require('../physics/maneuver');
    let executed = 0;

    for (const [satId, queue] of this.pendingManeuvers) {
      const sat = this.satellites.get(satId);
      if (!sat) continue;

      const toFire = queue.filter(b => b.burnTimeSec <= stepEndSec);
      const toKeep = queue.filter(b => b.burnTimeSec >  stepEndSec);

      for (const burn of toFire) {
        const dvMag = Math.sqrt(burn.dvECI.reduce((s, v) => s + v*v, 0));
        const { dm, massAfter } = fuelBurn(DRY_MASS + sat.fuel, dvMag);

        sat.state        = applyBurn(sat.state, burn.dvECI);
        sat.fuel         = Math.max(0, massAfter - DRY_MASS);
        sat.lastBurnTime = burn.burnTimeSec;
        sat.totalDvKms  += dvMag;
        this.totalDvConsumed += dvMag;

        this.maneuverLog.push({
          satelliteId : satId,
          burn_id     : burn.burn_id,
          timeSec     : burn.burnTimeSec,
          dvMag_ms    : +(dvMag * 1000).toFixed(4),
          fuelLeft_kg : +sat.fuel.toFixed(3),
          type        : burn.burn_id.includes('EVASION')   ? 'EVASION'
                      : burn.burn_id.includes('RECOVERY')  ? 'RECOVERY'
                      : burn.burn_id.includes('GRAVEYARD') ? 'GRAVEYARD' : 'MANUAL',
        });

        logger.info(
          `Burn executed: ${burn.burn_id} on ${satId} | `+
          `ΔV=${(dvMag*1000).toFixed(2)} m/s | fuel=${sat.fuel.toFixed(2)} kg`
        );
        executed++;

        // EOL check after burn
        if (sat.fuel / INITIAL_FUEL <= EOL_FUEL_FRACTION && sat.status !== 'EOL') {
          sat.status = 'EOL';
          logger.warn(`${satId} is EOL — fuel critical (${sat.fuel.toFixed(2)} kg)`);
        }
      }

      this.pendingManeuvers.set(satId, toKeep);
    }
    return executed;
  }

  /**
   * Propagate ALL satellites and debris forward by stepSec using RK4+J2.
   * Also propagates each satellite's nominalSlot by the same step.
   * @param {number} stepSec
   */
  propagateAll(stepSec) {
    const { propagate } = require('../physics/propagator');
    for (const sat of this.satellites.values()) {
      sat.state       = propagate(sat.state, stepSec, 30);
      sat.nominalSlot = propagate(sat.nominalSlot, stepSec, 30);
    }
    for (const deb of this.debris.values()) {
      deb.state = propagate(deb.state, stepSec, 30);
    }
  }

  /**
   * Update NOMINAL / OUT_OF_SLOT status for every satellite.
   * Accumulates outage time for scoring.
   * @param {number} stepSec
   */
  updateStationKeeping(stepSec) {
    const { dist3 } = require('../physics/propagator');
    for (const sat of this.satellites.values()) {
      if (sat.status === 'EOL') continue;
      const inBox = dist3(sat.state, sat.nominalSlot) <= STATION_KEEPING_RADIUS;
      if (!inBox) {
        sat.totalOutageSec += stepSec;
        sat.status = 'OUT_OF_SLOT';
      } else if (sat.status === 'OUT_OF_SLOT') {
        sat.status = 'NOMINAL';
      }
    }
  }

  // ── Clock ──────────────────────────────────────────────────────────────────

  /** Set simulation clock from ISO string. */
  setClockFromISO(iso) { this.simTimeSec = isoToSec(iso); }

  /** Advance simulation clock by stepSec. */
  advanceClock(stepSec) { this.simTimeSec += stepSec; }

  // ── Fleet statistics ───────────────────────────────────────────────────────

  /** Return fleet-wide statistics for scoring and API responses. */
  getStats() {
    let nominal = 0, outOfSlot = 0, eol = 0, totalFuel = 0;
    for (const s of this.satellites.values()) {
      totalFuel += s.fuel;
      if      (s.status === 'NOMINAL')     nominal++;
      else if (s.status === 'OUT_OF_SLOT') outOfSlot++;
      else if (s.status === 'EOL')         eol++;
    }
    return {
      totalSatellites   : this.satellites.size,
      nominal, outOfSlot, eol,
      totalFuel_kg      : +totalFuel.toFixed(2),
      collisions        : this.collisionCount,
      activeCDMs        : this.activeCDMs.length,
      criticalCDMs      : this.activeCDMs.filter(c => c.critical).length,
      totalDvKms        : +this.totalDvConsumed.toFixed(6),
      maneuversExecuted : this.maneuverLog.length,
    };
  }
}

// ── Time conversion helpers ────────────────────────────────────────────────────

/** Convert ISO timestamp string to simulation seconds since EPOCH. */
function isoToSec(iso) {
  return (Date.parse(iso) - EPOCH_MS) / 1000;
}

/** Convert simulation seconds to ISO timestamp string. */
function secToIso(sec) {
  return new Date(EPOCH_MS + sec * 1000).toISOString();
}

// Singleton — one shared state for the whole application
const state = new StateManager();
module.exports = { state, isoToSec, secToIso };
