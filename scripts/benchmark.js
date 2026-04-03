'use strict';
/**
 * Performance Benchmark
 * Tests the algorithmic complexity of the key components.
 * Usage: node scripts/benchmark.js
 */
const { propagate }           = require('../src/physics/propagator');
const { assessConjunctions }  = require('../src/physics/conjunction');
const { KDTree }              = require('../src/utils/kdTree');
const { state, isoToSec }     = require('../src/state/stateManager');

const RE=6378.137, MU=398600.4418;
function sv(alt,inc,raan,nu){const r=RE+alt,v=Math.sqrt(MU/r),I=inc*Math.PI/180,O=raan*Math.PI/180,u=nu*Math.PI/180,cO=Math.cos(O),sO=Math.sin(O),cI=Math.cos(I),sI=Math.sin(I),cU=Math.cos(u),sU=Math.sin(u);return[r*(cO*cU-sO*sU*cI),r*(sO*cU+cO*sU*cI),r*(sU*sI),v*(-cO*sU-sO*cU*cI),v*(-sO*sU+cO*cU*cI),v*(cU*sI)];}

function bench(name, fn, reps=1) {
  const t0 = process.hrtime.bigint();
  for(let i=0;i<reps;i++) fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const per = ms / reps;
  const mark = per<100?'✓':per<1000?'~':'✗';
  console.log(`  ${mark} ${name.padEnd(45)} ${per.toFixed(1).padStart(8)} ms/op  (${reps} reps)`);
  return per;
}

console.log('\n╔═══════════════════════════════════════════════════╗');
console.log('║  ACM Performance Benchmark                        ║');
console.log('╚═══════════════════════════════════════════════════╝\n');

// ── RK4 Propagation ───────────────────────────────────────────────────────────
console.log('[ Orbital Propagation — RK4 + J2 ]');
const s0 = sv(550,53,0,0);
bench('Propagate 1 object × 60s  (2 steps)',   ()=>propagate(s0,60,30), 200);
bench('Propagate 1 object × 3600s  (120 steps)',()=>propagate(s0,3600,30), 50);
bench('Propagate 1 object × 86400s (2880 steps)',()=>propagate(s0,86400,30), 5);

// ── K-d Tree ──────────────────────────────────────────────────────────────────
console.log('\n[ K-d Tree Spatial Indexing ]');
for(const N of [1000, 5000, 10000]) {
  const items = Array.from({length:N},(_,i)=>({id:'D'+i,point:[Math.random()*2000-1000,Math.random()*2000-1000,Math.random()*2000-1000]}));
  bench(`Build k-d tree  N=${N}`, ()=>new KDTree(items), 3);
  const tree = new KDTree(items);
  bench(`Range query r=300  N=${N}`,()=>tree.rangeQuery([0,0,0],300), 50);
}

// ── Conjunction Assessment ────────────────────────────────────────────────────
console.log('\n[ Conjunction Assessment — end-to-end ]');
state.simTimeSec = isoToSec('2026-03-12T08:00:00.000Z');
state.satellites.clear(); state.debris.clear();

// Seed 50 sats
for(let p=0;p<5;p++) for(let b=0;b<10;b++){
  const s=sv(550,53,p*36,b*36);
  state.upsertObject({id:`SAT-P${p+1}-${String(b+1).padStart(2,'0')}`,type:'SAT',r:{x:s[0],y:s[1],z:s[2]},v:{x:s[3],y:s[4],z:s[5]}});
}

for(const N of [500, 2000, 10000]) {
  state.debris.clear();
  for(let i=0;i<N;i++){
    const s=sv(480+Math.random()*140,40+Math.random()*30,Math.random()*360,Math.random()*360);
    state.debris.set('DEB-'+i,{id:'DEB-'+i,state:[s[0]+Math.random()*10,s[1]+Math.random()*10,s[2]+Math.random()*10,s[3],s[4],s[5]]});
  }
  const t0=Date.now();
  const cdms=assessConjunctions(state.satellites,state.debris);
  const ms=Date.now()-t0;
  const mark=ms<5000?'✓':ms<30000?'~':'✗';
  console.log(`  ${mark} CA: 50 sats vs ${String(N).padStart(5)} debris → ${cdms.length} CDMs  ${String(ms).padStart(6)} ms`);
}

// ── Full tick simulation ──────────────────────────────────────────────────────
console.log('\n[ Full Simulation Tick (50 sats + 10k debris × 60s step) ]');
state.debris.clear();
for(let i=0;i<10000;i++){
  const s=sv(480+Math.random()*140,40+Math.random()*30,Math.random()*360,Math.random()*360);
  state.debris.set('DEB-'+i,{id:'DEB-'+i,state:[s[0],s[1],s[2],s[3],s[4],s[5]]});
}
const propT0=Date.now();
state.propagateAll(60);
const propMs=Date.now()-propT0;
const propMark=propMs<10000?'✓':propMs<30000?'~':'✗';
console.log(`  ${propMark} propagateAll (50 sats + 10k debris)${''.padEnd(7)} ${String(propMs).padStart(6)} ms`);

const caT0=Date.now();
const bigCdms=assessConjunctions(state.satellites,state.debris);
const caMs=Date.now()-caT0;
const caMark=caMs<10000?'✓':caMs<30000?'~':'✗';
console.log(`  ${caMark} assessConjunctions (50 vs 10k) → ${bigCdms.length} CDMs${' '.padEnd(4)} ${String(caMs).padStart(6)} ms`);
console.log(`\n  Total tick time: ${propMs+caMs} ms\n`);
