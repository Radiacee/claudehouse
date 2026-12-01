// Finds Claude Code transcripts and keeps a summary of each in the store.
import { readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { claudeDir } from './paths.js';
import { loadConfig } from './config.js';
import { parseTranscript, PARSER_VERSION } from './transcript.js';
import { saveShot, writeSession, readSession, readState, writeState } from './store.js';

const INDEX = 'scan-index';

function same(t, st) {
  return t && t.size === st.size && t.mtimeMs === st.mtimeMs;
}

// A summary is current when its transcript has not changed and the same parser made it.
const current = (summary, st) => summary.parser === PARSER_VERSION && same(summary.transcript, st);

async function ingestOne(filePath, opts, index) {
  const st = statSync(filePath);
  const known = index[filePath];
  if (!opts.force && known) {
    if (known.empty && known.parser === PARSER_VERSION && same(known, st)) return { status: 'skipped', summary: null };
    const stored = known.id ? readSession(known.id) : null;
    if (stored && stored.transcript && stored.transcript.path === filePath && current(stored, st)) {
      return { status: 'skipped', summary: stored };
    }
  }
  if (!opts.force && !known) {
    const stored = readSession(basename(filePath).replace(/\.jsonl$/i, ''));
    if (stored && stored.transcript && stored.transcript.path === filePath && current(stored, st)) {
      index[filePath] = { id: stored.id, size: st.size, mtimeMs: st.mtimeMs };
      return { status: 'skipped', summary: stored };
    }
  }
  const config = loadConfig();
  const summary = await parseTranscript(filePath, {
    config,
    saveShot: config.screenshots && config.screenshots.fromTranscripts === false ? undefined : saveShot,
  });
  if (!summary) {
    index[filePath] = { empty: true, parser: PARSER_VERSION, size: st.size, mtimeMs: st.mtimeMs };
    return { status: 'skipped', summary: null };
  }
  summary.transcript = { path: filePath, size: st.size, mtimeMs: st.mtimeMs };
  writeSession(summary);
  index[filePath] = { id: summary.id, size: st.size, mtimeMs: st.mtimeMs };
  return { status: 'parsed', summary };
}

/** Parse one transcript into the store (unless unchanged). Never throws; null on failure. */
export async function ingestTranscript(filePath, opts = {}) {
  try {
    const index = readState(INDEX);
    const r = await ingestOne(filePath, opts, index);
    try { writeState(INDEX, index); } catch { /* index is only a cache */ }
    return r.summary;
  } catch {
    return null;
  }
}

/** Ingest every transcript under <claudeDir>/projects/<dir>/*.jsonl. */
export async function scanAll(opts = {}) {
  const res = { total: 0, parsed: 0, skipped: 0, failed: 0 };
  // A demo store shows sample data only; never mix the real sessions into it.
  if (loadConfig().demo) return res;
  const root = join(claudeDir(), 'projects');
  let dirs;
  try { dirs = readdirSync(root, { withFileTypes: true }); } catch { return res; }
  const index = readState(INDEX);
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    let files;
    try { files = readdirSync(join(root, d.name), { withFileTypes: true }); } catch { continue; }
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      res.total++;
      try {
        const r = await ingestOne(join(root, d.name, f.name), opts, index);
        res[r.status]++;
      } catch {
        res.failed++;
      }
    }
  }
  try { writeState(INDEX, index); } catch { /* cache only */ }
  return res;
}
