'use strict';
/**
 * Predictive Conjunction Assessment (CA)
 *
 * Algorithm to avoid O(N²) brute-force:
 *   1. Build K-d tree over all debris positions         O(M log M)
 *   2. Range-query 300 km around each satellite         O(log M) per sat
 *   3. Fine TCA search only on candidate pairs          eliminates >99% of pairs
 *
 * TCA search: two-pass method
 *   Pass 1 — coarse 30 s steps over 24 h to bracket minimum separation
 *   Pass 2 — ternary-refine within the bracket to ~1 s precision
 *
 * CDM output includes real RTN approach azimuth (approach_az) for bullseye plot.
 */
const { KDTree }           = require('../utils/kdTree');
const { propagate, dist3 } = require('./propagator');
const {
  COLLISION_THRESHOLD, LOOKAHEAD_S, CA_COARSE_STEP_S, BROAD_FILTER_KM,
} = require('./constants');

// ── Main entry point ──────────────────────────────────────────────────────────

/**
 * Scan all satellite–debris pairs for predicted conjunctions.
 * @param {Map<string,object>} satellites  satellite state map
 * @param {Map<string,object>} debrisMap   debris state map
 * @returns {CDM[]}  array of Conjunction Data Messages
 *
 * CDM = {
 *   satelliteId, debrisId,
 *   tca_offset_s,   // seconds from now to Time of Closest Approach
 *   miss_distance,  // km at TCA
 *   critical,       // true if miss_distance < 100 m
 *   approach_az,    // degrees — real RTN approach azimuth for bullseye
 * }
 */
function assessConjunctions(satellites, debrisMap) {
  if (!debrisMap.size || !satellites.size) return [];

  // Build K-d tree over current debris positions
  const items = [];
  for (const [id, d] of debrisMap) {
    items.push({ id, point: [d.state[0], d.state[1], d.state[2]] });
  }
  const tree = new KDTree(items);

  const cdms = [];
  for (const [satId, sat] of satellites) {
    if (sat.status === 'EOL') continue;

    const qp         = [sat.state[0], sat.state[1], sat.state[2]];
    const candidates  = tree.rangeQuery(qp, BROAD_FILTER_KM);

    for (const cand of candidates) {
      const deb = debrisMap.get(cand.id);
      if (!deb) continue;
      const cdm = findTCA(satId, sat.state, cand.id, deb.state);
      if (cdm) cdms.push(cdm);
    }
  }
  return cdms;
}

// ── TCA finder ────────────────────────────────────────────────────────────────

function findTCA(satId, satS0, debId, debS0) {
  let satS = satS0.slice(), debS = debS0.slice();
  let minDist   = dist3(satS, debS);
  let minT      = 0;
  let bracketLo = 0, bracketHi = 0;

  // Pass 1 — coarse scan
  for (let t = CA_COARSE_STEP_S; t <= LOOKAHEAD_S; t += CA_COARSE_STEP_S) {
    satS = propagate(satS, CA_COARSE_STEP_S, CA_COARSE_STEP_S);
    debS = propagate(debS, CA_COARSE_STEP_S, CA_COARSE_STEP_S);
    const d = dist3(satS, debS);
    if (d < minDist) {
      minDist   = d;
      minT      = t;
      bracketLo = t - CA_COARSE_STEP_S;
      bracketHi = t;
    }
  }

  if (minDist > BROAD_FILTER_KM) return null; // no conjunction in 24 h

  // Pass 2 — ternary refine within bracket
  if (bracketHi > bracketLo) {
    const ref = ternaryRefine(satS0, debS0, bracketLo, bracketHi, 12);
    if (ref.dist < minDist) { minDist = ref.dist; minT = ref.t; }
  }

  // Compute real RTN approach azimuth for bullseye polar chart
  let approachAz = 0;
  try {
    const { rtnBasis } = require('./maneuver');
    const satAtTCA = propagate(satS0.slice(), minT, 30);
    const debAtTCA = propagate(debS0.slice(), minT, 30);
    const dr  = [debAtTCA[0]-satAtTCA[0], debAtTCA[1]-satAtTCA[1], debAtTCA[2]-satAtTCA[2]];
    const basis = rtnBasis(satAtTCA);
    const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    approachAz = Math.atan2(dot(dr, basis.N), dot(dr, basis.T)) * 180 / Math.PI;
  } catch (_) {}

  return {
    satelliteId  : satId,
    debrisId     : debId,
    tca_offset_s : minT,
    miss_distance: minDist,
    critical     : minDist < COLLISION_THRESHOLD,
    approach_az  : +approachAz.toFixed(2),
  };
}

function ternaryRefine(satS0, debS0, lo, hi, iters = 12) {
  for (let i = 0; i < iters; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const d1 = dist3(propagate(satS0.slice(), m1, 30), propagate(debS0.slice(), m1, 30));
    const d2 = dist3(propagate(satS0.slice(), m2, 30), propagate(debS0.slice(), m2, 30));
    if (d1 < d2) hi = m2; else lo = m1;
  }
  const t = (lo + hi) / 2;
  return { t, dist: dist3(propagate(satS0.slice(), t, 30), propagate(debS0.slice(), t, 30)) };
}

/**
 * Verify that a post-burn satellite state clears the conjunction.
 * @param {number[]} satPostBurn  satellite state AFTER the evasion burn
 * @param {number[]} debS0        debris state at T0
 * @param {number}   tcaOffset    seconds to TCA from T0
 * @returns {number} miss distance (km) at TCA
 */
function verifyEvasion(satPostBurn, debS0, tcaOffset) {
  const satAtTCA = propagate(satPostBurn.slice(), tcaOffset, 30);
  const debAtTCA = propagate(debS0.slice(),       tcaOffset, 30);
  return dist3(satAtTCA, debAtTCA);
}

module.exports = { assessConjunctions, findTCA, verifyEvasion };
