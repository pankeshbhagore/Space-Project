'use strict';
/** Structured JSON logger. Writes to stdout (info/debug/warn) or stderr (error). */
const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const MIN    = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

function emit(level, msg, meta = {}) {
  if (LEVELS[level] < MIN) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...meta });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
}

module.exports = {
  debug : (m, x) => emit('debug', m, x),
  info  : (m, x) => emit('info',  m, x),
  warn  : (m, x) => emit('warn',  m, x),
  error : (m, x) => emit('error', m, x),
};
