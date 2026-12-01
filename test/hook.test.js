import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, readdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tmpHome, APP } from './helpers.js';
import { paths, localDate } from '../plugin/app/lib/paths.js';
import { readEvents } from '../plugin/app/lib/store.js';
import { handleHook } from '../plugin/app/lib/hook-handler.js';

const today = () => localDate(new Date());
const fakeShot = { id: 'abcdefabcdefabcd', file: 'x/abcdefabcdefabcd.png', mime: 'image/png', ts: new Date().toISOString(), source: 'desktop', label: 'x' };

function stubs() {
  const calls = { capture: 0, ingest: [] };
  return {
    calls,
    deps: {
      capture: async ({ label }) => { calls.capture++; return { ...fakeShot, label }; },
      ingest: async (p) => { calls.ingest.push(p); return null; },
      env: {},
    },
  };
}

const base = { session_id: 'sess-1', transcript_path: '/tmp/t.jsonl', cwd: '/Users/dev/sites/acme-shop' };

test('TaskCompleted logs the event and a task screenshot', async () => {
  tmpHome();
  const { deps, calls } = stubs();
  await handleHook({ ...base, hook_event_name: 'TaskCompleted', task_id: '1', task_subject: 'Build nav', task_description: 'Sticky nav' }, deps);
  const ev = readEvents(today());
  assert.deepEqual(ev.map((e) => e.event), ['TaskCompleted', 'shot']);
  assert.equal(ev[0].taskSubject, 'Build nav');
  assert.equal(ev[0].sessionId, 'sess-1');
  assert.equal(ev[0].transcriptPath, '/tmp/t.jsonl');
  assert.equal(ev[1].trigger, 'task');
  assert.equal(ev[1].taskSubject, 'Build nav');
  assert.equal(ev[1].shot.label, 'Build nav');
  assert.equal(calls.capture, 1);
});

test('Stop captures at most once per interval but always ingests', async () => {
  tmpHome();
  const { deps, calls } = stubs();
  const t0 = new Date();
  await handleHook({ ...base, hook_event_name: 'Stop' }, { ...deps, now: () => t0 });
  await handleHook({ ...base, hook_event_name: 'Stop' }, { ...deps, now: () => new Date(t0.getTime() + 30000) });
  assert.equal(calls.capture, 1);
  assert.deepEqual(calls.ingest, ['/tmp/t.jsonl', '/tmp/t.jsonl']);
  const shots = readEvents(today()).filter((e) => e.event === 'shot');
  assert.equal(shots.length, 1);
  assert.equal(shots[0].trigger, 'stop');
  await handleHook({ ...base, hook_event_name: 'Stop' }, { ...deps, now: () => new Date(t0.getTime() + 11 * 60000) });
  assert.equal(calls.capture, 2);
});

test('SessionEnd ingests; desktop off captures nothing', async () => {
  const { home } = tmpHome();
  writeFileSync(join(home, 'config.json'), '{"screenshots":{"desktop":"off"}}');
  const { deps, calls } = stubs();
  await handleHook({ ...base, hook_event_name: 'TaskCompleted', task_subject: 'x' }, deps);
  await handleHook({ ...base, hook_event_name: 'Stop' }, deps);
  await handleHook({ ...base, hook_event_name: 'SessionEnd', reason: 'exit' }, deps);
  assert.equal(calls.capture, 0);
  assert.equal(calls.ingest.length, 2);
  assert.equal(readEvents(today()).find((e) => e.event === 'SessionEnd').reason, 'exit');
});

test('a failing capture still records the event and logs the error', async () => {
  tmpHome();
  const { deps } = stubs();
  deps.capture = async () => { throw new Error('boom'); };
  await handleHook({ ...base, hook_event_name: 'TaskCompleted', task_subject: 'x' }, deps);
  assert.deepEqual(readEvents(today()).map((e) => e.event), ['TaskCompleted']);
  const log = readFileSync(paths().errorLog, 'utf8');
  assert.match(log, /TaskCompleted .*boom/);
});

test('unknown input writes nothing', async () => {
  tmpHome();
  const { deps, calls } = stubs();
  await handleHook({}, deps);
  await handleHook({ hook_event_name: 'Nope' }, deps);
  await handleHook(null, deps);
  assert.ok(!existsSync(paths().eventsDir) || readdirSync(paths().eventsDir).length === 0);
  assert.equal(calls.capture, 0);
});

function runHook(stdin, env) {
  return spawnSync(process.execPath, [join(APP, 'hook.js')], {
    input: stdin,
    env: { ...process.env, CLAUDEHOUSE_NO_SHOTS: '1', ...env },
    encoding: 'utf8',
    timeout: 15000,
  });
}

test('hook.js process: exit 0 and silent stdout for any input', () => {
  const { home, claude } = tmpHome();
  const env = { CLAUDEHOUSE_HOME: home, CLAUDE_CONFIG_DIR: claude };
  for (const input of ['', 'not json', '[1,2', '{"hook_event_name":"Nope"}']) {
    const r = runHook(input, env);
    assert.equal(r.status, 0, `input ${JSON.stringify(input)}`);
    assert.equal(r.stdout, '');
  }
  const ok = runHook(JSON.stringify({ ...base, hook_event_name: 'SessionStart', source: 'startup' }), env);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, '');
  const ev = readEvents(today());
  assert.equal(ev.at(-1).event, 'SessionStart');
  assert.equal(ev.at(-1).source, 'startup');

  const dir = mkdtempSync(join(tmpdir(), 'ch-unwritable-'));
  writeFileSync(join(dir, 'file'), 'x');
  const bad = runHook(JSON.stringify({ ...base, hook_event_name: 'Stop' }), { CLAUDEHOUSE_HOME: join(dir, 'file', 'home') });
  assert.equal(bad.status, 0);
  assert.equal(bad.stdout, '');
});
