import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { tmpHome, fixture, PNG_A, PNG_B } from './helpers.js';
import { parseTranscript, cleanPrompt, PARSER_VERSION } from '../plugin/app/lib/transcript.js';

tmpHome();

const sha = (b64) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex').slice(0, 16);

test('basic transcript (half-written last line, garbage in the middle)', async () => {
  const s = await parseTranscript(fixture('basic.jsonl'));
  assert.equal(s.id, '11111111-1111-4111-8111-111111111111');
  assert.equal(s.turns.length, 2);
  assert.equal(s.turns[0].prompt, 'Build the hero section from the Figma file');
  assert.equal(s.turns[0].reply, 'Hero section is built and passes theme check.');
  assert.deepEqual(s.turns[0].tools, { Write: 1, Bash: 1 });
  assert.deepEqual(s.turns[0].files, ['sections/hero.liquid']);
  assert.ok(s.turns[1].prompt.includes('<script>alert(1)</script>'));
  assert.deepEqual(s.turns[1].tools, { Edit: 1 });
  assert.equal(s.projectName, 'acme-shop');
  assert.equal(s.projectPath, '/Users/dev/sites/acme-shop');
  assert.equal(s.gitBranch, 'main');
  assert.equal(s.title, 'Build the hero section from the Figma file');
  assert.deepEqual(s.models, ['claude-opus-5-5']);
  assert.equal(s.startedAt, '2026-12-01T01:00:00.000Z');
  assert.equal(s.endedAt, '2026-12-01T01:21:00.000Z');
  assert.equal(s.activeMs, 120000);
  assert.deepEqual(s.stats, { prompts: 2, toolCalls: 3, filesTouched: 1, tasksTotal: 0, tasksDone: 0, shots: 0 });
  assert.equal(s.turns[1].endedAt, '2026-12-01T01:21:00.000Z');
  assert.equal(s.source, 'claude-code');
  assert.equal(s.v, 1);
});

test('tasks transcript', async () => {
  const s = await parseTranscript(fixture('tasks.jsonl'));
  assert.equal(s.projectName, 'bez-agency');
  assert.equal(s.title, 'Bez Agency nav and footer');
  assert.deepEqual(s.tasks.map((t) => t.id), ['1', '2']);
  assert.equal(s.tasks[0].status, 'completed');
  assert.equal(s.tasks[0].completedAt, '2026-12-01T02:30:00.000Z');
  assert.equal(s.tasks[0].subject, 'Build nav');
  assert.equal(s.tasks[1].status, 'pending');
  assert.equal(s.tasks[1].completedAt, null);
  assert.deepEqual(s.turns.map((t) => t.prompt), ['Build the nav and footer', '/worklog:today']);
  assert.equal(s.stats.tasksDone, 1);
  assert.equal(s.stats.tasksTotal, 2);
});

test('TodoWrite transcript', async () => {
  const s = await parseTranscript(fixture('todos.jsonl'));
  assert.deepEqual(s.tasks.map((t) => t.id), ['todo-1', 'todo-2']);
  assert.deepEqual(s.tasks.map((t) => t.status), ['completed', 'in_progress']);
  assert.equal(s.tasks[0].completedAt, '2026-12-01T01:40:00.000Z');
  assert.equal(s.tasks[0].createdAt, '2026-12-01T01:30:10.000Z');
});

test('images from tool results and pasted prompts', async () => {
  const calls = [];
  const saveShot = (buf, mime, ts, source, label) => {
    const id = createHash('sha256').update(buf).digest('hex').slice(0, 16);
    calls.push({ id, source, label });
    return { id, file: 'd/' + id + '.png', mime, ts, source, label };
  };
  const s = await parseTranscript(fixture('images.jsonl'), { saveShot });
  assert.equal(s.shots.length, 2);
  const a = s.shots.find((x) => x.id === sha(PNG_A));
  const b = s.shots.find((x) => x.id === sha(PNG_B));
  assert.equal(a.source, 'transcript');
  assert.equal(a.label, 'mcp__claude-in-chrome__computer');
  assert.equal(a.turn, 0);
  assert.equal(b.source, 'pasted');
  assert.equal(b.label, 'Pasted image');
  assert.equal(b.turn, 1);
  assert.equal(s.turns[1].prompt, 'Match this design');
  assert.ok(s.turns[1].shots.includes(a.id));
  assert.ok(s.turns[1].shots.includes(b.id));
  assert.equal(s.turns[0].shots.length, 1);
  assert.equal(s.stats.shots, 2);
  assert.ok(calls.length >= 3);
});

