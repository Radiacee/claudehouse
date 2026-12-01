// What the worklog plugin's hooks do. Every step is isolated; failures go to the error log, never to Claude.
import { appendFileSync } from 'node:fs';
import { paths } from './paths.js';
import { loadConfig } from './config.js';
import { appendEvent, readState, writeState } from './store.js';
import { shouldCapture, captureDesktop } from './screenshot.js';
import { ingestTranscript } from './scan.js';

export const HOOK_EVENTS = ['SessionStart', 'TaskCreated', 'TaskCompleted', 'Stop', 'SessionEnd'];
const STOP_STATE = 'stop-shots';

export function logError(event, err) {
  try {
    const msg = err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : String(err);
    appendFileSync(paths().errorLog, `${new Date().toISOString()} ${event} ${msg}\n`);
  } catch { /* nowhere left to report */ }
}

function str(v) {
  return typeof v === 'string' && v ? v : undefined;
}

export async function handleHook(input, deps = {}) {
  if (!input || typeof input !== 'object') return;
  const event = input.hook_event_name;
  if (!HOOK_EVENTS.includes(event)) return;
  const capture = deps.capture || captureDesktop;
  const ingest = deps.ingest || ingestTranscript;
  const now = deps.now || (() => new Date());
  const env = deps.env || process.env;

  const step = async (fn) => {
    try { return await fn(); } catch (err) { logError(event, err); return undefined; }
  };

  const config = await step(() => loadConfig());
  const sessionId = str(input.session_id) || null;
  const cwd = str(input.cwd) || null;
  const transcriptPath = str(input.transcript_path);
  const task = {
    taskId: input.task_id !== undefined && input.task_id !== null ? String(input.task_id) : undefined,
    taskSubject: str(input.task_subject),
    taskDescription: str(input.task_description),
  };
  const rec = { ts: now().toISOString(), event, sessionId, cwd, transcriptPath, ...task, source: str(input.source), reason: str(input.reason) };
  for (const k of Object.keys(rec)) if (rec[k] === undefined) delete rec[k];

  await step(() => appendEvent(rec));

  if (event === 'TaskCompleted' && config) {
    const go = await step(() => shouldCapture('TaskCompleted', config, undefined, now().getTime(), env));
    if (go) {
      const shot = await step(() => capture({ ts: now().toISOString(), label: task.taskSubject || 'Task completed' }));
      if (shot) {
        const ev = { ts: shot.ts || now().toISOString(), event: 'shot', sessionId, cwd, trigger: 'task', ...task, shot };
        for (const k of Object.keys(ev)) if (ev[k] === undefined) delete ev[k];
        await step(() => appendEvent(ev));
      }
    }
  }

  if (event === 'Stop' && config) {
    const state = (await step(() => readState(STOP_STATE))) || {};
    const key = sessionId || 'unknown';
    const nowMs = now().getTime();
    const go = await step(() => shouldCapture('Stop', config, state[key], nowMs, env));
    if (go) {
      await step(() => {
        // record the attempt first so a missing capture tool is not retried every turn
        const next = {};
        for (const [k, v] of Object.entries(state)) if (nowMs - v < 86400000) next[k] = v;
        next[key] = nowMs;
        writeState(STOP_STATE, next);
      });
      const shot = await step(() => capture({ ts: now().toISOString(), label: 'End of turn' }));
      if (shot) await step(() => appendEvent({ ts: shot.ts || now().toISOString(), event: 'shot', sessionId, cwd, trigger: 'stop', shot }));
    }
  }

  if ((event === 'Stop' || event === 'SessionEnd') && transcriptPath) {
    await step(() => ingest(transcriptPath));
  }
}
