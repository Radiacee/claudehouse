// Experimental: import a claude.ai data export (Settings > Privacy > Export data).
// The export format is not documented or verified; everything is read defensively.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { loadConfig } from './config.js';
import { writeSession } from './store.js';

const TURN_CAP_MS = 30 * 60000;

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function messageText(m) {
  if (typeof m.text === 'string' && m.text.trim()) return m.text;
  if (Array.isArray(m.content)) {
    return m.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
  }
  return '';
}

function iso(v) {
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const cut = (s, max) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

export function importClaudeAiExport(inputPath) {
  if (/\.zip$/i.test(String(inputPath))) throw new Error('Unzip the export first, then pass the folder.');
  const st = statSync(inputPath); // throws for a missing path
  const convFile = st.isDirectory() ? join(inputPath, 'conversations.json') : inputPath;
  if (!existsSync(convFile)) throw new Error(`No conversations.json found in ${inputPath}`);
  const conversations = readJson(convFile);
  if (!Array.isArray(conversations)) throw new Error('conversations.json is not a list of conversations; the export format may have changed.');

  const projects = new Map();
  const projFile = join(dirname(convFile), 'projects.json');
  try {
    const list = readJson(projFile);
    if (Array.isArray(list)) for (const p of list) if (p && p.uuid && typeof p.name === 'string') projects.set(p.uuid, p.name);
  } catch { /* projects are optional */ }

  const max = Number(loadConfig().textMaxChars) || 2000;
  let imported = 0;
  let skipped = 0;
  for (const c of conversations) {
    if (!c || typeof c !== 'object' || !Array.isArray(c.chat_messages) || !c.uuid) { skipped++; continue; }
    const msgs = c.chat_messages.filter((m) => m && typeof m === 'object');
    const turns = [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.sender !== 'human') continue;
      const prompt = messageText(m).trim();
      const startedAt = iso(m.created_at) || iso(c.created_at);
      if (!startedAt || (!prompt && !m.attachments && !m.files)) continue;
      const next = msgs[i + 1] && msgs[i + 1].sender === 'assistant' ? msgs[i + 1] : null;
      turns.push({
        index: turns.length,
        startedAt,
        endedAt: (next && iso(next.created_at)) || startedAt,
        prompt: cut(prompt || '[attachment]', max),
        reply: next ? cut(messageText(next).trim(), max) : '',
        tools: {}, files: [], shots: [], error: false,
      });
    }
    if (!turns.length) { skipped++; continue; }
    const name = typeof c.name === 'string' ? c.name.trim() : '';
    const activeMs = turns.reduce((a, t) => a + Math.min(TURN_CAP_MS, Math.max(0, Date.parse(t.endedAt) - Date.parse(t.startedAt))), 0);
    writeSession({
      v: 1,
      id: `claude-ai-${String(c.uuid).replace(/[^A-Za-z0-9._-]/g, '')}`,
      source: 'claude-ai',
      projectPath: '',
      projectName: (c.project_uuid && projects.get(c.project_uuid)) || 'Claude chats',
      gitBranch: null, entrypoint: 'claude.ai', version: null,
      title: name || cut(turns[0].prompt.replace(/\s+/g, ' '), 80) || 'Untitled chat',
      models: typeof c.model === 'string' ? [c.model] : [],
      startedAt: turns[0].startedAt,
      endedAt: turns[turns.length - 1].endedAt,
      activeMs,
      turns, tasks: [], shots: [],
      stats: { prompts: turns.length, toolCalls: 0, filesTouched: 0, tasksTotal: 0, tasksDone: 0, shots: 0 },
      transcript: null,
    });
    imported++;
  }
  return { imported, skipped };
}
