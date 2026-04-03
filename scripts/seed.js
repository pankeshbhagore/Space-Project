'use strict';
/**
 * Seed Script — 50 satellites + 10,000 debris (per spec requirement).
 * Usage:  node scripts/seed.js [http://localhost:8000]
 */
const http    = require('http');
const https   = require('https');
const { URL } = require('url');

const BASE       = process.argv[2] || 'http://localhost:8000';
const NUM_DEBRIS = parseInt(process.argv[3]) || 10000;
const BATCH_SIZE = 200;
const MU = 398600.4418, RE = 6378.137;

function circularState(alt, incDeg, raanDeg, nuDeg) {
  const r=RE+alt, v=Math.sqrt(MU/r);
  const inc=incDeg*Math.PI/180, raan=raanDeg*Math.PI/180, nu=nuDeg*Math.PI/180;
  const cO=Math.cos(raan),sO=Math.sin(raan),cI=Math.cos(inc),sI=Math.sin(inc),cU=Math.cos(nu),sU=Math.sin(nu);
  return {
    r:{x:r*(cO*cU-sO*sU*cI), y:r*(sO*cU+cO*sU*cI), z:r*(sU*sI)},
    v:{x:v*(-cO*sU-sO*cU*cI), y:v*(-sO*sU+cO*cU*cI), z:v*(cU*sI)},
  };
}

let _seed=42;
function rand(){_seed=(_seed*1664525+1013904223)&0xFFFFFFFF;return(_seed>>>0)/0xFFFFFFFF;}
function jitter(v,a){return v+(rand()-0.5)*2*a;}

const objects=[];

// 50 Satellites — Walker Delta 550km/53deg
for(let p=0;p<5;p++) for(let b=0;b<10;b++){
  const sv=circularState(550,53,p*36,b*36);
  objects.push({id:`SAT-P${p+1}-${String(b+1).padStart(2,'0')}`,type:'SAT',r:sv.r,v:sv.v});
}

// 10,000 Debris across 4 altitude shells
const bands=[
  {frac:.30,altMin:400,altMax:500,incC:74,incS:15},
  {frac:.40,altMin:500,altMax:600,incC:53,incS:20},
  {frac:.20,altMin:600,altMax:800,incC:81,incS:10},
  {frac:.10,altMin:800,altMax:1000,incC:65,incS:25},
];
let debIdx=0;
for(const band of bands){
  const count=Math.round(NUM_DEBRIS*band.frac);
  for(let i=0;i<count;i++){
    const sv=circularState(jitter((band.altMin+band.altMax)/2,(band.altMax-band.altMin)/2),jitter(band.incC,band.incS),rand()*360,rand()*360);
    const dv=0.05*rand();
    objects.push({
      id:`DEB-${String(10000+debIdx++).padStart(5,'0')}`,type:'DEBRIS',
      r:{x:jitter(sv.r.x,10),y:jitter(sv.r.y,10),z:jitter(sv.r.z,10)},
      v:{x:sv.v.x+jitter(0,dv),y:sv.v.y+jitter(0,dv),z:sv.v.z+jitter(0,dv)},
    });
  }
}

function post(path,body){
  return new Promise((res,rej)=>{
    const url=new URL(path,BASE),data=JSON.stringify(body),lib=url.protocol==='https:'?https:http;
    const req=lib.request(url,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}},r=>{
      let raw='';r.on('data',c=>raw+=c);r.on('end',()=>{try{res(JSON.parse(raw));}catch{res({});}});
    });
    req.setTimeout(30000,()=>req.destroy(new Error('timeout')));
    req.on('error',rej);req.write(data);req.end();
  });
}

function getJ(path){
  return new Promise((res,rej)=>{
    const url=new URL(path,BASE),lib=url.protocol==='https:'?https:http;
    lib.get(url,r=>{let raw='';r.on('data',c=>raw+=c);r.on('end',()=>{try{res(JSON.parse(raw));}catch{res({});}});}).on('error',rej);
  });
}

async function main(){
  const sats=objects.filter(o=>o.type==='SAT').length;
  const deb=objects.filter(o=>o.type==='DEBRIS').length;
  console.log(`\n╔══════════════════════════════════════════════╗`);
  console.log(`║  ACM Seed — National Space Hackathon 2026    ║`);
  console.log(`╚══════════════════════════════════════════════╝`);
  console.log(`\nTarget : ${BASE}`);
  console.log(`Objects: ${sats} satellites + ${deb} debris = ${objects.length} total\n`);

  try{const h=await getJ('/health');if(h.status!=='ok')throw new Error('not ok');console.log('✓ Server reachable\n');}
  catch(e){console.error('✗ Cannot reach server. Run: npm start');process.exit(1);}

  let total=0;
  const t0=Date.now();
  for(let i=0;i<objects.length;i+=BATCH_SIZE){
    const batch=objects.slice(i,i+BATCH_SIZE);
    const r=await post('/api/telemetry',{timestamp:'2026-03-12T08:00:00.000Z',objects:batch});
    total+=r.processed_count||0;
    const pct=Math.round(((i+batch.length)/objects.length)*100);
    const bar='█'.repeat(Math.floor(pct/5))+'░'.repeat(20-Math.floor(pct/5));
    process.stdout.write(`\r  [${bar}] ${pct}%  (${total} ingested)`);
  }
  const elapsed=((Date.now()-t0)/1000).toFixed(1);
  console.log(`\n\n✓ Seeded ${total} objects in ${elapsed}s`);

  const st=await getJ('/api/visualization/status');
  console.log('\n── Fleet Status ─────────────────');
  console.log(`  Satellites: ${st.satellites}`);
  console.log(`  Debris    : ${st.debris}`);
  console.log(`  Sim time  : ${st.sim_time}`);
  console.log(`\n✓ Dashboard: http://localhost:${new URL(BASE).port||8000}\n`);
}
main().catch(e=>{console.error('\nSeed failed:',e.message);process.exit(1);});
