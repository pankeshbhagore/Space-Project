'use strict';
/**
 * Orbital Propagator — 4th-Order Runge-Kutta with J2 Perturbation
 *
 * State vector: s = [x, y, z, vx, vy, vz]
 *   position : km   (ECI J2000)
 *   velocity : km/s (ECI J2000)
 */
const { MU, RE, J2 } = require('./constants');

const RE2 = RE * RE;

// ── Core derivative function ──────────────────────────────────────────────────
/**
 * Compute ds/dt including point-mass gravity + J2 oblateness perturbation.
 * @param {number[]} s  state vector [x,y,z,vx,vy,vz]
 * @returns {number[]}  derivative [vx,vy,vz,ax,ay,az]
 */
function deriv(s) {
  const [x, y, z, vx, vy, vz] = s;
  const r2   = x*x + y*y + z*z;
  const r    = Math.sqrt(r2);
  const r3   = r2 * r;
  const r5   = r3 * r2;
  const z2r2 = (z * z) / r2;

  // J2 acceleration factor: (3/2)*J2*mu*RE²/r⁵
  const j2c = 1.5 * J2 * MU * RE2 / r5;

  return [
    vx, vy, vz,
    (-MU * x / r3) + j2c * x * (5 * z2r2 - 1),
    (-MU * y / r3) + j2c * y * (5 * z2r2 - 1),
    (-MU * z / r3) + j2c * z * (5 * z2r2 - 3),
  ];
}

// ── Single RK4 step ───────────────────────────────────────────────────────────
/**
 * Advance state by one RK4 step of size dt seconds.
 * @param {number[]} s   current state
 * @param {number}   dt  time step (s)
 * @returns {number[]}   new state
 */
function rk4Step(s, dt) {
  const k1 = deriv(s);
  const k2 = deriv(s.map((v, i) => v + 0.5 * dt * k1[i]));
  const k3 = deriv(s.map((v, i) => v + 0.5 * dt * k2[i]));
  const k4 = deriv(s.map((v, i) => v + dt       * k3[i]));
  return s.map((v, i) => v + (dt / 6) * (k1[i] + 2*k2[i] + 2*k3[i] + k4[i]));
}

// ── Propagate forward by totalSec ─────────────────────────────────────────────
/**
 * Integrate the equations of motion forward by totalSec seconds.
 * @param {number[]} s0        initial ECI state
 * @param {number}   totalSec  propagation duration (s)
 * @param {number}   [dt=30]   fixed integration step (s)
 * @returns {number[]} propagated state
 */
function propagate(s0, totalSec, dt = 30) {
  let s = s0.slice();
  let rem = totalSec;
  while (rem > 1e-9) {
    const step = Math.min(dt, rem);
    s = rk4Step(s, step);
    rem -= step;
  }
  return s;
}

// ── Propagate and record history ──────────────────────────────────────────────
/**
 * Propagate state and record intermediate snapshots every recSec seconds.
 * Used for ground-track rendering and TCA search.
 * @param {number[]} s0       initial state
 * @param {number}   totalSec total duration (s)
 * @param {number}   [recSec=60]  recording interval (s)
 * @param {number}   [dt=30]      integration step (s)
 * @returns {{ t: number, state: number[] }[]}
 */
function propagateHistory(s0, totalSec, recSec = 60, dt = 30) {
  const hist = [{ t: 0, state: s0.slice() }];
  let s = s0.slice();
  let elapsed = 0;
  let nextRec = recSec;

  while (elapsed < totalSec) {
    const step = Math.min(dt, totalSec - elapsed);
    s = rk4Step(s, step);
    elapsed += step;
    if (elapsed >= nextRec - 1e-9) {
      hist.push({ t: elapsed, state: s.slice() });
      nextRec += recSec;
    }
  }
  return hist;
}

// ── Orbital element helpers ───────────────────────────────────────────────────

/** Euclidean distance between two 3-vectors (uses first 3 elements). */
function dist3(a, b) {
  const dx = a[0]-b[0], dy = a[1]-b[1], dz = a[2]-b[2];
  return Math.sqrt(dx*dx + dy*dy + dz*dz);
}

/** Semi-major axis (km) from ECI state vector. */
function semiMajorAxis(s) {
  const [x, y, z, vx, vy, vz] = s;
  const r  = Math.sqrt(x*x + y*y + z*z);
  const v2 = vx*vx + vy*vy + vz*vz;
  return 1 / (2/r - v2/MU);
}

/** Orbital period (s) from semi-major axis (km). */
function orbitalPeriod(sma) {
  return 2 * Math.PI * Math.sqrt(sma**3 / MU);
}

// ── ECI → Geodetic ────────────────────────────────────────────────────────────
/**
 * Convert ECI position to geodetic {lat, lon, alt}.
 * Uses spherical approximation + Greenwich Apparent Sidereal Time.
 * @param {number[]} rECI      [x,y,z] km in ECI
 * @param {number}   simTimeSec elapsed simulation seconds
 * @returns {{ lat: number, lon: number, alt: number }} degrees, degrees, km
 */
function eciToGeo(rECI, simTimeSec) {
  const [x, y, z] = rECI;
  const r     = Math.sqrt(x*x + y*y + z*z);
  const GAST  = (2 * Math.PI / 86164.1) * simTimeSec; // Earth sidereal rotation
  const rawLon = (Math.atan2(y, x) - GAST) * 180 / Math.PI;
  const lon    = ((rawLon % 360) + 540) % 360 - 180;   // wrap to [-180, 180]
  const lat    = Math.asin(Math.max(-1, Math.min(1, z / r))) * 180 / Math.PI;
  const alt    = r - RE;
  return { lat, lon, alt };
}

module.exports = {
  rk4Step,
  propagate,
  propagateHistory,
  dist3,
  semiMajorAxis,
  orbitalPeriod,
  eciToGeo,
};