test('images without saveShot are not recorded', async () => {
  const s = await parseTranscript(fixture('images.jsonl'));
  assert.equal(s.shots.length, 0);
  assert.equal(s.turns.length, 2);
});

test('cleanPrompt', () => {
  assert.equal(cleanPrompt('<system-reminder>x</system-reminder>'), null);
  assert.equal(cleanPrompt('<bash-input>ls</bash-input>'), '! ls');
  assert.equal(cleanPrompt('a'.repeat(3000)).length, 2000);
  assert.ok(cleanPrompt('a'.repeat(3000)).endsWith('…'));
  assert.equal(cleanPrompt('<command-name>/worklog:note</command-name><command-args>hi there</command-args>'), '/worklog:note hi there');
  assert.equal(cleanPrompt('<local-command-stdout>x</local-command-stdout>'), null);
  assert.equal(cleanPrompt('[Request interrupted by user]'), null);
  assert.equal(cleanPrompt('<task-notification>x</task-notification>'), null);
  assert.equal(cleanPrompt('  hello <system-reminder>\nzz\n</system-reminder> '), 'hello');
});

test('real Claude Code 2.1.333 sample', { skip: !existsSync('/home/claude/ref/real-transcript-sample.jsonl') }, async () => {
  const s = await parseTranscript('/home/claude/ref/real-transcript-sample.jsonl');
  assert.equal(s.turns.length, 1);
  assert.equal(s.turns[0].prompt, 'Reply with the single word: ok');
  assert.equal(s.turns[0].error, true);
  assert.equal(s.models.length, 0);
  assert.equal(s.projectName, 'cc-probe');
});

test('empty and non-session files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ch-tr-'));
  const q = join(dir, 'q.jsonl');
  writeFileSync(q, '{"type":"queue-operation","operation":"enqueue","timestamp":"2026-12-01T00:00:00Z","sessionId":"x","content":"hi"}\n{"type":"queue-operation","operation":"dequeue","timestamp":"2026-12-01T00:00:01Z","sessionId":"x"}\n');
  assert.equal(await parseTranscript(q), null);
  const e = join(dir, 'e.jsonl');
  writeFileSync(e, '');
  assert.equal(await parseTranscript(e), null);
  await assert.rejects(parseTranscript(join(dir, 'missing.jsonl')));
});

test('id falls back to file basename', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ch-tr-'));
  const f = join(dir, 'abc-123.jsonl');
  writeFileSync(f, JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello' }, timestamp: '2026-12-01T00:00:00Z', cwd: '/x/y' }) + '\n');
  const s = await parseTranscript(f);
  assert.equal(s.id, 'abc-123');
  assert.equal(s.title, 'hello');
});

test('summaries Claude Code writes are not counted as prompts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ch-cont-'));
  const file = join(dir, '44444444-4444-4444-8444-444444444444.jsonl');
  const base = { isSidechain: false, cwd: '/Users/dev/sites/acme-shop', sessionId: '44444444-4444-4444-8444-444444444444' };
  const user = (ts, content, extra = {}) => JSON.stringify({ ...base, type: 'user', timestamp: ts, message: { role: 'user', content }, ...extra });
  const reply = (ts, text) => JSON.stringify({ ...base, type: 'assistant', timestamp: ts, message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }] } });
  writeFileSync(file, [
    user('2026-12-01T00:03:00.000Z', '<artifact-content-authored-by-others/>\nThis session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.'),
    user('2026-12-01T00:03:01.000Z', 'Summary of earlier work', { isCompactSummary: true }),
    user('2026-12-01T00:04:00.000Z', '<artifact-content-authored-by-others/>\nmake the time show the latest'),
    reply('2026-12-01T00:40:00.000Z', 'Done.'),
  ].join('\n') + '\n');
  const s = await parseTranscript(file);
  assert.equal(s.turns.length, 1);
  assert.equal(s.turns[0].prompt, 'make the time show the latest');
  assert.equal(s.turns[0].endedAt, '2026-12-01T00:40:00.000Z');
  assert.equal(s.parser, PARSER_VERSION);
});
