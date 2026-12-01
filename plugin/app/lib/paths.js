// Where ClaudeHouse keeps its data and where Claude Code keeps its transcripts.
// Everything is resolved at call time so tests (and users) can switch via env vars.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

export function homeDir() {
  return process.env.CLAUDEHOUSE_HOME || join(homedir(), '.claudehouse');
}

export function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

export function paths() {
  const home = homeDir();
  return {
    home,
    config: join(home, 'config.json'),
    sessionsDir: join(home, 'sessions'),
    eventsDir: join(home, 'events'),
    shotsDir: join(home, 'shots'),
    stateDir: join(home, 'state'),
    notesFile: join(home, 'notes.jsonl'),
    errorLog: join(home, 'hook-errors.log'),
  };
}

export function ensureDirs() {
  const p = paths();
  for (const d of [p.home, p.sessionsDir, p.eventsDir, p.shotsDir, p.stateDir]) {
    mkdirSync(d, { recursive: true });
  }
}

const pad = (n) => String(n).padStart(2, '0');

/** Local-timezone calendar date as YYYY-MM-DD. */
export function localDate(d) {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Last segment of a path, POSIX or Windows. */
export function projectNameFromPath(p) {
  if (!p || typeof p !== 'string') return 'unknown';
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : 'unknown';
}
