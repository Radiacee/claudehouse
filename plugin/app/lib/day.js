// Builds the dashboard's views (a day, all projects, all sessions) from stored summaries, hook events and notes.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { paths, localDate, projectNameFromPath } from './paths.js';
import { loadConfig } from './config.js';
import { listSessions, readSession, readEvents, readNotes } from './store.js';

const TURN_CAP_MS = 30 * 60000;
const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const byTs = (a, b) => (ms(a.ts) || 0) - (ms(b.ts) || 0);
const lastModel = (s) => (Array.isArray(s.models) && s.models.length ? s.models[s.models.length - 1] : null);
const projectKey = (s) => s.projectPath || s.projectName || 'unknown';

function turnDuration(t) {
  const d = ms(t.endedAt) - ms(t.startedAt);
  return Number.isFinite(d) && d > 0 ? Math.min(d, TURN_CAP_MS) : 0;
}

function taskDay(t) {
  return localDate(t.status === 'completed' && t.completedAt ? t.completedAt : t.createdAt);
}

function shotMap(s) {
  const m = new Map();
  for (const sh of s.shots || []) if (sh && sh.id) m.set(sh.id, sh);
  return m;
}

function strip(sh) {
  const { turn, ...rest } = sh; // eslint-disable-line no-unused-vars
  return rest;
}

/** DayView for a local date (YYYY-MM-DD). */
export function buildDay(date) {
  return buildDayFrom(date, listSessions(), loadConfig());
}

