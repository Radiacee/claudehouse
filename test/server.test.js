import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { tmpHome, fixture } from './helpers.js';
import { paths } from '../plugin/app/lib/paths.js';
import { ingestTranscript } from '../plugin/app/lib/scan.js';
import { startServer } from '../plugin/app/lib/server.js';

let srv;
let base;
let port;

before(async () => {
  tmpHome();
  for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) await ingestTranscript(fixture(`${f}.jsonl`));
  writeFileSync(paths().config, JSON.stringify({ secretMarker: 'TOP-SECRET-CONFIG' }));
  const r = await startServer({ port: 0 });
  srv = r.server;
  port = r.port;
  base = `http://127.0.0.1:${port}`;
});

after(() => new Promise((res) => srv.close(res)));

function raw(path, { method = 'GET', host = `127.0.0.1:${port}`, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('health', async () => {
  const r = await fetch(`${base}/api/health`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/json; charset=utf-8/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.app, 'claudehouse');
  assert.equal(typeof j.version, 'string');
});

test('day, days, projects, sessions', async () => {
  const d = await (await fetch(`${base}/api/day/2026-12-01`)).json();
  assert.ok(d.totals.sessions >= 3);
  assert.equal((await fetch(`${base}/api/day/today`)).status, 200);
  assert.equal((await fetch(`${base}/api/day/abc`)).status, 400);
  assert.equal((await fetch(`${base}/api/sessions/nope`)).status, 404);
  const days = await (await fetch(`${base}/api/days`)).json();
  assert.ok(Array.isArray(days) && days.length >= 2);
  const projects = await (await fetch(`${base}/api/projects`)).json();
  assert.ok(projects.some((p) => p.name === 'acme-shop'));
  const sessions = await (await fetch(`${base}/api/sessions`)).json();
  assert.equal(sessions.length, 5);
  const one = await (await fetch(`${base}/api/sessions/${sessions[0].id}`)).json();
  assert.equal(one.session.id, sessions[0].id);
});

test('shots are served, traversal is refused', async () => {
  const d = await (await fetch(`${base}/api/day/2026-12-01`)).json();
  const shot = d.shots[0];
  const r = await fetch(`${base}/shots/${shot.file}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  for (const p of ['/shots/../config.json', '/shots/%2e%2e/config.json', '/shots/..%2fconfig.json', '/shots/2026-12-01/..%5c..%5cconfig.json', '/shots/%2fetc%2fpasswd']) {
    const x = await raw(p);
    assert.ok(x.status >= 400 && x.status < 500, `${p} -> ${x.status}`);
    assert.ok(!x.body.includes('TOP-SECRET-CONFIG'), p);
  }
  assert.equal((await fetch(`${base}/shots/2026-12-01/0000000000000000.png`)).status, 404);
});

test('foreign Host is rejected', async () => {
  const r = await raw('/api/health', { host: 'evil.example' });
  assert.equal(r.status, 403);
  const r2 = await raw('/api/day/2026-12-01', { host: 'evil.example:4777' });
  assert.equal(r2.status, 403);
  assert.equal((await raw('/api/health', { host: `localhost:${port}` })).status, 200);
});

test('notes API', async () => {
  const ok = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hi' }) });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  const today = await (await fetch(`${base}/api/day/today`)).json();
  assert.ok(today.timeline.some((e) => e.kind === 'note' && e.text === 'hi'));
  const plain = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"text":"hi"}' });
  assert.equal(plain.status, 415);
  const empty = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"  "}' });
  assert.equal(empty.status, 400);
  const long = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(5001) }) });
  assert.equal(long.status, 400);
  const bad = await fetch(`${base}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
  assert.equal(bad.status, 400);
  assert.equal((await fetch(`${base}/api/notes`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 405);
});

test('rescan', async () => {
  const r = await fetch(`${base}/api/rescan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(typeof j.total, 'number');
});

test('static files', async () => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.ok((await r.text()).includes('<div id="app"'));
  assert.equal((await fetch(`${base}/styles.css`)).status, 200);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/nope.txt`)).status, 404);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
});

test('search API', async () => {
  const r = await fetch(`${base}/api/search?q=${encodeURIComponent('hero section')}`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(j.total >= 1);
  assert.ok(j.results.some((x) => x.title === 'Build the hero section from the Figma file'));
  assert.deepEqual(j.terms, ['hero', 'section']);
  const none = await (await fetch(`${base}/api/search`)).json();
  assert.deepEqual(none.results, []);
  const markup = await (await fetch(`${base}/api/search?q=${encodeURIComponent('<script>')}`)).json();
  assert.ok(markup.total >= 1);
  const long = await fetch(`${base}/api/search?q=${'x'.repeat(5000)}`);
  assert.equal(long.status, 200);
  assert.ok((await long.json()).query.length <= 200);
});

test('range API', async () => {
  const r = await fetch(`${base}/api/range/2026-11-30/2026-12-06`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.days.length, 7);
  assert.ok(j.totals.prompts >= 5);
  assert.equal((await fetch(`${base}/api/range/2026-12-06/2026-11-30`)).status, 400);
  assert.equal((await fetch(`${base}/api/range/2026-01-01/2026-12-01`)).status, 400);
  assert.equal((await fetch(`${base}/api/range/abc/def`)).status, 400);
  assert.equal((await fetch(`${base}/api/range/2026-12-01`)).status, 400);
  assert.equal((await fetch(`${base}/api/range/2026-11-30/2026-12-06/extra`)).status, 400);
});
