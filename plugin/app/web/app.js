// ClaudeHouse dashboard. Plain DOM, no dependencies.
// Every piece of user text is set with textContent (via el()); nothing is parsed as HTML.
(function () {
  'use strict';

  const STATIC = (typeof window !== 'undefined' && window.__CLAUDEHOUSE_STATIC__) || null;
  const SHOT_BASE = STATIC ? 'shots/' : '/shots/';
  const POLL_MS = 15000;
  const THEME_KEY = 'claudehouse-theme';
  const app = document.getElementById('app');

  const state = {
    route: null,
    lastJson: '',
    expanded: new Set(),
    filter: null, // project name filter on the day view
    noteDraft: '',
    lightbox: null,
    data: null,
  };

  // ---------- helpers ----------

  /** Create an element. Strings and numbers become text nodes, never HTML. */
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = String(v);
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(n.dataset, v);
        else n.setAttribute(k, v === true ? '' : String(v));
      }
    }
    append(n, kids);
    return n;
  }

  function append(n, kids) {
    for (const k of kids.flat(Infinity)) {
      if (k === null || k === undefined || k === false) continue;
      n.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
    }
    return n;
  }

  const pad = (n) => String(n).padStart(2, '0');

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function hhmm(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function dur(ms) {
    const m = Math.round((Number(ms) || 0) / 60000);
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h ${pad(m % 60)}m`.replace(/h 0(\d)m/, 'h $1m');
  }

  function parseDate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  }

  function shiftDate(s, days) {
    const d = parseDate(s);
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function longDate(s) {
    const d = parseDate(s);
    return {
      weekday: d.toLocaleDateString(undefined, { weekday: 'long' }),
      rest: d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }),
    };
  }

  function shortDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many || one + 's'}`;
  }

  function shotUrl(file) {
    return SHOT_BASE + String(file).split('/').map(encodeURIComponent).join('/');
  }

  // A stable, muted hue per project so the same project reads the same everywhere.
  function hue(name) {
    let h = 0;
    for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h % 360;
  }

  function projectDot(name) {
    const d = el('span', { class: 'dot', 'aria-hidden': 'true' });
    d.style.setProperty('--h', hue(name));
    return d;
  }

  async function getJSON(url) {
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  }

  // ---------- theme ----------

  function storedTheme() {
    try { return localStorage.getItem(THEME_KEY); } catch { return null; }
  }

  function effectiveTheme() {
    const t = document.documentElement.dataset.theme;
    if (t === 'light' || t === 'dark') return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    const btn = document.getElementById('theme');
    if (btn) btn.textContent = effectiveTheme() === 'dark' ? 'Light' : 'Dark';
  }

  function initTheme() {
    applyTheme(storedTheme());
    const btn = document.getElementById('theme');
    if (btn) {
      btn.addEventListener('click', () => {
        const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode */ }
        applyTheme(next);
      });
    }
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => applyTheme(document.documentElement.dataset.theme);
      if (mq.addEventListener) mq.addEventListener('change', onChange);
    }
  }

  // ---------- routing ----------

  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const [view, ...rest] = h.split('/');
    const arg = rest.join('/');
    if (!STATIC) {
      if (view === 'projects') return { view: 'projects' };
      if (view === 'sessions') return { view: 'sessions' };
      if (view === 'session' && arg) return { view: 'session', id: decodeURIComponent(arg) };
    }
    let date = view === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : null;
    if (STATIC) {
      const dates = Object.keys(STATIC.days || {});
      if (!date || !dates.includes(date)) date = STATIC.defaultDate || dates[0];
    } else if (!date) {
      date = todayStr();
    }
    return { view: 'day', date };
  }

  function markNav(view) {
    for (const a of document.querySelectorAll('[data-nav]')) {
      const on = a.dataset.nav === (view === 'session' ? 'sessions' : view);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }

  async function load(route) {
    if (route.view === 'day') {
      if (STATIC) return STATIC.days[route.date];
      return getJSON(`/api/day/${route.date}`);
    }
    if (route.view === 'projects') return getJSON('/api/projects');
    if (route.view === 'sessions') return getJSON('/api/sessions');
    if (route.view === 'session') {
      const r = await fetch(`/api/sessions/${encodeURIComponent(route.id)}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    }
    return null;
  }

  function comparable(data) {
    if (!data || typeof data !== 'object') return JSON.stringify(data);
    const { generatedAt, ...rest } = data; // eslint-disable-line no-unused-vars
    return JSON.stringify(rest);
  }

  async function show(opts = {}) {
    const route = parseRoute();
    const same = state.route && JSON.stringify(state.route) === JSON.stringify(route);
    if (!same) {
      state.filter = null;
      state.expanded.clear();
    }
    state.route = route;
    markNav(route.view);
    let data;
    try {
      data = await load(route);
    } catch (err) {
      if (opts.quiet) return;
      render(errorView());
      return;
    }
    if (JSON.stringify(state.route) !== JSON.stringify(route)) return; // navigated meanwhile
    const json = comparable(data);
    if (opts.quiet && json === state.lastJson) return;
    if (opts.quiet && app.contains(document.activeElement) && document.activeElement.closest('.note-form')) return;
    state.lastJson = json;
    state.data = data;
    paintView(opts.quiet || same);
  }

  /** Draw the current view from the data already loaded. */
  function paintView(keepScroll) {
    const route = state.route;
    const data = state.data;
    const y = window.scrollY;
    if (route.view === 'day') render(dayView(data, route.date));
    else if (route.view === 'projects') render(projectsView(data));
    else if (route.view === 'sessions') render(sessionsView(data));
    else if (route.view === 'session') render(data ? sessionView(data) : missingSession());
    window.scrollTo(0, keepScroll ? y : 0);
  }

  function render(node) {
    app.replaceChildren(node);
  }

  // ---------- shared pieces ----------

  function thumbs(shots, all, cls) {
    if (!shots || !shots.length) return null;
    const list = el('div', { class: `shots ${cls || ''} n${Math.min(shots.length, 4)}` });
    for (const s of shots) {
      const i = all.findIndex((x) => x.id === s.id);
      list.appendChild(el('button', {
        type: 'button', class: 'shot', title: friendly(s.label) || 'Screenshot',
        onclick: () => openLightbox(all, i < 0 ? 0 : i, i < 0 ? [s] : null),
      },
      el('img', { src: shotUrl(s.file), alt: friendly(s.label) || 'Screenshot', loading: 'lazy', decoding: 'async' }),
      sourceTag(s)));
    }
    return list;
  }

  function sourceTag(s) {
    const names = { desktop: 'Desktop', pasted: 'Pasted', manual: 'Added', demo: 'Mock', transcript: null };
    const t = names[s.source];
    return t ? el('span', { class: 'shot-tag', text: t }) : null;
  }

  /** "mcp__figma__get_screenshot" -> "get_screenshot (figma)"; plain names stay as they are. */
  function friendly(n) {
    return String(n || '').replace(/^mcp__(.+?)__(.+)$/, '$2 ($1)').replace(/\(claude-in-chrome\)$/, '(Chrome)');
  }

  function toolChips(tools) {
    const entries = Object.entries(tools || {}).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return null;
    const short = friendly;
    return el('ul', { class: 'chips', 'aria-label': 'Tools used' },
      entries.map(([n, c]) => el('li', { class: 'chip', title: n }, short(n), c > 1 ? el('span', { class: 'count', text: `×${c}` }) : null)));
  }

  function fileList(files, key) {
    if (!files || !files.length) return null;
    const open = state.expanded.has(`${key}:files`);
    const shown = open ? files : files.slice(0, 4);
    const ul = el('ul', { class: 'files', 'aria-label': 'Files changed' }, shown.map((f) => el('li', { title: f, text: f })));
    if (files.length > 4) {
      ul.appendChild(el('li', { class: 'more' }, el('button', {
        type: 'button', class: 'link',
        onclick: () => { toggle(`${key}:files`); },
        text: open ? 'Show fewer files' : `+${files.length - 4} more files`,
      })));
    }
    return ul;
  }

  function toggle(key) {
    if (state.expanded.has(key)) state.expanded.delete(key); else state.expanded.add(key);
    paintView(true);
  }

  function replyBlock(text, key) {
    if (!text) return null;
    const long = text.length > 220 || (text.match(/\n/g) || []).length > 2;
    const open = state.expanded.has(key);
    const p = el('p', { class: `reply${long && !open ? ' clamped' : ''}`, text });
    if (!long) return p;
    const btn = el('button', {
      type: 'button', class: 'link', 'aria-expanded': open ? 'true' : 'false',
      text: open ? 'Show less' : 'Show full reply',
    });
    btn.addEventListener('click', () => {
      const now = !state.expanded.has(key);
      if (now) state.expanded.add(key); else state.expanded.delete(key);
      p.classList.toggle('clamped', !now);
      btn.textContent = now ? 'Show less' : 'Show full reply';
      btn.setAttribute('aria-expanded', now ? 'true' : 'false');
    });
    return el('div', { class: 'reply-wrap' }, p, btn);
  }

  function turnCard(e, all, ctx) {
    const key = e.key || `${e.sessionId}:${e.ts}`;
    const found = ctx && ctx.sessions ? ctx.sessions.get(e.sessionId) : null;
    const session = found && found.title !== e.prompt ? found : null;
    return el('article', { class: `entry turn${e.shots && e.shots.length ? ' has-shots' : ''}`, dataset: { key } },
      el('div', { class: 'meta' },
        e.projectName ? el('span', { class: 'proj' }, projectDot(e.projectName), e.projectName) : null,
        session && !STATIC ? el('a', { class: 'sess', href: `#/session/${encodeURIComponent(e.sessionId)}`, text: session.title }) : session ? el('span', { class: 'sess', text: session.title }) : null,
        e.error ? el('span', { class: 'flag', text: 'API error' }) : null),
      el('p', { class: 'prompt', text: e.prompt }),
      thumbs(e.shots, all, 'in-card'),
      replyBlock(e.reply, `${key}:reply`),
      toolChips(e.tools),
      fileList(e.files, key));
  }

  function taskCard(e, all) {
    const done = e.status === 'completed';
    const label = done ? 'Done' : e.status === 'in_progress' ? 'In progress' : 'To do';
    return el('article', { class: `entry task ${e.status}` },
      el('div', { class: 'task-line' },
        el('span', { class: 'check', role: 'img', 'aria-label': label }),
        el('div', { class: 'task-body' },
          el('p', { class: 'subject', text: e.subject }),
          el('p', { class: 'task-meta' }, label, e.projectName ? ` in ${e.projectName}` : ''),
          e.description ? el('p', { class: 'desc', text: e.description }) : null)),
      thumbs(e.shots, all, 'in-task'));
  }

  function noteCard(e, all) {
    return el('article', { class: 'entry note' },
      el('p', { class: 'note-text', text: e.text }),
      e.projectName ? el('p', { class: 'task-meta', text: e.projectName }) : null,
      thumbs(e.shots, all, 'in-card'));
  }

  function timelineList(entries, all, ctx) {
    const ol = el('ol', { class: 'timeline' });
    for (const e of entries) {
      const card = e.kind === 'turn' ? turnCard(e, all, ctx) : e.kind === 'task' ? taskCard(e, all) : noteCard(e, all);
      const end = e.kind === 'turn' && e.endTs && hhmm(e.endTs) !== hhmm(e.ts) ? hhmm(e.endTs) : null;
      ol.appendChild(el('li', { class: `row kind-${e.kind}` },
        el('div', { class: 'rail' },
          el('time', { datetime: e.ts, text: hhmm(e.ts) }),
          end ? el('span', { class: 'until', text: `to ${end}` }) : null),
        card));
    }
    return ol;
  }

  function gallery(shots, title) {
    if (!shots || !shots.length) return null;
    return el('section', { class: 'gallery', 'aria-label': title },
      el('div', { class: 'section-head' },
        el('h2', { text: title }),
        el('p', { class: 'muted', text: plural(shots.length, 'screenshot') })),
      el('div', { class: 'sheet' }, shots.map((s, i) => el('figure', {},
        el('button', { type: 'button', class: 'shot', onclick: () => openLightbox(shots, i), title: friendly(s.label) || 'Screenshot' },
          el('img', { src: shotUrl(s.file), alt: friendly(s.label) || 'Screenshot', loading: 'lazy', decoding: 'async' }),
          sourceTag(s)),
        el('figcaption', {},
          el('time', { datetime: s.ts, text: hhmm(s.ts) }),
          ' ',
          el('span', { text: s.projectName || s.label || '' }))))));
  }

  // ---------- day ----------

  function dayNav(date) {
    let prev = shiftDate(date, -1);
    let next = shiftDate(date, 1);
    let today = todayStr();
    if (STATIC) {
      const dates = Object.keys(STATIC.days).sort();
      const i = dates.indexOf(date);
      prev = i > 0 ? dates[i - 1] : null;
      next = i >= 0 && i < dates.length - 1 ? dates[i + 1] : null;
      today = null;
    }
    const link = (d, text, label) => d
      ? el('a', { class: 'btn', href: `#/day/${d}`, 'aria-label': label, text })
      : el('span', { class: 'btn disabled', 'aria-hidden': 'true', text });
    return el('div', { class: 'day-nav' },
      link(prev, '‹', 'Previous day'),
      today ? (date === today ? el('span', { class: 'btn current', text: 'Today' }) : link(today, 'Today', 'Jump to today')) : null,
      link(next && (STATIC || next <= todayStr()) ? next : null, '›', 'Next day'));
  }

  function totalsLine(t, projects, single) {
    const b = (v) => el('strong', { text: v });
    if (!t.sessions && !t.shots) return null;
    return el('p', { class: 'totals' },
      b(dur(t.activeMs)), single ? ' of active work. ' : [' of active work across ', b(plural(projects, 'project')), ' and ', b(plural(t.sessions, 'session')), '. '],
      b(plural(t.prompts, 'prompt')), ', ', b(`${t.tasksDone}/${t.tasksTotal}`), ' tasks done, ',
      b(plural(t.filesTouched, 'file')), ' changed, ', b(plural(t.shots, 'screenshot')), '.');
  }

  function projectStrip(day) {
    if (!day.projects.length) return null;
    const ul = el('ul', { class: 'strip', 'aria-label': 'Filter by project' });
    for (const p of day.projects) {
      const on = state.filter === p.name;
      ul.appendChild(el('li', {}, el('button', {
        type: 'button', class: `project-chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false',
        title: p.path || p.name,
        onclick: () => { state.filter = on ? null : p.name; paintView(true); },
      },
      projectDot(p.name),
      el('span', { class: 'pname', text: p.name }),
      el('span', { class: 'pcounts', text: `${plural(p.prompts, 'prompt')}, ${p.tasksDone} done, ${dur(p.activeMs)}` }))));
    }
    return ul;
  }

  function noteForm(date) {
    if (STATIC || date !== todayStr()) return null;
    const input = el('textarea', { id: 'note-text', rows: '2', maxlength: '5000', placeholder: 'Sent the preview link to the client, waiting on copy…' });
    input.value = state.noteDraft;
    input.addEventListener('input', () => { state.noteDraft = input.value; });
    const status = el('span', { class: 'muted note-status', role: 'status' });
    const form = el('form', { class: 'note-form' },
      el('label', { for: 'note-text', text: 'Add a note' }),
      input,
      el('div', { class: 'note-actions' }, el('button', { type: 'submit', class: 'btn primary', text: 'Add note' }), status));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (!text) { status.textContent = 'Write something first.'; return; }
      try {
        const r = await fetch('/api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
        if (!r.ok) throw new Error(String(r.status));
        state.noteDraft = '';
        input.value = '';
        input.blur();
        state.lastJson = '';
        await show({ keepScroll: true });
      } catch {
        status.textContent = 'Note not saved: the ClaudeHouse server did not answer.';
      }
    });
    return form;
  }

  function dayView(day, date) {
    const d = longDate(date);
    const isToday = !STATIC && date === todayStr();
    const sessions = new Map((day.sessions || []).map((s) => [s.id, s]));
    const entries = state.filter ? day.timeline.filter((e) => e.projectName === state.filter) : day.timeline;
    const shots = state.filter ? day.shots.filter((s) => s.projectName === state.filter) : day.shots;
    const empty = !day.timeline.length && !day.shots.length;

    return el('div', { class: 'day' },
      el('header', { class: 'day-head' },
        el('div', { class: 'title-block' },
          el('h1', {}, el('span', { class: 'weekday', text: d.weekday }), el('span', { class: 'date', text: d.rest })),
          el('div', { class: 'badges' },
            isToday ? el('span', { class: 'badge live', text: 'Updates on its own' }) : null,
            day.demo ? el('span', { class: 'badge demo', text: 'Demo data' }) : null,
            STATIC ? el('span', { class: 'badge', text: 'Exported copy' }) : null)),
        dayNav(date)),
      empty ? emptyDay(date) : [
        totalsLine(day.totals, day.projects.length),
        projectStrip(day),
        state.filter ? el('p', { class: 'muted filter-note' }, 'Showing only ', el('strong', { text: state.filter }), '. ',
          el('button', { type: 'button', class: 'link', text: 'Show all projects', onclick: () => { state.filter = null; paintView(true); } })) : null,
        el('section', { class: 'log', 'aria-label': 'Timeline' }, timelineList(entries, day.shots, { sessions })),
        gallery(shots, 'Screenshots'),
      ],
      noteForm(date));
  }

  function emptyDay(date) {
    return el('div', { class: 'empty' },
      el('p', { class: 'empty-title', text: `No Claude activity was recorded on ${longDate(date).weekday}, ${longDate(date).rest}.` }),
      el('p', { class: 'muted' }, 'If you did work with Claude Code that day, check the setup: run ',
        el('code', { text: '/worklog:dashboard' }), ' in Claude Code, or ', el('code', { text: 'node plugin/app/cli.js doctor' }), ' in a terminal.'));
  }

  // ---------- projects ----------

  function projectsView(projects) {
    if (!projects.length) {
      return el('div', { class: 'page' }, el('h1', { class: 'page-title', text: 'Projects' }),
        el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: 'No projects yet.' }),
          el('p', { class: 'muted', text: 'Projects appear here once Claude Code has worked in a folder on this computer.' })));
    }
    const today = todayStr();
    return el('div', { class: 'page' },
      el('div', { class: 'section-head' }, el('h1', { class: 'page-title', text: 'Projects' }), el('p', { class: 'muted', text: plural(projects.length, 'project') })),
      el('ul', { class: 'project-grid' }, projects.map((p) => {
        const last = p.lastAt ? (localDay(p.lastAt) === today ? 'Active today' : `Last active ${shortDate(p.lastAt)}`) : '';
        return el('li', { class: 'project-card' },
          el('h2', {}, projectDot(p.name), el('span', { text: p.name })),
          p.path ? el('p', { class: 'path', title: p.path, text: p.path }) : null,
          el('dl', { class: 'counts' },
            el('div', {}, el('dt', { text: 'Sessions' }), el('dd', { text: p.sessions })),
            el('div', {}, el('dt', { text: 'Prompts' }), el('dd', { text: p.prompts })),
            el('div', {}, el('dt', { text: 'Tasks done' }), el('dd', { text: p.tasksDone })),
            el('div', {}, el('dt', { text: 'Screenshots' }), el('dd', { text: p.shots }))),
          el('p', { class: 'muted', text: last }));
      })));
  }

  function localDay(iso) {
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // ---------- sessions ----------

  function sessionsView(rows) {
    if (!rows.length) {
      return el('div', { class: 'page' }, el('h1', { class: 'page-title', text: 'Sessions' }),
        el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: 'No sessions yet.' }),
          el('p', { class: 'muted' }, 'Run ', el('code', { text: 'node plugin/app/cli.js doctor' }), ' to check where ClaudeHouse is looking.')));
    }
    return el('div', { class: 'page' },
      el('div', { class: 'section-head' }, el('h1', { class: 'page-title', text: 'Sessions' }), el('p', { class: 'muted', text: plural(rows.length, 'session') })),
      el('div', { class: 'session-list', role: 'table', 'aria-label': 'Sessions' },
        el('div', { class: 'srow head', role: 'row' },
          ['Session', 'Project', 'Started', 'Active', 'Prompts', 'Tasks'].map((h) => el('span', { role: 'columnheader', text: h }))),
        rows.map((r) => el('a', { class: 'srow', role: 'row', href: `#/session/${encodeURIComponent(r.id)}` },
          el('span', { class: 'stitle', role: 'cell', text: r.title }),
          el('span', { class: 'sproj', role: 'cell' }, projectDot(r.projectName), r.projectName, r.source === 'claude-ai' ? el('span', { class: 'badge small', text: 'claude.ai' }) : null),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Started', text: r.startedAt ? `${shortDate(r.startedAt)}, ${hhmm(r.startedAt)}` : '' }),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Active', text: dur(r.activeMs) }),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Prompts', text: r.prompts }),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Tasks', text: r.tasksTotal ? `${r.tasksDone}/${r.tasksTotal}` : '–' })))));
  }

  function sessionView({ session: s, hookShots }) {
    const shotById = new Map((s.shots || []).map((x) => [x.id, x]));
    const all = [...(s.shots || []), ...(hookShots || []).filter((h) => !shotById.has(h.id))]
      .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
      .map((x) => ({ ...x, projectName: s.projectName }));
    const turns = (s.turns || []).map((t) => ({
      kind: 'turn', key: `t:${s.id}:${t.index}`, ts: t.startedAt, endTs: t.endedAt, sessionId: s.id, projectName: null,
      prompt: t.prompt, reply: t.reply, tools: t.tools, files: t.files, error: t.error,
      shots: (t.shots || []).map((id) => shotById.get(id)).filter(Boolean),
    }));
    const tasks = (s.tasks || []).map((t) => ({ kind: 'task', ts: t.completedAt || t.createdAt, projectName: null, subject: t.subject, description: t.description, status: t.status, shots: [] }));
    const done = (s.tasks || []).filter((t) => t.status === 'completed').length;
    return el('div', { class: 'page session' },
      el('p', { class: 'crumb' }, el('a', { href: '#/sessions', text: 'All sessions' })),
      el('h1', { class: 'page-title', text: s.title }),
      el('p', { class: 'session-meta' },
        el('span', { class: 'proj' }, projectDot(s.projectName), s.projectName),
        s.startedAt ? el('span', { text: `${shortDate(s.startedAt)}, ${hhmm(s.startedAt)} to ${hhmm(s.endedAt)}` }) : null,
        s.gitBranch && s.gitBranch !== 'HEAD' ? el('span', { text: `branch ${s.gitBranch}` }) : null,
        s.models && s.models.length ? el('span', { text: s.models[s.models.length - 1] }) : null,
        s.source === 'claude-ai' ? el('span', { class: 'badge small', text: 'claude.ai' }) : null),
      totalsLine({ sessions: 1, prompts: turns.length, tasksDone: done, tasksTotal: tasks.length, filesTouched: (s.stats && s.stats.filesTouched) || 0, shots: all.length, activeMs: turns.reduce((a, t) => a + Math.min(30 * 60000, Math.max(0, Date.parse(t.endTs) - Date.parse(t.ts) || 0)), 0) }, 1, true),
      tasks.length ? el('section', { class: 'tasks-block', 'aria-label': 'Tasks' }, el('h2', { text: 'Tasks' }), el('div', { class: 'task-stack' }, tasks.map((t) => taskCard(t, all)))) : null,
      el('section', { class: 'log', 'aria-label': 'Turns' }, el('h2', { text: 'Turns' }),
        turns.length ? timelineList(turns, all, null) : el('p', { class: 'muted', text: 'No prompts in this session.' })),
      gallery(all, 'Screenshots'));
  }

  function missingSession() {
    return el('div', { class: 'page' },
      el('p', { class: 'crumb' }, el('a', { href: '#/sessions', text: 'All sessions' })),
      el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: 'This session is not in ClaudeHouse.' }),
        el('p', { class: 'muted', text: 'It may have been recorded under another data folder.' })));
  }

  function errorView() {
    return el('div', { class: 'empty' },
      el('p', { class: 'empty-title', text: 'The ClaudeHouse server is not answering.' }),
      el('p', { class: 'muted' }, 'Start it again with ', el('code', { text: '/worklog:dashboard' }), ' in Claude Code, or ',
        el('code', { text: 'node plugin/app/cli.js serve' }), ' in a terminal, then reload this page.'));
  }

  // ---------- lightbox ----------

  function openLightbox(list, index, override) {
    const shots = override || list;
    if (!shots.length) return;
    closeLightbox();
    const opener = document.activeElement;
    const img = el('img', { alt: '' });
    const cap = el('p', { class: 'lb-cap' });
    const count = el('span', { class: 'lb-count' });
    const prev = el('button', { type: 'button', class: 'lb-nav prev', 'aria-label': 'Previous screenshot', text: '‹' });
    const next = el('button', { type: 'button', class: 'lb-nav next', 'aria-label': 'Next screenshot', text: '›' });
    const close = el('button', { type: 'button', class: 'lb-close', 'aria-label': 'Close', text: 'Close' });
    const frame = el('figure', { class: 'lb-frame' }, img, el('figcaption', {}, cap, count));
    const box = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Screenshot' }, close, prev, frame, next);
    let i = index;
    const paint = () => {
      const s = shots[i];
      img.src = shotUrl(s.file);
      img.alt = s.label || 'Screenshot';
      cap.replaceChildren();
      append(cap, [
        el('time', { datetime: s.ts, text: hhmm(s.ts) }),
        s.projectName ? el('strong', { text: s.projectName }) : null,
        s.label ? el('span', { text: friendly(s.label) }) : null]);
      count.textContent = shots.length > 1 ? `${i + 1} of ${shots.length}` : '';
      prev.disabled = shots.length < 2;
      next.disabled = shots.length < 2;
    };
    const move = (d) => { i = (i + d + shots.length) % shots.length; paint(); };
    prev.addEventListener('click', (e) => { e.stopPropagation(); move(-1); });
    next.addEventListener('click', (e) => { e.stopPropagation(); move(1); });
    close.addEventListener('click', () => closeLightbox());
    box.addEventListener('click', (e) => { if (e.target === box) closeLightbox(); });
    const onKey = (e) => {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') move(-1);
      else if (e.key === 'ArrowRight') move(1);
      else if (e.key === 'Tab') {
        const f = [close, prev, next].filter((b) => !b.disabled);
        const at = f.indexOf(document.activeElement);
        e.preventDefault();
        f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(box);
    document.body.classList.add('lb-open');
    state.lightbox = { box, onKey, opener };
    paint();
    close.focus();
  }

  function closeLightbox() {
    const lb = state.lightbox;
    if (!lb) return;
    document.removeEventListener('keydown', lb.onKey);
    lb.box.remove();
    document.body.classList.remove('lb-open');
    state.lightbox = null;
    if (lb.opener && lb.opener.focus && document.contains(lb.opener)) lb.opener.focus();
  }

  // ---------- start ----------

  function start() {
    initTheme();
    if (STATIC) {
      document.documentElement.classList.add('static');
      for (const a of document.querySelectorAll('[data-nav="projects"], [data-nav="sessions"]')) a.remove();
      for (const a of document.querySelectorAll('a[href="#/day/today"]')) a.setAttribute('href', `#/day/${STATIC.defaultDate}`);
    }
    window.addEventListener('hashchange', () => { closeLightbox(); state.lastJson = ''; show(); });
    show();
    if (!STATIC) {
      setInterval(() => {
        if (document.visibilityState !== 'visible' || state.lightbox) return;
        const r = state.route;
        if (r && r.view === 'day' && r.date === todayStr()) show({ quiet: true });
      }, POLL_MS);
    }
  }

  start();
})();
