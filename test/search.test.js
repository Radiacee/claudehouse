import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tmpHome, fixture } from './helpers.js';
import { ingestTranscript } from '../plugin/app/lib/scan.js';
import { addNote } from '../plugin/app/lib/store.js';
import { searchAll, searchTerms, snippet } from '../plugin/app/lib/search.js';

before(async () => {
  tmpHome();
  for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) assert.ok(await ingestTranscript(fixture(`${f}.jsonl`)));
  addNote({ ts: '2026-12-01T03:00:00.000Z', text: 'Sent the hero preview to the client', project: 'acme-shop', shot: null });
});

const titles = (r) => r.results.map((x) => x.title);

test('finds prompts, case-insensitively, newest first', () => {
  const r = searchAll('HERO');
  assert.ok(titles(r).includes('Build the hero section from the Figma file'));
  assert.ok(r.results.some((x) => x.kind === 'note'));
  assert.equal(r.total, r.results.length);
  const times = r.results.map((x) => Date.parse(x.ts));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  const turn = r.results.find((x) => x.kind === 'turn' && x.title.startsWith('Build the hero'));
  assert.equal(turn.projectName, 'acme-shop');
  assert.equal(turn.date, '2026-12-01');
  assert.equal(turn.key, 't:11111111-1111-4111-8111-111111111111:0');
});

test('every word must match, and a match outside the prompt gets a snippet', () => {
  assert.equal(searchAll('hero zebra').total, 0);
  const r = searchAll('theme check');
  const hit = r.results.find((x) => x.kind === 'turn');
  assert.ok(hit, 'reply text is searched');
  assert.equal(hit.field, 'reply');
  assert.ok(hit.snippet.includes('theme check'));
  const file = searchAll('hero.liquid').results.find((x) => x.kind === 'turn');
  assert.ok(file, 'changed files are searched');
});

test('tasks, notes and project filter', () => {
  const tasks = searchAll('build nav').results.filter((x) => x.kind === 'task');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'completed');
  assert.equal(tasks[0].key, 'k:22222222-2222-4222-8222-222222222222:1');
  assert.ok(searchAll('preview client').results.every((x) => x.kind === 'note'));
  assert.ok(searchAll('build', { project: 'bez-agency' }).results.every((x) => x.projectName === 'bez-agency'));
  assert.ok(searchAll('build', { project: 'bez-agency' }).total > 0);
  assert.equal(searchAll('build', { project: 'nope' }).total, 0);
});

test('markup comes back as plain text, empty and odd queries are safe', () => {
  const r = searchAll('<script>alert(1)</script>');
  assert.ok(r.results.some((x) => x.title.includes('<script>alert(1)</script>')));
  for (const q of ['', '   ', null, undefined]) assert.deepEqual(searchAll(q).results, []);
  assert.equal(searchAll('.*').total, 0);
  assert.ok(searchAll('(').results.every((x) => `${x.title} ${x.snippet}`.includes('(')), 'a bracket is matched literally, not as a pattern');
  assert.equal(searchTerms('a b c d e f g h i j').length, 8);
  assert.deepEqual(searchTerms('Hero  hero HERO'), ['hero']);
});

test('limit truncates and reports the full count', () => {
  const all = searchAll('e');
  assert.ok(all.total > 2);
  const some = searchAll('e', { limit: 2 });
  assert.equal(some.results.length, 2);
  assert.equal(some.total, all.total);
  assert.equal(some.truncated, true);
});

test('snippet cuts around the first match', () => {
  const text = `${'a '.repeat(200)}needle ${'b '.repeat(200)}`;
  const s = snippet(text, ['needle'], 20);
  assert.ok(s.includes('needle'));
  assert.ok(s.startsWith('…') && s.endsWith('…'));
  assert.ok(s.length < 60);
  assert.equal(snippet('nothing here', ['zzz']), null);
});
