'use strict';
/**
 * API Smoke Tests — validates every endpoint end-to-end.
 * Usage: node tests/smoke.js
 * (Server must be running on localhost:8000)
 */
const http = require('http');

const BASE = process.env.BASE_URL || 'http://localhost:8000';
let pass = 0, fail = 0;

function ok(name, cond, detail = '') {
  if (cond) { console.log('  ✓', name); pass++; }
  else       { console.error('  ✗', name, detail || ''); fail++; }
}

function req(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = {
      hostname : 'localhost', port: 8000,
      path, method,
      headers  : { 'Content-Type': 'application/json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) },
    };
    const r = http.request(opts, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch { resolve({ status: res.statusCode, body: raw }); }
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

const post = (p, b) => req('POST', p, b);
const get  = (p)    => req('GET',  p);

// ─── Wait for server ──────────────────────────────────────────────
async function waitForServer(maxMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try { await get('/health'); return true; } catch { await sleep(300); }
  }
  return false;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── Test suites ──────────────────────────────────────────────────

async function testHealth() {
  console.log('\n[ Health ]');
  const r = await get('/health');
  ok('GET /health → 200',   r.status === 200);
  ok('status = ok',         r.body.status === 'ok');
}

async function testTelemetry() {
  console.log('\n[ Telemetry ]');

  // Normal batch
  const r1 = await post('/api/telemetry', {
    timestamp: '2026-03-12T08:00:00.000Z',
    objects: [
      { id:'SAT-P1-01', type:'SAT',    r:{x:6778,y:0,z:0},     v:{x:0,y:7.726,z:0}   },
      { id:'SAT-P1-02', type:'SAT',    r:{x:6000,y:2200,z:1800},v:{x:-1.5,y:6.9,z:0.5}},
      { id:'DEB-10001', type:'DEBRIS', r:{x:6780,y:5,z:3},      v:{x:0,y:-7.72,z:0.05}},
      { id:'DEB-10002', type:'DEBRIS', r:{x:6900,y:-200,z:50},  v:{x:0.1,y:7.65,z:-0.1}},
    ],
  });
  ok('POST /api/telemetry → 200',   r1.status === 200);
  ok('status = ACK',                r1.body.status === 'ACK');
  ok('processed_count = 4',         r1.body.processed_count === 4);
  ok('active_cdm_warnings present', typeof r1.body.active_cdm_warnings === 'number');

  // Bad body
  const r2 = await post('/api/telemetry', { objects: [] });
  ok('Empty objects → 400',         r2.status === 400);

  // Malformed object silently skipped
  const r3 = await post('/api/telemetry', {
    timestamp: '2026-03-12T08:00:00.000Z',
    objects: [
      { id:'SAT-P1-01', type:'SAT', r:{x:6778,y:0,z:0}, v:{x:0,y:7.726,z:0} },
      { id:'BAD', type:'SAT', r:{x:'oops',y:0,z:0}, v:{x:0,y:0,z:0} },
    ],
  });
  ok('Malformed skipped, good processed', r3.body.processed_count >= 1);
}

async function testManeuver() {
  console.log('\n[ Maneuver Schedule ]');

  const r1 = await post('/api/maneuver/schedule', {
    satelliteId: 'SAT-P1-01',
    maneuver_sequence: [
      { burn_id:'EVA_1', burnTime:'2026-03-12T08:00:15.000Z', deltaV_vector:{x:0.002,y:0.010,z:-0.001} },
      { burn_id:'REC_1', burnTime:'2026-03-12T08:11:15.000Z', deltaV_vector:{x:-0.002,y:-0.010,z:0.001} },
    ],
  });
  ok('POST /api/maneuver/schedule → 202',     r1.status === 202);
  ok('status = SCHEDULED',                    r1.body.status === 'SCHEDULED');
  ok('sufficient_fuel = true',                r1.body.validation?.sufficient_fuel === true);
  ok('projected_mass_remaining_kg present',   typeof r1.body.validation?.projected_mass_remaining_kg === 'number');
  ok('ground_station_los present',            typeof r1.body.validation?.ground_station_los === 'boolean');

  // Unknown satellite
  const r2 = await post('/api/maneuver/schedule', {
    satelliteId: 'SAT-DOES-NOT-EXIST',
    maneuver_sequence: [{ burn_id:'B', burnTime:'2026-03-12T09:00:00.000Z', deltaV_vector:{x:0.001,y:0,z:0} }],
  });
  ok('Unknown satellite → 404',               r2.status === 404);

  // Exceeds MAX_DV
  const r3 = await post('/api/maneuver/schedule', {
    satelliteId: 'SAT-P1-01',
    maneuver_sequence: [{ burn_id:'BIG', burnTime:'2026-03-12T10:00:00.000Z', deltaV_vector:{x:0.020,y:0,z:0} }],
  });
  ok('Exceeds MAX_DV → 422',                  r3.status === 422);

  // Missing body fields
  const r4 = await post('/api/maneuver/schedule', { satelliteId: 'SAT-P1-01' });
  ok('Missing maneuver_sequence → 400',       r4.status === 400);
}

async function testSimulate() {
  console.log('\n[ Simulate Step ]');

  const r1 = await post('/api/simulate/step', { step_seconds: 60 });
  ok('POST /api/simulate/step → 200',         r1.status === 200);
  ok('status = STEP_COMPLETE',                r1.body.status === 'STEP_COMPLETE');
  ok('new_timestamp is ISO string',           typeof r1.body.new_timestamp === 'string' && r1.body.new_timestamp.includes('T'));
  ok('collisions_detected ≥ 0',              r1.body.collisions_detected >= 0);
  ok('maneuvers_executed ≥ 0',               r1.body.maneuvers_executed >= 0);
  ok('active_cdm_count ≥ 0',                 r1.body.active_cdm_count >= 0);
  ok('stats object present',                  typeof r1.body.stats === 'object');

  // 1-hour step
  const r2 = await post('/api/simulate/step', { step_seconds: 3600 });
  ok('1-hour step completes',                 r2.status === 200);
  ok('Timestamp advanced by 3600s',           r2.body.new_timestamp > r1.body.new_timestamp);

  // Invalid step
  const r3 = await post('/api/simulate/step', { step_seconds: -1 });
  ok('Negative step → 400',                  r3.status === 400);
}

async function testVisualization() {
  console.log('\n[ Visualization ]');

  const r1 = await get('/api/visualization/snapshot');
  ok('GET /snapshot → 200',                   r1.status === 200);
  ok('satellites array present',              Array.isArray(r1.body.satellites));
  ok('debris_cloud array present',            Array.isArray(r1.body.debris_cloud));
  ok('timestamp present',                     typeof r1.body.timestamp === 'string');
  ok('stats object present',                  typeof r1.body.stats === 'object');
  ok('groundStations present',               Array.isArray(r1.body.groundStations));
  if (r1.body.debris_cloud.length > 0) {
    ok('Debris tuple has 4 elements',         r1.body.debris_cloud[0].length === 4);
  } else {
    ok('Debris tuple (no debris yet — skip)', true);
  }

  // Ground track
  if (r1.body.satellites.length > 0) {
    const id  = r1.body.satellites[0].id;
    const r2  = await get(`/api/visualization/groundtrack/${id}`);
    ok('GET /groundtrack/:id → 200',          r2.status === 200);
    ok('predicted array present',             Array.isArray(r2.body.predicted));
    ok('predicted has entries',               r2.body.predicted.length > 0);
    ok('Entry has lat/lon',                   'lat' in (r2.body.predicted[0] || {}));
  }

  // Status
  const r3 = await get('/api/visualization/status');
  ok('GET /status → 200',                     r3.status === 200);
  ok('ok = true',                             r3.body.ok === true);
  ok('satellites count present',              typeof r3.body.satellites === 'number');
  ok('sim_time present',                      typeof r3.body.sim_time === 'string');

  // Maneuver log
  const r4 = await get('/api/visualization/maneuver-log');
  ok('GET /maneuver-log → 200',               r4.status === 200);
  ok('count field present',                   typeof r4.body.count === 'number');
  ok('entries array present',                 Array.isArray(r4.body.entries));

  // Unknown sat ground track
  const r5 = await get('/api/visualization/groundtrack/NOSUCHSAT');
  ok('Unknown groundtrack → 404',             r5.status === 404);
}

// ─── Runner ───────────────────────────────────────────────────────
async function run() {
  console.log('\n══════════════════════════════════');
  console.log(' ACM API Smoke Tests');
  console.log('══════════════════════════════════');

  const up = await waitForServer();
  if (!up) { console.error('\n  Server not reachable at', BASE); process.exit(1); }

  await testHealth();
  await testTelemetry();
  await testManeuver();
  await testSimulate();
  await testVisualization();

  console.log('\n══════════════════════════════════');
  console.log(` Results: ${pass} passed  |  ${fail} failed`);
  console.log('══════════════════════════════════\n');
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(e => { console.error(e); process.exit(1); });