function buildDayFrom(date, allSessions, config) {
  const timeline = [];
  const sessions = [];
  const gallery = new Map(); // id -> shot with sessionId/projectName
  const byId = new Map();
  const projects = new Map();
  const files = new Set();
  const totals = { sessions: 0, prompts: 0, tasksDone: 0, tasksTotal: 0, filesTouched: 0, shots: 0, activeMs: 0 };

  const addGallery = (sh, sessionId, projectName) => {
    if (sh && sh.id && !gallery.has(sh.id)) gallery.set(sh.id, { ...strip(sh), sessionId, projectName });
  };
  const project = (s) => {
    const k = projectKey(s);
    if (!projects.has(k)) projects.set(k, { name: s.projectName || 'unknown', path: s.projectPath || '', sessions: 0, prompts: 0, tasksDone: 0, shots: 0, activeMs: 0, _shots: new Set() });
    return projects.get(k);
  };

  for (const s of allSessions) {
    const turns = (s.turns || []).filter((t) => t.startedAt && localDate(t.startedAt) === date);
    const tasks = (s.tasks || []).filter((t) => (t.completedAt || t.createdAt) && taskDay(t) === date);
    byId.set(s.id, { s, turnEntries: [], taskEntries: [] });
    if (!turns.length && !tasks.length) continue;
    const shots = shotMap(s);
    const entry = byId.get(s.id);
    const p = project(s);
    let activeMs = 0;
    for (const t of turns) {
      const tshots = (t.shots || []).map((id) => shots.get(id)).filter(Boolean).map(strip);
      const e = {
        kind: 'turn', key: `t:${s.id}:${t.index}`, ts: t.startedAt, endTs: t.endedAt, sessionId: s.id, projectName: s.projectName,
        prompt: t.prompt, reply: t.reply, tools: t.tools || {}, files: t.files || [], error: !!t.error, shots: tshots,
      };
      timeline.push(e);
      entry.turnEntries.push(e);
      for (const sh of tshots) { addGallery(sh, s.id, s.projectName); p._shots.add(sh.id); }
      for (const f of t.files || []) files.add(`${s.id}\n${f}`);
      activeMs += turnDuration(t);
    }
    for (const t of tasks) {
      const e = {
        kind: 'task', key: `k:${s.id}:${t.id}`, ts: t.status === 'completed' && t.completedAt ? t.completedAt : t.createdAt,
        sessionId: s.id, projectName: s.projectName, subject: t.subject, description: t.description, status: t.status, shots: [],
      };
      timeline.push(e);
      entry.taskEntries.push(e);
    }
    const done = tasks.filter((t) => t.status === 'completed').length;
    const starts = turns.map((t) => t.startedAt).concat(tasks.map((t) => t.createdAt)).filter(Boolean).sort();
    const ends = turns.map((t) => t.endedAt).concat(tasks.map((t) => t.completedAt || t.createdAt)).filter(Boolean).sort();
    sessions.push({
      id: s.id, source: s.source || 'claude-code', title: s.title, projectName: s.projectName, projectPath: s.projectPath || '',
      gitBranch: s.gitBranch ?? null, model: lastModel(s), startedAt: starts[0] || s.startedAt, endedAt: ends[ends.length - 1] || s.endedAt,
      activeMs, prompts: turns.length, tasksDone: done, tasksTotal: tasks.length,
    });
    p.sessions++;
    p.prompts += turns.length;
    p.tasksDone += done;
    p.activeMs += activeMs;
    totals.prompts += turns.length;
    totals.tasksDone += done;
    totals.tasksTotal += tasks.length;
    totals.activeMs += activeMs;
  }

  // Hook screenshots (desktop captures) for this day.
  for (const ev of readEvents(date)) {
    if (ev.event !== 'shot' || !ev.shot || !ev.shot.id) continue;
    const known = byId.get(ev.sessionId);
    const projectName = known ? known.s.projectName : projectNameFromPath(ev.cwd || '');
    let target = null;
    if (known) {
      if (ev.trigger === 'task' && ev.taskSubject) {
        target = known.taskEntries.find((e) => e.subject === ev.taskSubject) || null;
      }
      if (!target) {
        const cands = known.turnEntries.filter((e) => ms(e.ts) <= ms(ev.ts));
        target = cands.length ? cands[cands.length - 1] : null;
      }
    }
    if (target && !target.shots.some((x) => x.id === ev.shot.id)) target.shots.push(strip(ev.shot));
    addGallery(ev.shot, ev.sessionId || null, projectName);
    if (known && projects.has(projectKey(known.s))) projects.get(projectKey(known.s))._shots.add(ev.shot.id);
  }

  // Manual notes.
  for (const n of readNotes(date)) {
    const shots = n.shot && n.shot.id ? [strip(n.shot)] : [];
    timeline.push({ kind: 'note', key: `n:${n.ts}`, ts: n.ts, text: String(n.text ?? ''), projectName: n.project || null, shots });
    for (const sh of shots) addGallery(sh, null, n.project || 'Notes');
  }

  timeline.sort(byTs);
  const shots = [...gallery.values()].sort(byTs);
  totals.sessions = sessions.length;
  totals.filesTouched = files.size;
  totals.shots = shots.length;
  sessions.sort((a, b) => (ms(a.startedAt) || 0) - (ms(b.startedAt) || 0));
  const projectRows = [...projects.values()]
    .filter((p) => p.sessions > 0)
    .map(({ _shots, ...p }) => ({ ...p, shots: _shots.size }))
    .sort((a, b) => b.prompts - a.prompts || a.name.localeCompare(b.name));

  return {
    date,
    generatedAt: new Date().toISOString(),
    demo: !!config.demo,
    totals,
    projects: projectRows,
    sessions,
    timeline,
    shots,
  };
}

function allEventShots() {
  const out = [];
  let names = [];
  try { names = readdirSync(paths().eventsDir); } catch { return out; }
  for (const n of names) {
    const m = n.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/);
    if (!m) continue;
    for (const ev of readEvents(m[1])) if (ev.event === 'shot' && ev.shot && ev.shot.id) out.push(ev);
  }
  return out;
}

