// Stream-parses one Claude Code transcript (JSONL) into a SessionSummary.
// Unknown line types, unknown tools and unparseable lines are skipped; content never makes this throw.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { basename } from 'node:path';
import { projectNameFromPath } from './paths.js';
import { loadConfig } from './config.js';

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const NOISE_PREFIXES = ['<local-command-', '<bash-stdout>', '<bash-stderr>', '<task-notification>', '[Request interrupted'];
const STATUSES = new Set(['pending', 'in_progress', 'completed']);

function truncate(s, max) {
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 1)) + '…';
}

/** Turn raw prompt text into what the user typed, or null if it is not a real prompt. */
export function cleanPrompt(raw, max = 2000) {
  if (typeof raw !== 'string') return null;
  let t = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');
  const cmd = t.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (cmd) {
    const args = (t.match(/<command-args>([\s\S]*?)<\/command-args>/) || [])[1];
    t = cmd[1].trim() + (args && args.trim() ? ' ' + args.trim() : '');
  } else {
    const bash = t.match(/<bash-input>([\s\S]*?)<\/bash-input>/);
    if (bash) t = '! ' + bash[1].trim();
  }
  t = t.trim();
  if (!t) return null;
  if (NOISE_PREFIXES.some((p) => t.startsWith(p))) return null;
  return truncate(t, max);
}

function blocks(content) {
  return Array.isArray(content) ? content.filter((b) => b && typeof b === 'object') : [];
}

function toolResultText(content) {
  if (typeof content === 'string') return content;
  return blocks(content).filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
}

function imageBytes(block) {
  const src = block && block.source;
  if (!src || src.type !== 'base64' || typeof src.data !== 'string') return null;
  try {
    const buf = Buffer.from(src.data, 'base64');
    return buf.length ? { buf, mime: String(src.media_type || 'image/png') } : null;
  } catch {
    return null;
  }
}

function relPath(file, cwd) {
  let f = String(file).replace(/\\/g, '/');
  if (!cwd) return f;
  let c = String(cwd).replace(/\\/g, '/').replace(/\/+$/, '');
  const win = /^[A-Za-z]:\//.test(c);
  const fc = win ? f.toLowerCase() : f;
  const cc = win ? c.toLowerCase() : c;
  if (c && fc.startsWith(cc + '/')) f = f.slice(c.length + 1);
  return f;
}

const validTs = (ts) => typeof ts === 'string' && !Number.isNaN(Date.parse(ts));

/**
 * @param {string} filePath
 * @param {{saveShot?: Function, config?: object}} [opts]
 * @returns {Promise<object|null>} SessionSummary
 */
