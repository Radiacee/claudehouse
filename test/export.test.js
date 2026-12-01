import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tmpHome, fixture } from './helpers.js';
import { localDate } from '../plugin/app/lib/paths.js';
import { ingestTranscript } from '../plugin/app/lib/scan.js';
import { buildDay } from '../plugin/app/lib/day.js';
import { exportDay } from '../plugin/app/lib/export.js';
import { writeDemo } from '../plugin/app/lib/demo.js';

test('exportDay writes one self-contained page plus shots', async () => {
  tmpHome();
  for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) await ingestTranscript(fixture(`${f}.jsonl`));
  const out = mkdtempSync(join(tmpdir(), 'ch-exp-'));
  const r = exportDay('2026-12-01', out);
  assert.equal(r.indexPath, join(out, 'index.html'));
  const html = readFileSync(r.indexPath, 'utf8');
  assert.ok(html.includes('__CLAUDEHOUSE_STATIC__'));
  assert.ok(!html.includes('<script src'));
  assert.ok(!html.includes('<link rel="stylesheet"'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('\\u003cscript>alert(1)\\u003c/script>'));
  assert.ok(html.includes('prefers-color-scheme'));
  const day = buildDay('2026-12-01');
  assert.ok(day.shots.length >= 2);
  assert.equal(r.shots, day.shots.length);
  for (const s of day.shots) assert.ok(existsSync(join(out, 'shots', s.file)), s.file);
  // the embedded JSON parses back
  const m = html.match(/window\.__CLAUDEHOUSE_STATIC__ = (.*?);<\/script>/s);
  const data = JSON.parse(m[1]);
  assert.equal(data.defaultDate, '2026-12-01');
  assert.equal(data.days['2026-12-01'].totals.sessions, day.totals.sessions);
});

test('writeDemo fills today with demo work and refuses a used home', () => {
  const root = mkdtempSync(join(tmpdir(), 'ch-demo-'));
  const home = join(root, 'home');
  const r = writeDemo(home);
  assert.equal(r.sessions, 4);
  assert.ok(r.shots >= 8);
  process.env.CLAUDEHOUSE_HOME = home;
  const day = buildDay(localDate(new Date()));
  assert.equal(day.demo, true);
  assert.equal(day.totals.sessions, 4);
  assert.ok(day.totals.shots >= 8);
  assert.equal(day.projects.length, 3);
  assert.ok(day.totals.prompts >= 12);
  assert.ok(day.totals.tasksTotal >= 6);
  assert.ok(day.totals.tasksDone < day.totals.tasksTotal);
  assert.ok(day.shots.every((s) => s.source === 'demo'));
  assert.throws(() => writeDemo(home));
  const used = join(root, 'used');
  mkdirSync(join(used, 'sessions'), { recursive: true });
  writeFileSync(join(used, 'sessions', 'x.json'), '{}');
  assert.throws(() => writeDemo(used));
});
