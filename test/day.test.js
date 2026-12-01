import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { tmpHome, fixture, PNG_B } from './helpers.js';
import { paths } from '../plugin/app/lib/paths.js';
import { ingestTranscript } from '../plugin/app/lib/scan.js';
import { appendEvent, saveShot, addNote } from '../plugin/app/lib/store.js';
import { buildDay, buildRange, weekOf, listDays, listProjects, sessionRows, sessionDetail } from '../plugin/app/lib/day.js';

const BEZ = '22222222-2222-4222-8222-222222222222';
const MID = '44444444-4444-4444-8444-444444444444';

before(async () => {
  tmpHome();
  for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) {
    assert.ok(await ingestTranscript(fixture(`${f}.jsonl`)));
  }
});

const prompts = (d) => d.timeline.filter((e) => e.kind === 'turn').map((e) => e.prompt);

test('session crossing midnight lands on both days, each turn on its own day', () => {
  const d1 = buildDay('2026-12-01');
  const d2 = buildDay('2026-12-02');
  assert.ok(prompts(d1).includes('Before midnight'));
  assert.ok(!prompts(d1).includes('After midnight'));
  assert.ok(prompts(d2).includes('After midnight'));
  assert.ok(!prompts(d2).includes('Before midnight'));
  assert.ok(d1.sessions.some((s) => s.id === MID));
  assert.ok(d2.sessions.some((s) => s.id === MID));
  assert.equal(d2.totals.sessions, 1);
  assert.equal(d2.totals.prompts, 1);
  assert.equal(d2.sessions[0].activeMs, 60000);
});

test('day totals, ordering, projects', () => {
  const d = buildDay('2026-12-01');
  assert.equal(d.date, '2026-12-01');
  assert.equal(d.demo, false);
  assert.equal(d.totals.tasksDone, 2);
  assert.equal(d.totals.sessions, 5);
  const ts = d.timeline.map((e) => Date.parse(e.ts));
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
  const acme = d.projects.find((p) => p.name === 'acme-shop');
  assert.equal(acme.sessions, 3);
  const pr = d.projects.map((p) => p.prompts);
  assert.deepEqual(pr, [...pr].sort((a, b) => b - a));
  assert.equal(d.totals.shots, 2);
  assert.ok(d.shots.every((s) => s.sessionId && s.projectName));
  const imgTurn = d.timeline.find((e) => e.kind === 'turn' && e.prompt === 'Check the homepage');
  assert.equal(imgTurn.shots.length, 1);
  assert.ok(imgTurn.shots[0].file);
});

test('hook shot attaches to the matching task, notes appear', () => {
  const shot = saveShot(Buffer.from(PNG_B, 'base64'), 'image/png', '2026-12-01T02:30:05.000Z', 'desktop', 'Build nav');
  appendEvent({ ts: '2026-12-01T02:30:05.000Z', event: 'shot', trigger: 'task', taskSubject: 'Build nav', sessionId: BEZ, cwd: 'C:\\Users\\dev\\sites\\bez-agency', shot });
  const stopShot = { ...shot, id: 'ffffffffffffffff', source: 'desktop', label: 'End of turn' };
  appendEvent({ ts: '2026-12-01T02:31:30.000Z', event: 'shot', trigger: 'stop', sessionId: BEZ, cwd: 'C:\\x', shot: stopShot });
  appendEvent({ ts: '2026-12-01T05:00:00.000Z', event: 'shot', trigger: 'stop', sessionId: 'unknown-session', cwd: '/x/lonely', shot: { ...shot, id: 'eeeeeeeeeeeeeeee' } });
  addNote({ ts: '2026-12-01T03:00:00Z', text: 'Sent preview link to client', project: 'acme-shop', shot: null });
  const d = buildDay('2026-12-01');
  const nav = d.timeline.find((e) => e.kind === 'task' && e.subject === 'Build nav');
  assert.equal(nav.shots.length, 1);
  assert.equal(nav.status, 'completed');
  const turn = d.timeline.find((e) => e.kind === 'turn' && e.sessionId === BEZ && e.prompt === 'Build the nav and footer');
  assert.ok(turn.shots.some((s) => s.id === 'ffffffffffffffff'));
  const note = d.timeline.find((e) => e.kind === 'note');
  assert.equal(note.text, 'Sent preview link to client');
  assert.ok(d.shots.some((s) => s.id === 'eeeeeeeeeeeeeeee'));
  assert.ok(!d.timeline.some((e) => e.shots.some((s) => s.id === 'eeeeeeeeeeeeeeee')));
});

