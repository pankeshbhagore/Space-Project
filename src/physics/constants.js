'use strict';
// ═══════════════════════════════════════════════════════════════════════
//  PHYSICAL & SPACECRAFT CONSTANTS
//  All distances in km, velocities in km/s, mass in kg, time in seconds
// ═══════════════════════════════════════════════════════════════════════

module.exports = {
  // ── Earth parameters ────────────────────────────────────────────────
  MU : 398600.4418,   // km³/s²  — Earth standard gravitational parameter
  RE : 6378.137,      // km      — Earth equatorial radius (WGS84)
  J2 : 1.08263e-3,    // —       — J2 zonal harmonic (EGM2008)

  // ── Standard gravity (in km/s² for Tsiolkovsky equation) ────────────
  G0 : 9.80665e-3,    // km/s²   — ISO 80000-3

  // ── Spacecraft (all identical monopropellant birds) ──────────────────
  ISP           : 300.0,   // s         — specific impulse
  DRY_MASS      : 500.0,   // kg        — dry mass
  INITIAL_FUEL  :  50.0,   // kg        — propellant mass at launch
  MAX_DV        :   0.015, // km/s      — 15 m/s max per individual burn
  COOLDOWN_S    :   600,   // s         — mandatory inter-burn rest

  // ── Mission thresholds ───────────────────────────────────────────────
  COLLISION_THRESHOLD     : 0.100, // km  — 100 m  → collision
  STATION_KEEPING_RADIUS  :  10.0, // km  — nominal slot bounding box
  EOL_FUEL_FRACTION       :  0.05, // —   — 5% remaining → EOL
  GRAVEYARD_DELTA_ALT     :  25.0, // km  — raise above operational orbit
  SAFE_MISS_DISTANCE      :   0.5, // km  — evasion standoff target

  // ── Communications ───────────────────────────────────────────────────
  SIGNAL_DELAY_S : 10,    // s  — uplink latency

  // ── Conjunction assessment ────────────────────────────────────────────
  LOOKAHEAD_S        : 86400, // s   — 24-hour CDM window
  CA_COARSE_STEP_S   :    30, // s   — coarse TCA scan step
  BROAD_FILTER_KM    :   300, // km  — K-d tree pre-filter radius
};
