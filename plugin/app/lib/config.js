import { readFileSync } from 'node:fs';
import { paths } from './paths.js';

export const DEFAULTS = Object.freeze({
  port: 4777,
  host: '127.0.0.1',
  screenshots: Object.freeze({ desktop: 'auto', stopIntervalMinutes: 10, fromTranscripts: true }),
  idleGapMinutes: 5,
  textMaxChars: 2000,
  demo: false,
});

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function merge(base, over) {
  const out = {};
  for (const [k, v] of Object.entries(base)) out[k] = isObj(v) ? merge(v, {}) : v;
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v;
  }
  return out;
}

/** Defaults deep-merged with ~/.claudehouse/config.json. Never throws. */
export function loadConfig() {
  let user = {};
  try {
    user = JSON.parse(readFileSync(paths().config, 'utf8'));
  } catch {
    user = {};
  }
  return merge(DEFAULTS, user);
}
