# 🛰️ Autonomous Constellation Manager (ACM)
### National Space Hackathon 2026 — IIT Delhi

> Full-stack orbital debris avoidance and constellation management system.
> 50 satellites · 10,000 debris · RK4+J2 physics · O(N log N) K-d tree · Autonomous COLA

---

## 🚀 Quick Start (3 Commands)

```bash
npm install       # install dependencies
npm start         # start server on port 8000
npm run seed      # load 50 satellites + 10,000 debris
```
Then open **http://localhost:8000** for the live dashboard.

---

## 📁 Project Structure

```
acm-space-hackathon/
├── src/
│   ├── app.js                    ← Express entry point (port 8000)
│   ├── physics/
│   │   ├── constants.js          ← All 18 physical & spacecraft constants
│   │   ├── propagator.js         ← RK4+J2 ODE integrator + ECI→Geo
│   │   ├── conjunction.js        ← O(N log N) TCA search + CDMs
│   │   ├── maneuver.js           ← RTN frame, Tsiolkovsky, evasion/recovery
│   │   └── groundStation.js      ← LOS checker + blackout detection
│   ├── routes/
│   │   ├── telemetry.js          ← POST /api/telemetry
│   │   ├── maneuver.js           ← POST /api/maneuver/schedule
│   │   ├── simulate.js           ← POST /api/simulate/step (COLA pipeline)
│   │   └── visualization.js      ← GET  /api/visualization/*
│   ├── state/
│   │   └── stateManager.js       ← In-memory simulation state singleton
│   ├── utils/
│   │   ├── kdTree.js             ← 3D K-d tree spatial index
│   │   └── logger.js             ← Structured JSON logger
│   └── data/
│       └── groundStations.js     ← 6 ground stations from spec
├── public/
│   └── index.html                ← Orbital Insight Dashboard (all 4 modules)
├── scripts/
│   ├── seed.js                   ← Populate 50 sats + 10,000 debris
│   └── benchmark.js              ← Performance timing suite
├── tests/
│   └── smoke.js                  ← 35 API end-to-end tests
├── .vscode/                      ← VS Code debug + tasks config
├── Dockerfile                    ← ubuntu:22.04 base (mandatory per spec)
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 📋 All npm Scripts

| Command | What it does |
|---------|-------------|
| `npm start` | Start server (production) |
| `npm run dev` | Start with nodemon auto-restart |
| `npm run seed` | Load 50 satellites + 10,000 debris |
| `npm test` | Run 35 API smoke tests |
| `npm run benchmark` | Run performance timing suite |

---

## 🌐 API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/telemetry` | Ingest ECI state vectors |
| POST | `/api/maneuver/schedule` | Queue validated burn sequence |
| POST | `/api/simulate/step` | Advance simulation + autonomous COLA |
| GET  | `/api/visualization/snapshot` | Compressed fleet snapshot |
| GET  | `/api/visualization/groundtrack/:id` | 90-min predicted track |
| GET  | `/api/visualization/status` | Fleet health summary |
| GET  | `/api/visualization/maneuver-log` | Burn execution history |
| GET  | `/health` | Docker health check |

---

## 🐳 Docker

```bash
# Build (ubuntu:22.04 as required by spec)
docker build -t acm-space-hackathon .

# Run
docker run -p 8000:8000 acm-space-hackathon

# Or with compose
docker-compose up --build
```

---

## 🔬 Key Algorithms

- **RK4+J2 propagation** — 4th-order Runge-Kutta with J2 oblateness (30s step)
- **K-d tree conjunction assessment** — O(N log N) vs O(N²) brute force
- **RTN frame maneuver planning** — T-direction preferred, R-direction for near TCA
- **Binary search min-ΔV** — 40 iterations to find exact minimum fuel evasion
- **Tsiolkovsky fuel tracking** — per-burn mass depletion, EOL at 5%

---

## ⚙️ Spacecraft Constants

| Parameter | Value |
|-----------|-------|
| Dry Mass | 500 kg |
| Initial Fuel | 50 kg |
| Isp | 300 s |
| Max ΔV/burn | 15 m/s |
| Cooldown | 600 s |
| Collision threshold | 100 m |
| Station-keeping box | 10 km |
| EOL fuel threshold | 5% |