export async function parseTranscript(filePath, opts = {}) {
  await stat(filePath); // rejects for a missing file; the caller handles it
  const config = opts.config || loadConfig();
  const max = Number(config.textMaxChars) || 2000;
  const idleMs = (Number(config.idleGapMinutes) || 5) * 60000;
  const saveShot = typeof opts.saveShot === 'function' ? opts.saveShot : () => null;

  let sessionId = null;
  let cwd = null;
  let gitBranch = null;
  let entrypoint = null;
  let version = null;
  const titles = { custom: null, ai: null, summary: null };
  const models = [];
  const turns = [];
  let turn = null;
  let sawAssistant = false;
  const timestamps = [];
  const toolNames = new Map(); // tool_use id -> name
  const shots = [];
  const shotIds = new Set();
  let toolCalls = 0;
  // tasks
  const taskList = [];
  let taskCreates = 0;
  const pendingCreates = new Map(); // tool_use id -> task
  let todoList = [];
  const todoSeen = new Map(); // content -> { createdAt, completedAt }

  const addShot = (img, ts, source, label) => {
    if (!turn) return;
    let rec = null;
    try { rec = saveShot(img.buf, img.mime, ts, source, label); } catch { rec = null; }
    if (!rec || !rec.id) return;
    if (!shotIds.has(rec.id)) {
      shotIds.add(rec.id);
      shots.push({ ...rec, turn: turn.index });
    }
    if (!turn.shots.includes(rec.id)) turn.shots.push(rec.id);
  };

  const handleToolUse = (b, ts) => {
    const name = typeof b.name === 'string' ? b.name : 'unknown';
    const input = b.input && typeof b.input === 'object' ? b.input : {};
    if (typeof b.id === 'string') toolNames.set(b.id, name);
    toolCalls++;
    if (turn) {
      turn.tools[name] = (turn.tools[name] || 0) + 1;
      if (FILE_TOOLS.has(name)) {
        const fp = input.file_path || input.notebook_path;
        if (typeof fp === 'string' && fp) {
          const rel = relPath(fp, cwd);
          if (!turn.files.includes(rel)) turn.files.push(rel);
        }
      }
    }
    if (name === 'TaskCreate') {
      taskCreates++;
      const t = {
        id: String(taskCreates),
        subject: truncate(String(input.subject ?? ''), max),
        description: truncate(String(input.description ?? ''), max),
        status: 'pending',
        createdAt: ts,
        completedAt: null,
      };
      taskList.push(t);
      if (typeof b.id === 'string') pendingCreates.set(b.id, t);
    } else if (name === 'TaskUpdate') {
      const id = String(input.taskId ?? '');
      const i = taskList.findIndex((t) => t.id === id);
      if (i === -1) return;
      const t = taskList[i];
      if (input.status === 'deleted') { taskList.splice(i, 1); return; }
      if (typeof input.subject === 'string') t.subject = truncate(input.subject, max);
      if (typeof input.description === 'string') t.description = truncate(input.description, max);
      if (STATUSES.has(input.status)) {
        if (input.status === 'completed' && t.status !== 'completed') t.completedAt = ts;
        if (input.status !== 'completed') t.completedAt = null;
        t.status = input.status;
      }
    } else if (name === 'TodoWrite' && Array.isArray(input.todos)) {
      todoList = input.todos.filter((x) => x && typeof x === 'object').map((x, i) => {
        const content = String(x.content ?? '');
        let seen = todoSeen.get(content);
        if (!seen) { seen = { createdAt: ts, completedAt: null }; todoSeen.set(content, seen); }
        const status = STATUSES.has(x.status) ? x.status : 'pending';
        if (status === 'completed' && !seen.completedAt) seen.completedAt = ts;
        return {
          id: `todo-${i + 1}`,
          subject: truncate(content, max),
          description: '',
          status,
          createdAt: seen.createdAt,
          completedAt: status === 'completed' ? seen.completedAt : null,
        };
      });
    }
  };

  const handleLine = (l) => {
    if (!l || typeof l !== 'object' || Array.isArray(l)) return;
    if (typeof l.sessionId === 'string' && !sessionId) sessionId = l.sessionId;
    if (l.type === 'custom-title' && typeof l.customTitle === 'string') { titles.custom = l.customTitle; return; }
    if (l.type === 'ai-title' && typeof l.aiTitle === 'string') { titles.ai = l.aiTitle; return; }
    if (l.type === 'summary' && typeof l.summary === 'string') { titles.summary = l.summary; return; }
    if (l.type !== 'user' && l.type !== 'assistant') {
      if (!cwd && typeof l.cwd === 'string' && l.cwd) cwd = l.cwd;
      return;
    }
    if (!cwd && typeof l.cwd === 'string' && l.cwd) cwd = l.cwd;
    if (typeof l.gitBranch === 'string' && l.gitBranch) gitBranch = l.gitBranch;
    if (typeof l.entrypoint === 'string') entrypoint = l.entrypoint;
    if (typeof l.version === 'string') version = l.version;
    const ts = validTs(l.timestamp) ? new Date(l.timestamp).toISOString() : null;
    if (ts) timestamps.push(ts);
    const msg = l.message && typeof l.message === 'object' ? l.message : {};
    const content = msg.content;
    const side = l.isSidechain === true;

    if (l.type === 'user') {
      const bl = blocks(content);
      const hasToolResult = bl.some((b) => b.type === 'tool_result');
      if (!side && l.isMeta !== true && !hasToolResult) {
        let text = null;
        let images = [];
        if (typeof content === 'string') text = cleanPrompt(content, max);
        else if (Array.isArray(content)) {
          const texts = bl.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text);
          images = bl.filter((b) => b.type === 'image');
          if (texts.length || images.length) text = cleanPrompt(texts.join('\n'), max);
        }
        if (text !== null || images.length) {
          turn = {
            index: turns.length,
            startedAt: ts,
            endedAt: ts,
            prompt: text !== null ? text : '[image]',
            reply: '',
            tools: {},
            files: [],
            shots: [],
            error: false,
          };
          turns.push(turn);
          for (const b of images) {
            const img = imageBytes(b);
            if (img) addShot(img, ts, 'pasted', 'Pasted image');
          }
          return;
        }
      }
      if (turn && ts) turn.endedAt = ts;
      for (const b of bl) {
        if (b.type !== 'tool_result') continue;
        const created = pendingCreates.get(b.tool_use_id);
        if (created) {
          const m = toolResultText(b.content).match(/Task #(\w+)/);
          if (m) created.id = m[1];
          pendingCreates.delete(b.tool_use_id);
        }
        for (const ib of blocks(b.content)) {
          if (ib.type !== 'image') continue;
          const img = imageBytes(ib);
          if (img) addShot(img, ts, 'transcript', toolNames.get(b.tool_use_id) || 'image');
        }
      }
      return;
    }

    // assistant
    sawAssistant = true;
    if (typeof msg.model === 'string' && msg.model !== '<synthetic>' && !models.includes(msg.model)) models.push(msg.model);
    if (turn) {
      if (ts) turn.endedAt = ts;
      if (l.isApiErrorMessage === true) turn.error = true;
    }
    const bl = blocks(content);
    for (const b of bl) {
      if (b.type === 'tool_use') handleToolUse(b, ts);
    }
    if (turn && !side) {
      const texts = bl.filter((b) => b.type === 'text' && typeof b.text === 'string' && b.text.trim());
      if (texts.length) turn.reply = truncate(texts[texts.length - 1].text.trim(), max);
    }
  };

  const input = createReadStream(filePath, { encoding: 'utf8' });
  const rl = createInterface({ input, crlfDelay: Infinity });
  const done = new Promise((resolve, reject) => {
    input.on('error', reject);
    rl.on('close', resolve);
  });
  rl.on('line', (line) => {
    if (!line || line.charCodeAt(0) !== 123 /* { */) return;
    let obj;
    try { obj = JSON.parse(line); } catch { return; }
    try { handleLine(obj); } catch { /* never throw on content */ }
  });
  await done;

  if (!turns.length && !sawAssistant) return null;

  let activeMs = 0;
  for (let i = 1; i < timestamps.length; i++) {
    const gap = Date.parse(timestamps[i]) - Date.parse(timestamps[i - 1]);
    if (gap > 0 && gap <= idleMs) activeMs += gap;
  }
  const sorted = [...timestamps].sort();
  const tasks = [...taskList, ...todoList];
  const files = new Set(turns.flatMap((t) => t.files));
  const firstPrompt = turns.find((t) => t.prompt && t.prompt !== '[image]');
  const title = titles.custom || titles.ai || titles.summary
    || (firstPrompt ? truncate(firstPrompt.prompt.replace(/\s+/g, ' '), 80) : 'Untitled session');

  return {
    v: 1,
    id: sessionId || basename(filePath).replace(/\.jsonl$/i, ''),
    source: 'claude-code',
    projectPath: cwd || '',
    projectName: projectNameFromPath(cwd || ''),
    gitBranch,
    entrypoint,
    version,
    title,
    models,
    startedAt: sorted[0] || null,
    endedAt: sorted[sorted.length - 1] || null,
    activeMs,
    turns,
    tasks,
    shots,
    stats: {
      prompts: turns.length,
      toolCalls,
      filesTouched: files.size,
      tasksTotal: tasks.length,
      tasksDone: tasks.filter((t) => t.status === 'completed').length,
      shots: shots.length,
    },
    transcript: null,
  };
}
