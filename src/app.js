'use strict';
/**
 * ACM — Autonomous Constellation Manager
 * National Space Hackathon 2026 | IIT Delhi
 *
 * Express server on PORT (default 8000), binding to 0.0.0.0.
 * Serves REST API + Orbital Insight static dashboard.
 */
const express = require('express');
const path    = require('path');
const cors    = require('cors');
const logger  = require('./utils/logger');

const app  = express();
const PORT = parseInt(process.env.PORT) || 8000;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '50mb' }));   // large telemetry batches

// Request logger
app.use((req, _res, next) => {
  logger.debug(`${req.method} ${req.path}`);
  next();
});

// ── Static frontend ───────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '..', 'public')));

// ── API routes ────────────────────────────────────────────────────────────────
app.use('/api/telemetry',     require('./routes/telemetry'));
app.use('/api/maneuver',      require('./routes/maneuver'));
app.use('/api/simulate',      require('./routes/simulate'));
app.use('/api/visualization', require('./routes/visualization'));

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', port: PORT, timestamp: new Date().toISOString() });
});

// ── SPA fallback ──────────────────────────────────────────────────────────────
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  logger.error('Unhandled error', { message: err.message, stack: err.stack });
  res.status(500).json({ error: 'Internal server error' });
});

// ── Start listening ───────────────────────────────────────────────────────────
// Bind to 0.0.0.0 so Docker / grading scripts can reach port 8000 externally
app.listen(PORT, '0.0.0.0', () => {
  logger.info(`ACM API ready on http://0.0.0.0:${PORT}`);
  logger.info(`Dashboard   → http://localhost:${PORT}`);
});

module.exports = app;