test('empty day, lists, detail', () => {
  const e = buildDay('2020-01-01');
  assert.equal(e.totals.sessions, 0);
  assert.deepEqual(e.timeline, []);
  assert.deepEqual(e.shots, []);
  assert.deepEqual(e.sessions, []);
  assert.deepEqual(e.projects, []);
  const days = listDays();
  assert.equal(days[0].date, '2026-12-02');
  assert.equal(days[1].date, '2026-12-01');
  const projects = listProjects();
  assert.ok(projects.find((p) => p.name === 'acme-shop').sessions === 3);
  const rows = sessionRows();
  assert.equal(rows.length, 5);
  assert.equal(rows[0].id, MID);
  assert.equal(sessionDetail('nope'), null);
  const det = sessionDetail(BEZ);
  assert.equal(det.session.id, BEZ);
  assert.ok(det.hookShots.length >= 2);
});

test('demo flag comes from config', () => {
  writeFileSync(paths().config, '{"demo":true}');
  assert.equal(buildDay('2026-12-01').demo, true);
  writeFileSync(paths().config, '{}');
});

test('weekOf gives the Monday-to-Sunday week', () => {
  assert.deepEqual(weekOf('2026-12-01'), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(weekOf('2026-11-30'), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(weekOf('2026-12-06'), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(weekOf('2027-01-01'), { from: '2026-12-28', to: '2027-01-03' });
  assert.throws(() => weekOf('nope'), RangeError);
});

test('buildRange sums days without double counting', () => {
  const r = buildRange('2026-11-30', '2026-12-06');
  const d1 = buildDay('2026-12-01');
  const d2 = buildDay('2026-12-02');
  assert.equal(r.days.length, 7);
  assert.deepEqual(r.days.map((d) => d.date)[0], '2026-11-30');
  assert.equal(r.days[6].date, '2026-12-06');
  assert.equal(r.totals.activeDays, 2);
  assert.equal(r.totals.prompts, d1.totals.prompts + d2.totals.prompts);
  assert.equal(r.totals.tasksDone, d1.totals.tasksDone + d2.totals.tasksDone);
  assert.equal(r.totals.activeMs, d1.totals.activeMs + d2.totals.activeMs);
  // The session that crosses midnight is on both days but is one session.
  assert.equal(r.totals.sessions, d1.totals.sessions + d2.totals.sessions - 1);
  const acme = r.projects.find((p) => p.name === 'acme-shop');
  assert.equal(acme.days, 2);
  assert.equal(acme.sessions, 3);
  assert.ok(r.done.some((t) => t.subject === 'Build nav' && t.date === '2026-12-01'));
  assert.ok(r.open.some((t) => t.subject === 'Build footer'));
  assert.equal(r.done.length, r.totals.tasksDone);
  assert.equal(r.done.length + r.open.length, r.totals.tasksTotal);
  const empty = buildRange('2020-01-06', '2020-01-12');
  assert.equal(empty.totals.activeDays, 0);
  assert.deepEqual(empty.projects, []);
});

test('buildRange refuses bad ranges', () => {
  assert.throws(() => buildRange('2026-12-02', '2026-12-01'), RangeError);
  assert.throws(() => buildRange('2026-01-01', '2026-12-01'), RangeError);
  assert.throws(() => buildRange('abc', '2026-12-01'), RangeError);
  assert.throws(() => buildRange('2026-13-45', '2026-12-01'), RangeError);
  assert.equal(buildRange('2026-12-01', '2026-12-01').days.length, 1);
});
