'use strict';
/**
 * Ground Station Line-of-Sight (LOS) Calculator
 *
 * Steps:
 *  1. Rotate ECI → ECEF via Greenwich Apparent Sidereal Time (GAST)
 *  2. Convert each ground station geodetic → ECEF
 *  3. Compute satellite elevation angle as seen from each station
 *  4. Compare against station minimum elevation mask angle
 */
const STATIONS  = require('../data/groundStations');
const { propagate } = require('./propagator');
const { RE }    = require('./constants');

const D2R = Math.PI / 180;
const EARTH_ROT = (2 * Math.PI) / 86164.1; // rad/s — sidereal rotation rate

// ── ECI → ECEF rotation via GAST ─────────────────────────────────────────────
function eciToEcef(rECI, simTimeSec) {
  const th  = EARTH_ROT * simTimeSec;
  const cos = Math.cos(th), sin = Math.sin(th);
  return [
     cos * rECI[0] + sin * rECI[1],
    -sin * rECI[0] + cos * rECI[1],
    rECI[2],
  ];
}

// ── Geodetic (lat°, lon°, alt_km) → ECEF ─────────────────────────────────────
function llaToEcef(lat, lon, alt_km) {
  const r = RE + alt_km;
  const φ = lat * D2R, λ = lon * D2R;
  return [
    r * Math.cos(φ) * Math.cos(λ),
    r * Math.cos(φ) * Math.sin(λ),
    r * Math.sin(φ),
  ];
}

// ── Elevation angle of satellite from ground station ──────────────────────────
function elevAngle(gsEcef, satEcef) {
  const dx = satEcef[0]-gsEcef[0], dy = satEcef[1]-gsEcef[1], dz = satEcef[2]-gsEcef[2];
  const mag = Math.sqrt(dx*dx + dy*dy + dz*dz);
  if (mag < 1e-9) return 90;
  const gsMag = Math.sqrt(gsEcef[0]**2 + gsEcef[1]**2 + gsEcef[2]**2);
  const up    = gsEcef.map(v => v / gsMag);
  const sinEl = (dx*up[0] + dy*up[1] + dz*up[2]) / mag;
  return Math.asin(Math.max(-1, Math.min(1, sinEl))) * 180 / Math.PI;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Check whether a satellite ECI position has LOS to any ground station.
 * @param {number[]} rECI       [x,y,z] km in ECI
 * @param {number}   simTimeSec current simulation time (s)
 * @returns {{ hasLOS: boolean, visibleStations: string[] }}
 */
function checkLOS(rECI, simTimeSec) {
  const satEcef = eciToEcef(rECI, simTimeSec);
  const visible = [];
  for (const gs of STATIONS) {
    const gsEcef = llaToEcef(gs.lat, gs.lon, gs.alt_km);
    if (elevAngle(gsEcef, satEcef) >= gs.minElev) visible.push(gs.id);
  }
  return { hasLOS: visible.length > 0, visibleStations: visible };
}

/**
 * Find the next time (within maxSec) when the satellite will have LOS.
 * Used for scheduling burns during blackout periods.
 * @param {number[]} satState   current ECI state [x,y,z,vx,vy,vz]
 * @param {number}   nowSec     current simulation time (s)
 * @param {number}   [maxSec=5400]  search horizon (s)
 * @param {number}   [stepSec=30]   propagation step (s)
 * @returns {number|null}  absolute simulation time of next LOS, or null
 */
function nextLOSWindow(satState, nowSec, maxSec = 5400, stepSec = 30) {
  let s = satState.slice();
  for (let dt = 0; dt <= maxSec; dt += stepSec) {
    if (dt > 0) s = propagate(s, stepSec, stepSec);
    const t = nowSec + dt;
    if (checkLOS([s[0], s[1], s[2]], t).hasLOS) return t;
  }
  return null;
}

/** Return all ground stations in geodetic format (for frontend rendering). */
function allStationsGeo() {
  return STATIONS.map(gs => ({
    id: gs.id, name: gs.name,
    lat: gs.lat, lon: gs.lon, alt_km: gs.alt_km,
  }));
}

module.exports = { checkLOS, nextLOSWindow, allStationsGeo, eciToEcef, llaToEcef };
