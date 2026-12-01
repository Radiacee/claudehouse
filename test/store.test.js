import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpHome, PNG_A } from './helpers.js';
import { paths } from '../plugin/app/lib/paths.js';
import {
  saveShot, shotPath, writeSession, readSession, listSessions,
  appendEvent, readEvents, addNote, readNotes, readState, writeState,
} from '../plugin/app/lib/store.js';

function allFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allFiles(p)); else out.push(p);
  }
  return out;
}

test('saveShot stores by local date and dedupes by hash', () => {
  tmpHome();
  const buf = Buffer.from(PNG_A, 'base64');
  const rec = saveShot(buf, 'image/png', '2026-12-01T01:00:00Z', 'transcript', 'x');
  assert.match(rec.file, /^2026-12-01\/[0-9a-f]{16}\.png$/);
  assert.equal(rec.id.length, 16);
  assert.equal(rec.source, 'transcript');
  assert.ok(existsSync(join(paths().shotsDir, rec.file)));
  const again = saveShot(buf, 'image/png', '2026-12-03T01:00:00Z', 'transcript', 'y');
  assert.equal(again.id, rec.id);
  assert.equal(again.file, rec.file);
  assert.equal(allFiles(paths().shotsDir).length, 1);
});

test('saveShot extensions', () => {
  tmpHome();
  const r = saveShot(Buffer.from('<svg/>'), 'image/svg+xml', '2026-12-01T01:00:00Z', 'demo', 'd');
  assert.match(r.file, /\.svg$/);
  const b = saveShot(Buffer.from('zz'), 'application/x-foo', '2026-12-01T01:00:00Z', 'demo', 'd');
  assert.match(b.file, /\.bin$/);
});

test('shotPath refuses traversal', () => {
  tmpHome();
  const rec = saveShot(Buffer.from(PNG_A, 'base64'), 'image/png', '2026-12-01T01:00:00Z', 'transcript', 'x');
  assert.equal(shotPath('../config.json'), null);
  assert.equal(shotPath('2026-12-01/..\\..\\x'), null);
  assert.equal(shotPath('/etc/passwd'), null);
  const p = shotPath(rec.file);
  assert.ok(p.startsWith(paths().shotsDir + sep));
});

test('sessions round-trip and junk is skipped', () => {
  tmpHome();
  const s = { v: 1, id: 'abc', title: 't', turns: [] };
  writeSession(s);
  assert.deepEqual(readSession('abc'), s);
  assert.equal(readSession('nope'), null);
  assert.equal(readSession('../config'), null);
  writeFileSync(join(paths().sessionsDir, 'junk.json'), '{not json');
  const all = listSessions();
  assert.equal(all.length, 1);
  assert.equal(all[0].id, 'abc');
});

test('events go to their local date and bad lines are skipped', () => {
  tmpHome();
  appendEvent({ ts: '2026-12-01T16:10:00Z', event: 'SessionStart', sessionId: 's', cwd: '/x' });
  assert.equal(readEvents('2026-12-02').length, 1);
  assert.equal(readEvents('2026-12-01').length, 0);
  appendFileSync(join(paths().eventsDir, '2026-12-02.jsonl'), 'garbage{\n');
  appendEvent({ ts: '2026-12-01T16:20:00Z', event: 'Stop', sessionId: 's', cwd: '/x' });
  const ev = readEvents('2026-12-02');
  assert.deepEqual(ev.map((e) => e.event), ['SessionStart', 'Stop']);
  assert.deepEqual(readEvents('1999-01-01'), []);
});

test('notes round-trip by date', () => {
  tmpHome();
  addNote({ ts: '2026-12-01T03:00:00Z', text: 'hello', project: null, shot: null });
  addNote({ ts: '2026-12-01T17:00:00Z', text: 'later', project: 'x', shot: null });
  assert.deepEqual(readNotes('2026-12-01').map((n) => n.text), ['hello']);
  assert.deepEqual(readNotes('2026-12-02').map((n) => n.text), ['later']);
});

test('state', () => {
  tmpHome();
  assert.deepEqual(readState('stop-shots'), {});
  writeState('stop-shots', { a: 1 });
  assert.deepEqual(readState('stop-shots'), { a: 1 });
});