function allNotes() {
  let text = '';
  try { text = readFileSync(paths().notesFile, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    try { const v = JSON.parse(line); if (v && v.ts) out.push(v); } catch { /* skip */ }
  }
  return out;
}

/** Days with any activity, newest first. */
export function listDays() {
  const days = new Map();
  const day = (d) => {
    if (!days.has(d)) days.set(d, { date: d, _sessions: new Set(), prompts: 0, tasksDone: 0, _shots: new Set(), notes: 0 });
    return days.get(d);
  };
  for (const s of listSessions()) {
    const shots = shotMap(s);
    for (const t of s.turns || []) {
      if (!t.startedAt) continue;
      const d = day(localDate(t.startedAt));
      d._sessions.add(s.id);
      d.prompts++;
      for (const id of t.shots || []) if (shots.has(id)) d._shots.add(id);
    }
    for (const t of s.tasks || []) {
      if (!(t.completedAt || t.createdAt)) continue;
      const d = day(taskDay(t));
      d._sessions.add(s.id);
      if (t.status === 'completed') d.tasksDone++;
    }
  }
  for (const ev of allEventShots()) day(localDate(ev.ts))._shots.add(ev.shot.id);
  for (const n of allNotes()) {
    const d = day(localDate(n.ts));
    d.notes++;
    if (n.shot && n.shot.id) d._shots.add(n.shot.id);
  }
  return [...days.values()]
    .filter((d) => d.date !== 'unknown')
    .map((d) => ({ date: d.date, sessions: d._sessions.size, prompts: d.prompts, tasksDone: d.tasksDone, shots: d._shots.size }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Every project seen, most recently active first. */
export function listProjects() {
  const m = new Map();
  for (const s of listSessions()) {
    const k = projectKey(s);
    if (!m.has(k)) m.set(k, { name: s.projectName || 'unknown', path: s.projectPath || '', sessions: 0, prompts: 0, tasksDone: 0, shots: 0, firstAt: null, lastAt: null });
    const p = m.get(k);
    p.sessions++;
    p.prompts += (s.turns || []).length;
    p.tasksDone += (s.tasks || []).filter((t) => t.status === 'completed').length;
    p.shots += (s.shots || []).length;
    if (s.startedAt && (!p.firstAt || s.startedAt < p.firstAt)) p.firstAt = s.startedAt;
    if (s.endedAt && (!p.lastAt || s.endedAt > p.lastAt)) p.lastAt = s.endedAt;
  }
  return [...m.values()].sort((a, b) => (ms(b.lastAt) || 0) - (ms(a.lastAt) || 0));
}

function row(s) {
  return {
    id: s.id, source: s.source || 'claude-code', title: s.title, projectName: s.projectName, projectPath: s.projectPath || '',
    gitBranch: s.gitBranch ?? null, model: lastModel(s), startedAt: s.startedAt, endedAt: s.endedAt,
    activeMs: (s.turns || []).reduce((a, t) => a + turnDuration(t), 0),
    prompts: (s.turns || []).length,
    tasksDone: (s.tasks || []).filter((t) => t.status === 'completed').length,
    tasksTotal: (s.tasks || []).length,
    shots: (s.shots || []).length,
  };
}

/** All sessions, newest first, with all-time counts. */
export function sessionRows() {
  return listSessions().map(row).sort((a, b) => (ms(b.endedAt) || 0) - (ms(a.endedAt) || 0));
}

/** One session plus the desktop screenshots the hook took during it. */
export function sessionDetail(id) {
  const session = readSession(id);
  if (!session) return null;
  const hookShots = [];
  const start = ms(session.startedAt);
  const end = ms(session.endedAt);
  if (Number.isFinite(start)) {
    const seen = new Set();
    // Hook shots can arrive a little after the last transcript line; look one day past the end.
    const stop = (Number.isFinite(end) ? end : start) + 86400000;
    for (let t = start, i = 0; t <= stop + 86400000 && i < 400; t += 86400000, i++) {
      const d = localDate(t);
      if (seen.has(d)) continue;
      seen.add(d);
      for (const ev of readEvents(d)) {
        if (ev.event === 'shot' && ev.sessionId === id && ev.shot && ev.shot.id && !hookShots.some((x) => x.id === ev.shot.id)) {
          hookShots.push({ ...ev.shot, trigger: ev.trigger || null, taskSubject: ev.taskSubject || null });
        }
      }
    }
  }
  return { session, hookShots };
}

const DAY_MS = 86400000;
const MAX_RANGE_DAYS = 62;
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const utcDay = (d) => Date.parse(`${d}T00:00:00Z`);
const fromUtcDay = (t) => new Date(t).toISOString().slice(0, 10);

/** The Monday-to-Sunday week that contains a local date. */
export function weekOf(date) {
  if (!isDate(date)) throw new RangeError(`bad date: ${date}`);
  const t = utcDay(date);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return { from: fromUtcDay(t - dow * DAY_MS), to: fromUtcDay(t + (6 - dow) * DAY_MS) };
}

/** Totals for a run of days (at most 62): one row per day, per-project sums, and the tasks finished or still open. */
export function buildRange(from, to) {
  if (!isDate(from) || !isDate(to)) throw new RangeError('dates must look like 2026-12-01');
  const span = Math.round((utcDay(to) - utcDay(from)) / DAY_MS) + 1;
  if (span < 1) throw new RangeError('the range ends before it starts');
  if (span > MAX_RANGE_DAYS) throw new RangeError(`a range can cover at most ${MAX_RANGE_DAYS} days`);
  const all = listSessions();
  const config = loadConfig();
  const days = [];
  const projects = new Map();
  const sessionIds = new Set();
  const files = new Set();
  const done = [];
  const open = [];
  const notes = [];
  const totals = { sessions: 0, prompts: 0, tasksDone: 0, tasksTotal: 0, filesTouched: 0, shots: 0, activeMs: 0, activeDays: 0 };

  for (let i = 0; i < span; i++) {
    const date = fromUtcDay(utcDay(from) + i * DAY_MS);
    const d = buildDayFrom(date, all, config);
    days.push({
      date, sessions: d.totals.sessions, prompts: d.totals.prompts, tasksDone: d.totals.tasksDone, tasksTotal: d.totals.tasksTotal,
      shots: d.totals.shots, activeMs: d.totals.activeMs,
      projects: d.projects.map((p) => ({ name: p.name, prompts: p.prompts, activeMs: p.activeMs })),
    });
    if (d.timeline.length || d.shots.length) totals.activeDays++;
    totals.prompts += d.totals.prompts;
    totals.tasksDone += d.totals.tasksDone;
    totals.tasksTotal += d.totals.tasksTotal;
    totals.shots += d.totals.shots;
    totals.activeMs += d.totals.activeMs;
    for (const s of d.sessions) sessionIds.add(s.id);
    const sessionProject = new Map(d.sessions.map((s) => [s.id, s.projectPath || s.projectName || 'unknown']));
    for (const p of d.projects) {
      const k = p.path || p.name;
      if (!projects.has(k)) projects.set(k, { name: p.name, path: p.path, _sessions: new Set(), prompts: 0, tasksDone: 0, shots: 0, activeMs: 0, days: 0 });
      const agg = projects.get(k);
      agg.prompts += p.prompts;
      agg.tasksDone += p.tasksDone;
      agg.shots += p.shots;
      agg.activeMs += p.activeMs;
      agg.days++;
    }
    for (const s of d.sessions) {
      const agg = projects.get(sessionProject.get(s.id));
      if (agg) agg._sessions.add(s.id);
    }
    for (const e of d.timeline) {
      if (e.kind === 'turn') for (const f of e.files || []) files.add(`${e.sessionId}\n${f}`);
      else if (e.kind === 'task') (e.status === 'completed' ? done : open).push({ ts: e.ts, date, subject: e.subject, status: e.status, projectName: e.projectName, sessionId: e.sessionId, key: e.key });
      else if (e.kind === 'note') notes.push({ ts: e.ts, date, text: e.text, projectName: e.projectName });
    }
  }
  totals.sessions = sessionIds.size;
  totals.filesTouched = files.size;
  return {
    from, to,
    generatedAt: new Date().toISOString(),
    demo: !!config.demo,
    totals,
    days,
    projects: [...projects.values()]
      .map(({ _sessions, ...p }) => ({ ...p, sessions: _sessions.size }))
      .sort((a, b) => b.activeMs - a.activeMs || b.prompts - a.prompts || a.name.localeCompare(b.name)),
    done, open, notes,
  };
}

// exported for export.js / demo / search use
export { buildDayFrom, allNotes };
