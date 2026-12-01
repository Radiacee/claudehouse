import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, copyFileSync, appendFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpHome, fixture } from './helpers.js';
import { paths } from '../plugin/app/lib/paths.js';
import { listSessions, readSession, writeSession } from '../plugin/app/lib/store.js';
import { PARSER_VERSION } from '../plugin/app/lib/transcript.js';
import { scanAll, ingestTranscript } from '../plugin/app/lib/scan.js';

function countFiles(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? countFiles(join(dir, e.name)) : 1;
  return n;
}

test('scanAll ingests, skips unchanged, re-parses changed, keeps deleted', async () => {
  const { claude } = tmpHome();
  const acme = join(claude, 'projects', '-Users-dev-sites-acme-shop');
  const bez = join(claude, 'projects', 'C--Users-dev-sites-bez-agency');
  mkdirSync(acme, { recursive: true });
  mkdirSync(bez, { recursive: true });
  copyFileSync(fixture('basic.jsonl'), join(acme, '11111111-1111-4111-8111-111111111111.jsonl'));
  copyFileSync(fixture('images.jsonl'), join(acme, '33333333-3333-4333-8333-333333333333.jsonl'));
  copyFileSync(fixture('tasks.jsonl'), join(bez, '22222222-2222-4222-8222-222222222222.jsonl'));
  writeFileSync(join(acme, 'notes.txt'), 'not a transcript');

  assert.deepEqual(await scanAll(), { total: 3, parsed: 3, skipped: 0, failed: 0 });
  assert.equal(listSessions().length, 3);
  assert.equal(countFiles(paths().shotsDir), 2);

  const again = await scanAll();
  assert.equal(again.parsed, 0);
  assert.equal(again.skipped, 3);

  const basicPath = join(acme, '11111111-1111-4111-8111-111111111111.jsonl');
  // the fixture ends mid-line; finish that line first, as Claude Code would
  appendFileSync(basicPath, 'etter"},"timestamp":"2026-12-01T01:30:00.000Z"}\n');
  appendFileSync(basicPath, JSON.stringify({ type: 'user', isSidechain: false, message: { role: 'user', content: 'Add a footer' }, timestamp: '2026-12-01T01:40:00.000Z', sessionId: '11111111-1111-4111-8111-111111111111', cwd: '/Users/dev/sites/acme-shop' }) + '\n');
  appendFileSync(basicPath, JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'Footer added.' }] }, timestamp: '2026-12-01T01:41:00.000Z', sessionId: '11111111-1111-4111-8111-111111111111' }) + '\n');
  const third = await scanAll();
  assert.equal(third.parsed, 1);
  const s = readSession('11111111-1111-4111-8111-111111111111');
  assert.ok(s.turns.length >= 3);
  assert.equal(s.turns.at(-1).prompt, 'Add a footer');
  assert.ok(s.transcript.size > 0);

  rmSync(basicPath);
  await scanAll();
  assert.ok(readSession('11111111-1111-4111-8111-111111111111'));
  assert.equal(listSessions().length, 3);
});

test('force re-parses everything', async () => {
  const { claude } = tmpHome();
  const dir = join(claude, 'projects', 'p');
  mkdirSync(dir, { recursive: true });
  copyFileSync(fixture('midnight.jsonl'), join(dir, 'm.jsonl'));
  await scanAll();
  assert.equal((await scanAll({ force: true })).parsed, 1);
});

test('missing projects dir and bad paths', async () => {
  tmpHome();
  assert.deepEqual(await scanAll(), { total: 0, parsed: 0, skipped: 0, failed: 0 });
  assert.equal(await ingestTranscript('/nope.jsonl'), null);
});

test('fromTranscripts:false skips image extraction', async () => {
  const { home, claude } = tmpHome();
  writeFileSync(join(home, 'config.json'), '{"screenshots":{"fromTranscripts":false}}');
  const dir = join(claude, 'projects', 'p');
  mkdirSync(dir, { recursive: true });
  copyFileSync(fixture('images.jsonl'), join(dir, 'i.jsonl'));
  await scanAll();
  assert.equal(readSession('33333333-3333-4333-8333-333333333333').shots.length, 0);
});

test('a demo store never scans the real sessions', async () => {
  const { home, claude } = tmpHome();
  const acme = join(claude, 'projects', '-Users-dev-sites-acme-shop');
  mkdirSync(acme, { recursive: true });
  copyFileSync(fixture('basic.jsonl'), join(acme, '11111111-1111-4111-8111-111111111111.jsonl'));
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'config.json'), JSON.stringify({ demo: true }));
  assert.deepEqual(await scanAll(), { total: 0, parsed: 0, skipped: 0, failed: 0 });
  assert.equal(listSessions().length, 0);
});

test('summaries from an older parser are rebuilt', async () => {
  const { claude } = tmpHome();
  const dir = join(claude, 'projects', 'p');
  mkdirSync(dir, { recursive: true });
  const id = '11111111-1111-4111-8111-111111111111';
  copyFileSync(fixture('basic.jsonl'), join(dir, `${id}.jsonl`));
  await scanAll();
  assert.equal((await scanAll()).skipped, 1);
  // Pretend an older version saved this summary.
  const old = readSession(id);
  delete old.parser;
  writeSession(old);
  assert.equal((await scanAll()).parsed, 1);
  assert.equal(readSession(id).parser, PARSER_VERSION);
});
