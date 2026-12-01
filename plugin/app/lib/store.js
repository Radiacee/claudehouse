// On-disk store: screenshots, session summaries, hook events, notes, small state files.
import {
  readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, mkdirSync, renameSync, statSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { paths, ensureDirs, localDate } from './paths.js';

const EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

export function extForMime(mime) {
  return EXT[String(mime || '').toLowerCase()] || 'bin';
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,200}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function atomicWrite(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** Save image bytes once (by content hash) and return its ShotRecord. */
export function saveShot(buf, mime, ts, source, label) {
  ensureDirs();
  const { shotsDir } = paths();
  const id = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const ext = extForMime(mime);
  const name = `${id}.${ext}`;
  const iso = ts && !Number.isNaN(new Date(ts).getTime()) ? new Date(ts).toISOString() : new Date().toISOString();
  let folder = null;
  try {
    for (const d of readdirSync(shotsDir)) {
      if (DATE_RE.test(d) && existsSync(join(shotsDir, d, name))) { folder = d; break; }
    }
  } catch { /* empty */ }
  if (!folder) {
    folder = localDate(iso);
    mkdirSync(join(shotsDir, folder), { recursive: true });
    atomicWrite(join(shotsDir, folder, name), buf);
  }
  return { id, file: `${folder}/${name}`, mime: String(mime || 'application/octet-stream'), ts: iso, source, label: String(label ?? '') };
}

/** Absolute path of a shot file, or null if it would leave the shots dir. */
export function shotPath(file) {
  if (typeof file !== 'string' || !file || file.includes('\0')) return null;
  if (file.includes('\\')) return null;
  const parts = file.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  const base = resolve(paths().shotsDir);
  const abs = resolve(base, ...parts);
  if (!abs.startsWith(base + sep)) return null;
  return abs;
}

// ---- sessions ----

function sessionFile(id) {
  if (typeof id !== 'string' || !SAFE_ID.test(id) || id.startsWith('.')) return null;
  return join(paths().sessionsDir, `${id}.json`);
}

export function writeSession(s) {
  ensureDirs();
  const f = sessionFile(s.id);
  if (!f) throw new Error(`invalid session id: ${s.id}`);
  atomicWrite(f, JSON.stringify(s));
}

export function readSession(id) {
  const f = sessionFile(id);
  if (!f) return null;
  try {
    const s = JSON.parse(readFileSync(f, 'utf8'));
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}

export function listSessions() {
  let names = [];
  try { names = readdirSync(paths().sessionsDir); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    try {
      const s = JSON.parse(readFileSync(join(paths().sessionsDir, n), 'utf8'));
      if (s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.turns)) out.push(s);
    } catch { /* skip unreadable */ }
  }
  return out;
}

// ---- jsonl helpers ----

function readJsonl(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v === 'object') out.push(v);
    } catch { /* skip */ }
  }
  return out;
}

// ---- events ----

export function appendEvent(e) {
  ensureDirs();
  const date = localDate(e.ts);
  appendFileSync(join(paths().eventsDir, `${date}.jsonl`), JSON.stringify(e) + '\n');
}

export function readEvents(date) {
  if (!DATE_RE.test(String(date))) return [];
  return readJsonl(join(paths().eventsDir, `${date}.jsonl`));
}

/** Most recent event file mtime (for doctor). */
export function lastEventTime() {
  let latest = null;
  try {
    for (const n of readdirSync(paths().eventsDir)) {
      const m = statSync(join(paths().eventsDir, n)).mtimeMs;
      if (latest === null || m > latest) latest = m;
    }
  } catch { /* none */ }
  return latest;
}

// ---- notes ----

export function addNote(n) {
  ensureDirs();
  appendFileSync(paths().notesFile, JSON.stringify(n) + '\n');
}

export function readNotes(date) {
  return readJsonl(paths().notesFile).filter((n) => n.ts && localDate(n.ts) === date);
}

// ---- state ----

function stateFile(name) {
  if (!SAFE_ID.test(String(name))) throw new Error(`invalid state name: ${name}`);
  return join(paths().stateDir, `${name}.json`);
}

export function readState(name) {
  try {
    const v = JSON.parse(readFileSync(stateFile(name), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function writeState(name, obj) {
  ensureDirs();
  atomicWrite(stateFile(name), JSON.stringify(obj));
}
