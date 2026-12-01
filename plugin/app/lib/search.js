// Full-text search across everything in the work log: prompts, replies, changed files, tasks, notes, session titles.
import { listSessions } from './store.js';
import { localDate } from './paths.js';
import { allNotes } from './day.js';

const MAX_TERMS = 8;

export function searchTerms(query) {
  return [...new Set(String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean))].slice(0, MAX_TERMS);
}

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, max) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
const hasAll = (hay, terms) => terms.every((t) => hay.includes(t));

/** A short excerpt of `text` around the first term it contains, or null when it contains none. */
export function snippet(text, terms, radius = 90) {
  const t = flat(text);
  const low = t.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const i = low.indexOf(term);
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  if (at === -1) return null;
  const start = Math.max(0, at - radius);
  const end = Math.min(t.length, at + radius);
  return (start > 0 ? '…' : '') + t.slice(start, end).trim() + (end < t.length ? '…' : '');
}

/**
 * Search the whole store. Every term must appear somewhere in an entry (case-insensitive).
 * Returns { query, terms, total, truncated, results } with results newest first.
 */
export function searchAll(query, opts = {}) {
  const terms = searchTerms(query);
  const limit = Math.max(1, Math.min(500, Number(opts.limit) || 200));
  const project = opts.project ? String(opts.project) : null;
  const out = [];
  if (!terms.length) return { query: String(query ?? ''), terms, total: 0, truncated: false, results: [] };

  for (const s of listSessions()) {
    if (project && s.projectName !== project) continue;
    const base = { sessionId: s.id, sessionTitle: s.title || '', projectName: s.projectName || 'unknown', source: s.source || 'claude-code' };
    let hits = 0;
    for (const t of s.turns || []) {
      if (!t.startedAt) continue;
      const prompt = flat(t.prompt);
      const reply = flat(t.reply);
      const files = (t.files || []).join(' ');
      if (!hasAll(`${prompt}\n${reply}\n${files}`.toLowerCase(), terms)) continue;
      const title = cut(prompt, 240);
      let field = 'prompt';
      let snip = null;
      if (!terms.some((x) => title.toLowerCase().includes(x))) {
        for (const [name, text] of [['prompt', prompt], ['reply', reply], ['file', files]]) {
          snip = snippet(text, terms);
          if (snip) { field = name; break; }
        }
      }
      out.push({ ...base, kind: 'turn', key: `t:${s.id}:${t.index}`, ts: t.startedAt, date: localDate(t.startedAt), title, field, snippet: snip, shots: (t.shots || []).length });
      hits++;
    }
    for (const t of s.tasks || []) {
      const ts = t.status === 'completed' && t.completedAt ? t.completedAt : t.createdAt;
      if (!ts) continue;
      const subject = flat(t.subject);
      const desc = flat(t.description);
      if (!hasAll(`${subject}\n${desc}`.toLowerCase(), terms)) continue;
      const inSubject = terms.some((x) => subject.toLowerCase().includes(x));
      out.push({ ...base, kind: 'task', key: `k:${s.id}:${t.id}`, ts, date: localDate(ts), title: cut(subject, 240), field: inSubject ? 'subject' : 'description', snippet: inSubject ? null : snippet(desc, terms), status: t.status, shots: 0 });
      hits++;
    }
    if (!hits && s.startedAt && hasAll(`${flat(s.title)}\n${s.projectName || ''}\n${s.gitBranch || ''}`.toLowerCase(), terms)) {
      out.push({ ...base, kind: 'session', key: `s:${s.id}`, ts: s.startedAt, date: localDate(s.startedAt), title: cut(flat(s.title), 240), field: 'session', snippet: null, shots: (s.shots || []).length });
    }
  }

  for (const n of allNotes()) {
    if (project && n.project !== project) continue;
    const text = flat(n.text);
    if (!hasAll(`${text}\n${n.project || ''}`.toLowerCase(), terms)) continue;
    out.push({ kind: 'note', key: `n:${n.ts}`, ts: n.ts, date: localDate(n.ts), sessionId: null, sessionTitle: '', projectName: n.project || null, source: 'note', title: cut(text, 240), field: 'note', snippet: text.length > 240 ? snippet(text, terms) : null, shots: n.shot && n.shot.id ? 1 : 0 });
  }

  out.sort((a, b) => (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0));
  return { query: String(query ?? ''), terms, total: out.length, truncated: out.length > limit, results: out.slice(0, limit) };
}
