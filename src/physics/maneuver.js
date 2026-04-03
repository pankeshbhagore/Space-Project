'use strict';
/**
 * Maneuver Planning — RTN Frame, Tsiolkovsky, Evasion/Recovery/Graveyard
 *
 * RTN convention:
 *   R — radial outward (Earth-centre → satellite)
 *   T — transverse, in velocity direction (most fuel-efficient axis)
 *   N — normal to orbital plane (R × T)
 *
 * All ΔV vectors computed in RTN, then rotated to ECI before API submission.
 */
const { propagate, dist3, semiMajorAxis } = require('./propagator');
const { verifyEvasion }                   = require('./conjunction');
const {
  MU, G0, ISP, DRY_MASS,
  MAX_DV, COOLDOWN_S, SAFE_MISS_DISTANCE,
  SIGNAL_DELAY_S, GRAVEYARD_DELTA_ALT,
} = require('./constants');

// ── RTN ↔ ECI transforms ─────────────────────────────────────────────────────

/**
 * Build orthonormal RTN basis from an ECI state vector.
 * @param {number[]} state  ECI [x,y,z,vx,vy,vz]
 * @returns {{ R, T, N }}   each a unit [x,y,z] vector
 */
function rtnBasis(state) {
  const [x, y, z, vx, vy, vz] = state;

  // Radial unit vector
  const rMag = Math.sqrt(x*x + y*y + z*z);
  const R    = [x/rMag, y/rMag, z/rMag];

  // Angular momentum → Normal unit vector
  const hx = y*vz - z*vy, hy = z*vx - x*vz, hz = x*vy - y*vx;
  const hMag = Math.sqrt(hx*hx + hy*hy + hz*hz);
  const N    = [hx/hMag, hy/hMag, hz/hMag];

  // Transverse: T = N × R
  const T = [
    N[1]*R[2] - N[2]*R[1],
    N[2]*R[0] - N[0]*R[2],
    N[0]*R[1] - N[1]*R[0],
  ];
  return { R, T, N };
}

/**
 * Rotate a ΔV vector from the RTN frame to the ECI frame.
 * @param {number[]} dvRTN  [dR, dT, dN]
 * @param {object}   basis  { R, T, N }
 * @returns {number[]} [dvx, dvy, dvz] in ECI km/s
 */
function rtnToEci(dvRTN, basis) {
  const { R, T, N } = basis;
  return [
    dvRTN[0]*R[0] + dvRTN[1]*T[0] + dvRTN[2]*N[0],
    dvRTN[0]*R[1] + dvRTN[1]*T[1] + dvRTN[2]*N[1],
    dvRTN[0]*R[2] + dvRTN[1]*T[2] + dvRTN[2]*N[2],
  ];
}

// ── Tsiolkovsky rocket equation ───────────────────────────────────────────────

/**
 * Compute propellant mass consumed for a given |ΔV|.
 * Δm = m_current × (1 − e^(−|ΔV| / (Isp × g0)))
 * @param {number} currentMass  kg (dry + remaining fuel)
 * @param {number} dvMag        km/s
 * @returns {{ dm: number, massAfter: number }}
 */
function fuelBurn(currentMass, dvMag) {
  const ratio = Math.exp(-dvMag / (ISP * G0));
  const dm    = currentMass * (1 - ratio);
  return { dm, massAfter: currentMass - dm };
}

// ── Impulsive burn application ────────────────────────────────────────────────

/**
 * Apply ΔV instantaneously (position unchanged, velocity updated).
 * @param {number[]} state  ECI state
 * @param {number[]} dvECI  [dvx,dvy,dvz] km/s
 * @returns {number[]} new ECI state
 */
function applyBurn(state, dvECI) {
  return [
    state[0], state[1], state[2],
    state[3] + dvECI[0],
    state[4] + dvECI[1],
    state[5] + dvECI[2],
  ];
}

// ── Evasion maneuver planner ──────────────────────────────────────────────────

/**
 * Plan minimum-ΔV evasion burn for a critical conjunction.
 *
 * Strategy:
 *   - TCA > 120 s: T-direction (prograde/retrograde) — most fuel-efficient
 *   - TCA < 120 s: R-direction (radial shunt) — faster geometric effect
 *   - Binary search over [1e-5, MAX_DV] finds minimum |ΔV| achieving 500 m standoff
 *   - Both ±T and ±R directions tested; largest resulting miss distance wins
 *
 * @param {object} sat     satellite entry { state, fuel, lastBurnTime, ... }
 * @param {object} deb     debris entry { state }
 * @param {object} cdm     CDM { tca_offset_s, miss_distance }
 * @param {number} nowSec  current simulation time (s)
 * @returns {object|null}  evasion plan or null if infeasible
 */
