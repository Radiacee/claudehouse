import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tmpHome, fixture } from './helpers.js';
import { readSession, listSessions } from '../plugin/app/lib/store.js';
import { buildDay } from '../plugin/app/lib/day.js';
import { importClaudeAiExport } from '../plugin/app/lib/import-claude-ai.js';

test('imports conversations from an unzipped claude.ai export', () => {
  tmpHome();
  const r = importClaudeAiExport(fixture('claude-ai-export'));
  assert.deepEqual(r, { imported: 2, skipped: 2 });
  const a = readSession('claude-ai-conv-0001');
  assert.equal(a.source, 'claude-ai');
  assert.equal(a.projectName, 'Client emails');
  assert.equal(a.projectPath, '');
  assert.equal(a.title, 'Black Friday email copy');
  assert.equal(a.turns.length, 2);
  assert.equal(a.turns[0].prompt, 'Write three subject lines for the Black Friday email');
  assert.match(a.turns[0].reply, /40% off, today only/);
  assert.equal(a.turns[1].prompt, 'Make the second one\nmore playful');
  assert.equal(a.turns[1].reply, 'Our biggest drop (yes, really)');
  assert.equal(a.transcript, null);
  assert.deepEqual(a.tasks, []);
  const b = readSession('claude-ai-conv-0002');
  assert.equal(b.projectName, 'Claude chats');
  assert.equal(b.title, 'What is a good line height for body text in email?');
  assert.equal(listSessions().length, 2);
  assert.ok(buildDay('2026-11-28').sessions.some((s) => s.id === 'claude-ai-conv-0001'));
  assert.ok(buildDay('2026-11-29').sessions.some((s) => s.id === 'claude-ai-conv-0002'));
  // the file path itself works too, and re-import does not duplicate
  assert.equal(importClaudeAiExport(fixture('claude-ai-export/conversations.json')).imported, 2);
  assert.equal(listSessions().length, 2);
});

test('zip and missing paths', () => {
  tmpHome();
  const dir = mkdtempSync(join(tmpdir(), 'ch-imp-'));
  const zip = join(dir, 'export.zip');
  writeFileSync(zip, 'PK');
  assert.throws(() => importClaudeAiExport(zip), { message: 'Unzip the export first, then pass the folder.' });
  assert.throws(() => importClaudeAiExport(join(dir, 'missing')));
  assert.throws(() => importClaudeAiExport(dir));
  const bad = join(dir, 'conversations.json');
  writeFileSync(bad, '{"not":"an array"}');
  assert.throws(() => importClaudeAiExport(dir));
});
