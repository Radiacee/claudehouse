import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpHome, fixture, APP } from './helpers.js';
import { ingestTranscript } from '../plugin/app/lib/scan.js';
import { buildDay } from '../plugin/app/lib/day.js';
import { dayMarkdown } from '../plugin/app/lib/report.js';

let env;

before(() => {
  const { home, claude } = tmpHome();
  const dir = join(claude, 'projects', '-Users-dev-sites-acme-shop');
  mkdirSync(dir, { recursive: true });
  for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) copyFileSync(fixture(`${f}.jsonl`), join(dir, `${f}.jsonl`));
  env = { ...process.env, CLAUDEHOUSE_HOME: home, CLAUDE_CONFIG_DIR: claude, TZ: 'Asia/Manila', CLAUDEHOUSE_NO_SHOTS: '1' };
});

const cli = (...args) => spawnSync(process.execPath, [join(APP, 'cli.js'), ...args], { env, encoding: 'utf8', timeout: 30000 });

test('today markdown', () => {
  const r = cli('today', '--date', '2026-12-01');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('acme-shop'));
  assert.ok(r.stdout.includes('- [x] Build nav'));
  assert.ok(r.stdout.includes('- [ ] Build footer'));
  assert.ok(r.stdout.includes('Tuesday'));
  const empty = cli('today', '--date', '2020-01-01');
  assert.equal(empty.stdout.trim(), 'No Claude activity recorded for 2020-01-01.');
  const bad = cli('today', '--date', 'nope');
  assert.equal(bad.status, 1);
});

test('today json', () => {
  const r = cli('today', '--date', '2026-12-01', '--json');
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.ok(j.totals);
  assert.equal(j.date, '2026-12-01');
});

test('scan prints totals', () => {
  const r = cli('scan');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /5 transcripts/);
});

test('note then today', () => {
  const r = cli('note', 'hello', 'world', '--project', 'acme-shop');
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(cli('today', '--json').stdout);
  const n = j.timeline.find((e) => e.kind === 'note');
  assert.equal(n.text, 'hello world');
  assert.equal(n.projectName, 'acme-shop');
  assert.equal(cli('note').status, 1);
  assert.equal(cli('note', 'x', '--shot', '/nope.png').status, 1);
});

test('doctor, help, unknown', () => {
  const d = cli('doctor');
  assert.equal(d.status, 0, d.stderr);
  assert.ok(d.stdout.includes(env.CLAUDEHOUSE_HOME));
  assert.match(d.stdout, /Transcripts found:\s+5/);
  assert.equal(cli('bogus').status, 1);
  const h = cli('--help');
  assert.equal(h.status, 0);
  assert.match(h.stdout, /serve/);
});

test('dayMarkdown', async () => {
  for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) await ingestTranscript(fixture(`${f}.jsonl`));
  const md = dayMarkdown(buildDay('2026-12-01'));
  assert.ok(md.startsWith('# Tuesday, 2026-12-01'));
  assert.ok(md.includes('## acme-shop'));
  assert.ok(md.includes('- 09:00 Build the hero section from the Figma file'));
  assert.ok(md.includes('### Tasks'));
  assert.ok(md.includes('- [x] Build nav'));
  assert.ok(md.includes('- [ ] Build footer'));
  assert.match(md, /Screenshots: 2/);
  assert.equal(dayMarkdown(buildDay('2020-01-01')).trim(), 'No Claude activity recorded for 2020-01-01.');
  const long = dayMarkdown({ ...buildDay('2026-12-01') });
  for (const line of long.split('\n').filter((l) => /^- \d\d:\d\d /.test(l))) assert.ok(line.length <= 8 + 120 + 1);
});

test('week markdown', () => {
  const r = cli('week', '--date', '2026-12-03');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith('# Week of Nov 30 to Dec 6, 2026'), r.stdout.slice(0, 80));
  assert.ok(r.stdout.includes('- Tue 2026-12-01:'));
  assert.ok(r.stdout.includes('- Sun 2026-12-06: no activity'));
  assert.ok(r.stdout.includes('- [x] Build nav'));
  assert.ok(r.stdout.includes('- [ ] Build footer'));
  const empty = cli('week', '--date', '2020-01-01');
  assert.equal(empty.stdout, 'No Claude activity recorded from 2019-12-30 to 2020-01-05.\n');
  const j = JSON.parse(cli('week', '--date', '2026-12-03', '--json').stdout);
  assert.equal(j.from, '2026-11-30');
  assert.equal(j.days.length, 7);
});

test('search command', () => {
  const r = cli('search', 'hero', 'section');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('Build the hero section from the Figma file'));
  assert.ok(r.stdout.includes('2026-12-01'));
  assert.ok(cli('search', 'zzzznothing').stdout.includes('Nothing found'));
  assert.equal(cli('search').status, 1);
  const j = JSON.parse(cli('search', 'hero', '--json').stdout);
  assert.ok(j.total >= 1);
});