function planEvasion(sat, deb, cdm, nowSec) {
  const earliestBurn = nowSec + SIGNAL_DELAY_S + 5;
  const dtToBurn     = earliestBurn - nowSec;

  if (dtToBurn <= 0 || sat.fuel <= 0) return null;

  // Propagate satellite to burn epoch
  const satAtBurn = propagate(sat.state.slice(), dtToBurn, 30);
  const basis     = rtnBasis(satAtBurn);
  const timeToTCA = cdm.tca_offset_s - dtToBurn;
  if (timeToTCA <= 0) return null;

  // Choose burn axis
  // N-direction (plane-change) avoided — out-of-plane burns are 5-10x more expensive per spec Sec 5.3
  const useRadial  = timeToTCA < 120;
  const directions = useRadial
    ? [[1, 0, 0], [-1, 0, 0]]   // ±R radial shunt — fast geometry near TCA
    : [[0, 1, 0], [0, -1, 0]];  // ±T prograde/retrograde — most fuel-efficient

  let bestPlan = null;
  let bestMiss = cdm.miss_distance;

  for (const dir of directions) {
    let lo = 1e-5, hi = MAX_DV;

    for (let iter = 0; iter < 40; iter++) {
      const mag      = (lo + hi) / 2;
      const dvECI    = rtnToEci(dir.map(d => d * mag), basis);
      const postBurn = applyBurn(satAtBurn, dvECI);
      const miss     = verifyEvasion(postBurn, deb.state, cdm.tca_offset_s);

      if (miss >= SAFE_MISS_DISTANCE) {
        hi = mag;
        if (miss > bestMiss) {
          bestMiss = miss;
          bestPlan = { burnTime: earliestBurn, dvECI, dvMag: mag,
                       missAfter: miss, satStateAfterBurn: postBurn };
        }
      } else {
        lo = mag;
      }
    }
  }

  if (!bestPlan) return null;

  const currentMass = DRY_MASS + sat.fuel;
  const { dm }      = fuelBurn(currentMass, bestPlan.dvMag);

  return { type: 'EVASION', fuelUsed: dm, ...bestPlan };
}

// ── Recovery / station-keeping burn ──────────────────────────────────────────

/**
 * Plan a phasing maneuver to return satellite to its nominal orbital slot.
 * Uses a Hohmann-approximation to correct the SMA difference.
 *
 * @param {object}   sat           satellite entry (state = post-evasion)
 * @param {number[]} nominalSlot   nominal slot ECI state at T0
 * @param {number}   burnTimeSec   simulation time when burn should fire
 * @param {number}   nowSec        current simulation time
 * @returns {object|null}
 */
function planRecovery(sat, nominalSlot, burnTimeSec, nowSec) {
  const dt         = Math.max(0, burnTimeSec - nowSec);
  const slotAtBurn = propagate(nominalSlot.slice(), dt, 30);
  const satAtBurn  = propagate(sat.state.slice(),   dt, 30);

  const dPos = dist3(slotAtBurn, satAtBurn);
  if (dPos < 0.5) return null; // already inside station-keeping box

  const smaSat  = semiMajorAxis(satAtBurn);
  const smaSlot = semiMajorAxis(slotAtBurn);
  const dSMA    = smaSlot - smaSat;

  // Vis-viva ΔV approximation
  const vCirc    = Math.sqrt(MU / smaSat);
  const dvNeeded = Math.abs(vCirc * (Math.sqrt(1 + dSMA / smaSat) - 1));
  const dvCapped = Math.min(dvNeeded, MAX_DV);
  if (dvCapped < 1e-7) return null;

  const basis = rtnBasis(satAtBurn);
  const sign  = dSMA >= 0 ? 1 : -1;  // prograde to raise, retrograde to lower
  const dvECI = rtnToEci([0, sign * dvCapped, 0], basis);
  const { dm } = fuelBurn(DRY_MASS + sat.fuel, dvCapped);

  return {
    type:     'RECOVERY',
    burnTime: burnTimeSec,
    dvECI,
    dvMag:    dvCapped,
    fuelUsed: dm,
  };
}

// ── Graveyard raise maneuver ──────────────────────────────────────────────────

/**
 * Plan a single prograde burn raising orbit by GRAVEYARD_DELTA_ALT km.
 * Called when satellite reaches EOL fuel threshold (5%).
 * @param {object} sat    satellite entry { state, fuel }
 * @param {number} nowSec current simulation time
 * @returns {object}      graveyard burn plan
 */
function planGraveyard(sat, nowSec) {
  const burnTime  = nowSec + SIGNAL_DELAY_S + 5;
  const basis     = rtnBasis(sat.state);
  const sma       = semiMajorAxis(sat.state);
  const targetSMA = sma + GRAVEYARD_DELTA_ALT;
  const vCirc     = Math.sqrt(MU / sma);
  const dvNeeded  = Math.abs(vCirc * (Math.sqrt(targetSMA / sma) - 1));
  const dvCapped  = Math.min(dvNeeded, MAX_DV);
  const dvECI     = rtnToEci([0, dvCapped, 0], basis);
  const { dm }    = fuelBurn(DRY_MASS + sat.fuel, dvCapped);

  return {
    type:     'GRAVEYARD',
    burnTime,
    dvECI,
    dvMag:    dvCapped,
    fuelUsed: dm,
  };
}

module.exports = {
  rtnBasis, rtnToEci,
  fuelBurn, applyBurn,
  planEvasion, planRecovery, planGraveyard,
};
