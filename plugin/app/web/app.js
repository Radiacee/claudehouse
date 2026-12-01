// ClaudeHouse dashboard. Plain DOM, no dependencies.
// Every piece of user text is set with textContent (via el()); nothing is parsed as HTML.
(function () {
  'use strict';

  const STATIC = (typeof window !== 'undefined' && window.__CLAUDEHOUSE_STATIC__) || null;
  const SHOT_BASE = STATIC ? 'shots/' : '/shots/';
  const POLL_MS = 15000;
  const SKELETON_AFTER_MS = 150;
  const SEARCH_DELAY_MS = 250;
  const THEME_KEY = 'claudehouse-theme';
  const ORDER_KEY = 'claudehouse-order';
  const app = document.getElementById('app');
  const root = document.documentElement;

  const newDayFilter = () => ({ project: null, kind: 'all', shotsOnly: false, q: '' });
  const newSessionFilter = () => ({ q: '', project: '', when: 'all', sort: 'recent' });

  const state = {
    route: null,
    lastJson: '',
    expanded: new Set(),
    filter: newDayFilter(), // day view
    sfilter: newSessionFilter(), // sessions view
    order: storedOrder(), // 'newest' | 'oldest', for timelines and their screenshots
    noteDraft: '',
    lightbox: null,
    data: null,
    focusKey: null, // timeline entry to scroll to after the next paint
    loadSeq: 0,
    skeletonTimer: null,
    searchTimer: null,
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

  /** The Monday-to-Sunday week that contains a date. */
  function weekOf(s) {
    const from = shiftDate(s, -((parseDate(s).getDay() + 6) % 7));
    return { from, to: shiftDate(from, 6) };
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

  function oneLine(s, max) {
    const t = String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }

  function shotUrl(file) {
    return SHOT_BASE + String(file).split('/').map(encodeURIComponent).join('/');
  }

  function termsOf(q) {
    return [...new Set(String(q || '').toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
  }

  /** Text split into plain strings and <mark> elements around each search term. */
  function hl(text, terms) {
    text = String(text === null || text === undefined ? '' : text);
    if (!terms || !terms.length) return [text];
    const low = text.toLowerCase();
    if (low.length !== text.length) return [text];
    const out = [];
    let i = 0;
    while (i < text.length) {
      let at = -1;
      let len = 0;
      for (const t of terms) {
        const j = low.indexOf(t, i);
        if (j !== -1 && (at === -1 || j < at || (j === at && t.length > len))) { at = j; len = t.length; }
      }
      if (at === -1) break;
      if (at > i) out.push(text.slice(i, at));
      out.push(el('mark', { text: text.slice(at, at + len) }));
      i = at + len;
    }
    if (i < text.length) out.push(text.slice(i));
    return out;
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

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* fall through to the older way */ }
    try {
      const ta = el('textarea', { class: 'offscreen', readonly: true, 'aria-hidden': 'true' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  /** A button that copies getText() and says so. If the browser refuses, the text is shown to copy by hand. */
  function copyButton(label, getText, cls) {
    const btn = el('button', { type: 'button', class: cls || 'btn', text: label });
    btn.addEventListener('click', async () => {
      const text = getText();
      const ok = await copyText(text);
      btn.textContent = ok ? 'Copied' : 'Copy it below';
      if (!ok && btn.parentNode && !btn.parentNode.querySelector('.copy-fallback')) {
        const ta = el('textarea', { class: 'copy-fallback', readonly: true, rows: '8', 'aria-label': label });
        ta.value = text;
        btn.parentNode.appendChild(ta);
        ta.select();
      }
      setTimeout(() => { btn.textContent = label; }, 1800);
    });
    return btn;
  }

  const isTextField = (n) => !!n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || n.isContentEditable);

  // ---------- timeline order ----------

  function storedOrder() {
    try { return localStorage.getItem(ORDER_KEY) === 'oldest' ? 'oldest' : 'newest'; } catch { return 'newest'; }
  }

  function setOrder(order) {
    state.order = order;
    try { localStorage.setItem(ORDER_KEY, order); } catch { /* private mode */ }
  }

  /** When an entry last changed: a prompt's last reply, otherwise its own time. */
  const lastTs = (e) => (e.kind === 'turn' && e.endTs ? e.endTs : e.ts);
  const timeOf = (iso) => Date.parse(iso) || 0;

  /** Entries in the chosen order: newest by when they last changed, oldest by when they started. */
  function ordered(entries) {
    const list = entries.slice();
    if (state.order === 'newest') list.sort((a, b) => timeOf(lastTs(b)) - timeOf(lastTs(a)) || timeOf(b.ts) - timeOf(a.ts));
    else list.sort((a, b) => timeOf(a.ts) - timeOf(b.ts));
    return list;
  }

  const orderedShots = (shots) => (state.order === 'newest' ? shots.slice().reverse() : shots);

  function orderToggle(onChange) {
    const seg = el('div', { class: 'seg order', role: 'group', 'aria-label': 'Order' });
    for (const [value, label] of [['newest', 'Newest first'], ['oldest', 'Oldest first']]) {
      seg.appendChild(el('button', {
        type: 'button', class: state.order === value ? 'on' : '', 'aria-pressed': state.order === value ? 'true' : 'false', dataset: { value },
        onclick: () => { if (state.order === value) return; setOrder(value); setPressed(seg, value); onChange(); },
      }, label));
    }
    return seg;
  }

  // ---------- theme ----------

  function storedTheme() {
    try { return localStorage.getItem(THEME_KEY); } catch { return null; }
  }

  function effectiveTheme() {
    const t = root.dataset.theme;
    if (t === 'light' || t === 'dark') return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(t) {
    if (t === 'light' || t === 'dark') root.dataset.theme = t;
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
      const onChange = () => applyTheme(root.dataset.theme);
      if (mq.addEventListener) mq.addEventListener('change', onChange);
    }
  }

  // ---------- loading state ----------

  /** Show that a view is loading: a bar across the top at once, and a skeleton if a new kind of view takes a moment. */
  function startLoading(route, prev) {
    const seq = ++state.loadSeq;
    clearTimeout(state.skeletonTimer);
    root.classList.remove('loaded');
    root.classList.add('busy');
    app.setAttribute('aria-busy', 'true');
    if (!prev || prev.view !== route.view || !app.firstChild) {
      state.skeletonTimer = setTimeout(() => {
        if (seq !== state.loadSeq) return;
        render(skeleton(route.view));
        window.scrollTo(0, 0);
      }, SKELETON_AFTER_MS);
    }
    return seq;
  }

  function stopLoading(seq) {
    if (seq !== state.loadSeq) return;
    clearTimeout(state.skeletonTimer);
    root.classList.remove('busy');
    root.classList.add('loaded');
    app.setAttribute('aria-busy', 'false');
    setTimeout(() => { if (seq === state.loadSeq) root.classList.remove('loaded'); }, 500);
  }

  function skeleton(view) {
    const block = (cls) => el('div', { class: `sk ${cls}` });
    const body = view === 'projects'
      ? el('div', { class: 'project-grid' }, [1, 2, 3, 4, 5, 6].map(() => block('sk-card')))
      : view === 'sessions' || view === 'search'
        ? [1, 2, 3, 4, 5, 6, 7, 8].map(() => block('sk-row'))
        : [1, 2, 3, 4].map(() => block('sk-entry'));
    return el('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading' }, block('sk-title'), block('sk-line'), body);
  }

  // ---------- routing ----------

  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const [view, ...rest] = h.split('/');
    const arg = rest.join('/');
    const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
    const dateArg = /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : null;
    if (!STATIC) {
      if (view === 'projects') return { view: 'projects' };
      if (view === 'sessions') {
        return rest[0] === 'project' && rest.length > 1 ? { view: 'sessions', project: decode(rest.slice(1).join('/')) } : { view: 'sessions' };
      }
      if (view === 'session' && arg) return { view: 'session', id: decode(arg) };
      if (view === 'week') return { view: 'week', date: weekOf(dateArg || todayStr()).from };
      if (view === 'search') return { view: 'search', q: decode(arg).trim() };
    }
    let date = view === 'day' ? dateArg : null;
    if (STATIC) {
      const dates = Object.keys(STATIC.days || {});
      if (!date || !dates.includes(date)) date = STATIC.defaultDate || dates[0];
    } else if (!date) {
      date = todayStr();
    }
    return { view: 'day', date };
  }

  function markNav(view) {
    const current = view === 'session' ? 'sessions' : view;
    for (const a of document.querySelectorAll('[data-nav]')) {
      if (a.dataset.nav === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }

  async function load(route) {
    if (route.view === 'day') {
      if (STATIC) return STATIC.days[route.date];
      return getJSON(`/api/day/${route.date}`);
    }
    if (route.view === 'week') {
      const w = weekOf(route.date);
      return getJSON(`/api/range/${w.from}/${w.to}`);
    }
    if (route.view === 'search') {
      if (!route.q) return { query: '', terms: [], total: 0, truncated: false, results: [] };
      return getJSON(`/api/search?q=${encodeURIComponent(route.q)}`);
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

  const sameRoute = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

  async function show(opts = {}) {
    const route = parseRoute();
    const prev = state.route;
    const same = sameRoute(prev, route);
    if (!same) {
      state.expanded.clear();
      // Filters stay while stepping from day to day; anywhere else they start clean.
      if (!(prev && prev.view === 'day' && route.view === 'day')) state.filter = newDayFilter();
      if (route.view === 'sessions') {
        if (route.project !== undefined) state.sfilter.project = route.project;
        else if (prev && prev.view === 'sessions' && prev.project !== undefined) state.sfilter.project = '';
      }
    }
    state.route = route;
    markNav(route.view);
    const seq = opts.quiet ? null : startLoading(route, prev);
    let data;
    try {
      data = await load(route);
    } catch (err) {
      if (opts.quiet) return;
      if (seq !== state.loadSeq) return;
      stopLoading(seq);
      render(errorView());
      return;
    }
    if (!sameRoute(state.route, route)) return; // navigated meanwhile
    if (seq !== null && seq !== state.loadSeq) return; // a newer load of this route is on its way
    const json = comparable(data);
    if (opts.quiet) {
      if (json === state.lastJson) return;
      if (app.contains(document.activeElement) && isTextField(document.activeElement)) return;
    }
    state.lastJson = json;
    state.data = data;
    paintView(opts.quiet || same);
    if (seq !== null) stopLoading(seq);
    revealFocus();
  }

  /** Draw the current view from the data already loaded. */
  function paintView(keepScroll) {
    const route = state.route;
    const data = state.data;
    const y = window.scrollY;
    if (route.view === 'day') render(dayView(data, route.date));
    else if (route.view === 'week') render(weekView(data));
    else if (route.view === 'search') render(searchView(data));
    else if (route.view === 'projects') render(projectsView(data));
    else if (route.view === 'sessions') render(sessionsView(data));
    else if (route.view === 'session') render(data ? sessionView(data) : missingSession());
    window.scrollTo(0, keepScroll ? y : 0);
  }

  function render(node) {
    app.replaceChildren(node);
  }

  /** After coming from a search result, scroll to the entry it pointed at and mark it for a moment. */
  function revealFocus() {
    const key = state.focusKey;
    if (!key) return;
    state.focusKey = null;
    const node = [...app.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key);
    if (!node) return;
    node.scrollIntoView({ block: 'center' });
    node.classList.add('flash');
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
    return el('ul', { class: 'chips', 'aria-label': 'Tools used' },
      entries.map(([n, c]) => el('li', { class: 'chip', title: n }, friendly(n), c > 1 ? el('span', { class: 'count', text: `×${c}` }) : null)));
  }

  function fileList(files, key, terms) {
    if (!files || !files.length) return null;
    const open = state.expanded.has(`${key}:files`);
    const shown = open ? files : files.slice(0, 4);
    const ul = el('ul', { class: 'files', 'aria-label': 'Files changed' }, shown.map((f) => el('li', { title: f }, hl(f, terms))));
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

  function replyBlock(text, key, terms) {
    if (!text) return null;
    const long = text.length > 220 || (text.match(/\n/g) || []).length > 2;
    // A filter word that only appears deep in a long reply would be hidden by the clamp, so open it.
    const hit = !!(terms && terms.length) && terms.some((t) => text.toLowerCase().includes(t));
    const open = state.expanded.has(key) || hit;
    const p = el('p', { class: `reply${long && !open ? ' clamped' : ''}` }, hl(text, terms));
    if (!long) return p;
    const btn = el('button', {
      type: 'button', class: 'link', 'aria-expanded': open ? 'true' : 'false',
      text: open ? 'Show less' : 'Show full reply',
    });
    btn.addEventListener('click', () => {
      const now = p.classList.contains('clamped');
      if (now) state.expanded.add(key); else state.expanded.delete(key);
      p.classList.toggle('clamped', !now);
      btn.textContent = now ? 'Show less' : 'Show full reply';
      btn.setAttribute('aria-expanded', now ? 'true' : 'false');
    });
    return el('div', { class: 'reply-wrap' }, p, btn);
  }

  function turnCard(e, all, ctx) {
    const key = e.key || `${e.sessionId}:${e.ts}`;
    const terms = ctx && ctx.terms;
    const found = ctx && ctx.sessions ? ctx.sessions.get(e.sessionId) : null;
    const session = found && found.title !== e.prompt ? found : null;
    return el('article', { class: `entry turn${e.shots && e.shots.length ? ' has-shots' : ''}` },
      el('div', { class: 'meta' },
        e.projectName ? el('span', { class: 'proj' }, projectDot(e.projectName), e.projectName) : null,
        session && !STATIC ? el('a', { class: 'sess', href: `#/session/${encodeURIComponent(e.sessionId)}`, text: session.title }) : session ? el('span', { class: 'sess', text: session.title }) : null,
        e.error ? el('span', { class: 'flag', text: 'API error' }) : null),
      el('p', { class: 'prompt' }, hl(e.prompt, terms)),
      thumbs(e.shots, all, 'in-card'),
      replyBlock(e.reply, `${key}:reply`, terms),
      toolChips(e.tools),
      fileList(e.files, key, terms));
  }

  function taskCard(e, all, ctx) {
    const terms = ctx && ctx.terms;
    const done = e.status === 'completed';
    const label = done ? 'Done' : e.status === 'in_progress' ? 'In progress' : 'To do';
    return el('article', { class: `entry task ${e.status}` },
      el('div', { class: 'task-line' },
        el('span', { class: 'check', role: 'img', 'aria-label': label }),
        el('div', { class: 'task-body' },
          el('p', { class: 'subject' }, hl(e.subject, terms)),
          el('p', { class: 'task-meta' }, label, e.projectName ? ` in ${e.projectName}` : ''),
          e.description ? el('p', { class: 'desc' }, hl(e.description, terms)) : null)),
      thumbs(e.shots, all, 'in-task'));
  }

  function noteCard(e, all, ctx) {
    return el('article', { class: 'entry note' },
      el('p', { class: 'note-text' }, hl(e.text, ctx && ctx.terms)),
      e.projectName ? el('p', { class: 'task-meta', text: e.projectName }) : null,
      thumbs(e.shots, all, 'in-card'));
  }

  function timelineList(entries, all, ctx) {
    const ol = el('ol', { class: 'timeline' });
    for (const e of entries) {
      const card = e.kind === 'turn' ? turnCard(e, all, ctx) : e.kind === 'task' ? taskCard(e, all, ctx) : noteCard(e, all, ctx);
      const spans = e.kind === 'turn' && e.endTs && hhmm(e.endTs) !== hhmm(e.ts);
      // Newest first leads with when the entry last changed; oldest first with when it started.
      const latest = state.order === 'newest';
      const main = spans && latest ? e.endTs : e.ts;
      const other = !spans ? null : latest ? `from ${hhmm(e.ts)}` : `to ${hhmm(e.endTs)}`;
      ol.appendChild(el('li', { class: `row kind-${e.kind}`, dataset: e.key ? { key: e.key } : null },
        el('div', { class: 'rail' },
          el('time', { datetime: main, text: hhmm(main) }),
          other ? el('span', { class: 'until', text: other }) : null),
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

  /** A labelled text box for filtering or searching. `onText` gets the value on every keystroke; Esc clears. */
  function searchField(id, label, placeholder, value, onText) {
    const input = el('input', { id, type: 'search', class: 'field', placeholder, autocomplete: 'off', spellcheck: 'false', 'aria-label': label });
    input.value = value || '';
    input.addEventListener('input', () => onText(input.value));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && input.value) { ev.preventDefault(); input.value = ''; onText(''); }
    });
    return input;
  }

  function selectField(label, options, value, onPick) {
    const sel = el('select', { class: 'field select', 'aria-label': label }, options.map(([v, text]) => el('option', { value: v, text })));
    sel.value = value;
    sel.addEventListener('change', () => onPick(sel.value));
    return el('label', { class: 'pick' }, el('span', { class: 'pick-label', text: label }), sel);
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
      ? el('a', { class: 'btn', href: `#/day/${d}`, 'aria-label': label, title: label, text })
      : el('span', { class: 'btn disabled', 'aria-hidden': 'true', text });
    let jump = null;
    if (!STATIC) {
      jump = el('input', { type: 'date', class: 'btn date-jump', 'aria-label': 'Jump to a date', title: 'Jump to a date', max: todayStr() });
      jump.value = date;
      jump.addEventListener('change', () => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(jump.value) && jump.value <= todayStr()) location.hash = `#/day/${jump.value}`;
      });
    }
    return el('div', { class: 'day-nav' },
      link(prev, '‹', 'Previous day'),
      today ? (date === today ? el('span', { class: 'btn current', text: 'Today' }) : link(today, 'Today', 'Jump to today')) : null,
      link(next && (STATIC || next <= todayStr()) ? next : null, '›', 'Next day'),
      jump);
  }

  function totalsLine(t, projects, single) {
    const b = (v) => el('strong', { text: v });
    if (!t.sessions && !t.shots) return null;
    return el('p', { class: 'totals' },
      b(dur(t.activeMs)), single ? ' of active work. ' : [' of active work across ', b(plural(projects, 'project')), ' and ', b(plural(t.sessions, 'session')), '. '],
      b(plural(t.prompts, 'prompt')), ', ', b(`${t.tasksDone}/${t.tasksTotal}`), ' tasks done, ',
      b(plural(t.filesTouched, 'file')), ' changed, ', b(plural(t.shots, 'screenshot')), '.');
  }

  const filterActive = (f) => !!(f.project || f.kind !== 'all' || f.shotsOnly || f.q.trim());

  function dayMatches(e, f, terms) {
    if (f.project && e.projectName !== f.project) return false;
    if (f.kind === 'open') { if (e.kind !== 'task' || e.status === 'completed') return false; }
    else if (f.kind !== 'all' && e.kind !== f.kind) return false;
    if (f.shotsOnly && !(e.shots && e.shots.length)) return false;
    if (terms.length) {
      const parts = e.kind === 'turn' ? [e.prompt, e.reply, (e.files || []).join(' ')] : e.kind === 'task' ? [e.subject, e.description] : [e.text];
      const hay = parts.concat(e.projectName || '').join('\n').toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  }

  function visibleEntries(day) {
    const terms = termsOf(state.filter.q);
    return day.timeline.filter((e) => dayMatches(e, state.filter, terms));
  }

  function clearDayFilters() {
    state.filter = newDayFilter();
    paintView(true);
  }

  /** Everything below the filter bar: what the current filters leave of the timeline and the screenshots. */
  function dayResults(day) {
    const f = state.filter;
    const terms = termsOf(f.q);
    const entries = ordered(visibleEntries(day));
    let shots;
    if (f.kind !== 'all' || f.shotsOnly || terms.length) {
      const seen = new Set();
      shots = [];
      for (const e of entries) {
        for (const s of e.shots || []) {
          if (!seen.has(s.id)) { seen.add(s.id); shots.push({ ...s, projectName: e.projectName }); }
        }
      }
    } else {
      shots = orderedShots(f.project ? day.shots.filter((s) => s.projectName === f.project) : day.shots);
    }
    const sessions = new Map((day.sessions || []).map((s) => [s.id, s]));
    const clear = () => el('button', { type: 'button', class: 'link', text: 'Clear filters', onclick: clearDayFilters });
    return [
      filterActive(f) ? el('p', { class: 'muted filter-note', role: 'status' },
        `Showing ${entries.length} of ${plural(day.timeline.length, 'entry', 'entries')}. `, clear()) : null,
      entries.length
        ? el('section', { class: 'log', 'aria-label': 'Timeline' }, timelineList(entries, day.shots, { sessions, terms }))
        : el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: 'Nothing on this day matches these filters.' }), el('p', {}, clear())),
      gallery(shots, 'Screenshots'),
    ];
  }

  function updateDayResults() {
    const box = document.getElementById('day-results');
    if (!box || !state.data || state.route.view !== 'day') return;
    box.replaceChildren();
    append(box, dayResults(state.data));
  }

  function setPressed(group, value) {
    for (const b of group.querySelectorAll('button')) {
      const on = b.dataset.value === value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function dayFilters(day) {
    const f = state.filter;
    const count = (fn) => day.timeline.filter(fn).length;
    const kinds = [
      ['all', 'All', day.timeline.length],
      ['turn', 'Prompts', count((e) => e.kind === 'turn')],
      ['task', 'Tasks', count((e) => e.kind === 'task')],
      ['open', 'Open tasks', count((e) => e.kind === 'task' && e.status !== 'completed')],
      ['note', 'Notes', count((e) => e.kind === 'note')],
    ].filter(([v, , n]) => v === 'all' || n > 0 || f.kind === v);
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Show' });
    for (const [value, label, n] of kinds) {
      seg.appendChild(el('button', {
        type: 'button', class: f.kind === value ? 'on' : '', 'aria-pressed': f.kind === value ? 'true' : 'false', dataset: { value },
        onclick: () => { state.filter.kind = value; setPressed(seg, value); updateDayResults(); },
      }, label, el('span', { class: 'count', text: n })));
    }
    const withShots = count((e) => e.shots && e.shots.length);
    const shotsBtn = withShots || f.shotsOnly ? el('button', {
      type: 'button', class: `toggle${f.shotsOnly ? ' on' : ''}`, 'aria-pressed': f.shotsOnly ? 'true' : 'false',
    }, 'With screenshots', el('span', { class: 'count', text: withShots })) : null;
    if (shotsBtn) {
      shotsBtn.addEventListener('click', () => {
        state.filter.shotsOnly = !state.filter.shotsOnly;
        shotsBtn.classList.toggle('on', state.filter.shotsOnly);
        shotsBtn.setAttribute('aria-pressed', state.filter.shotsOnly ? 'true' : 'false');
        updateDayResults();
      });
    }
    return el('div', { class: 'toolbar', role: 'search', 'aria-label': 'Filter this day' },
      searchField('day-filter', 'Filter this day', 'Filter this day: a word, a file, a task…', f.q, (v) => { state.filter.q = v; updateDayResults(); }),
      seg,
      shotsBtn,
      orderToggle(updateDayResults),
      copyButton('Copy summary', () => dayText(state.data, visibleEntries(state.data)), 'btn copy'));
  }

  function projectStrip(day) {
    if (!day.projects.length) return null;
    const ul = el('ul', { class: 'strip', 'aria-label': 'Filter by project' });
    for (const p of day.projects) {
      const on = state.filter.project === p.name;
      ul.appendChild(el('li', {}, el('button', {
        type: 'button', class: `project-chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false',
        title: p.path || p.name, dataset: { value: p.name },
        onclick: () => {
          state.filter.project = state.filter.project === p.name ? null : p.name;
          setPressed(ul, state.filter.project);
          updateDayResults();
        },
      },
      projectDot(p.name),
      el('span', { class: 'pname', text: p.name }),
      el('span', { class: 'pcounts', text: `${plural(p.prompts, 'prompt')}, ${p.tasksDone} done, ${dur(p.activeMs)}` }))));
    }
    return ul;
  }

  /** The day as Markdown, limited to the entries the filters leave. This is what "Copy summary" copies. */
  function dayText(day, entries) {
    const d = longDate(day.date);
    const f = state.filter;
    const out = [`# ${d.weekday}, ${d.rest}${f.project ? `: ${f.project}` : ''}`, ''];
    const turns = entries.filter((e) => e.kind === 'turn');
    const tasks = entries.filter((e) => e.kind === 'task');
    const notes = entries.filter((e) => e.kind === 'note');
    const done = tasks.filter((e) => e.status === 'completed').length;
    if (filterActive(f)) out.push(`${plural(turns.length, 'prompt')}, ${done}/${tasks.length} tasks done.`, '');
    else out.push(`${dur(day.totals.activeMs)} active, ${plural(day.totals.sessions, 'session')}, ${plural(day.totals.prompts, 'prompt')}, ${day.totals.tasksDone}/${day.totals.tasksTotal} tasks done, ${plural(day.totals.filesTouched, 'file')} changed.`, '');
    const names = [];
    for (const e of entries) if (e.kind !== 'note' && e.projectName && !names.includes(e.projectName)) names.push(e.projectName);
    for (const name of names) {
      const pt = turns.filter((e) => e.projectName === name);
      const pk = tasks.filter((e) => e.projectName === name);
      out.push(`## ${name}`, '');
      if (pk.length) {
        for (const e of pk) out.push(`- [${e.status === 'completed' ? 'x' : ' '}] ${oneLine(e.subject, 160)}${e.status === 'in_progress' ? ' (in progress)' : ''}`);
        out.push('');
      }
      if (pt.length) {
        for (const e of pt) out.push(`- ${hhmm(e.ts)} ${oneLine(e.prompt, 120)}`);
        out.push('');
      }
    }
    if (notes.length) {
      out.push('## Notes', '');
      for (const n of notes) out.push(`- ${hhmm(n.ts)} ${oneLine(n.text, 200)}`);
      out.push('');
    }
    return out.join('\n').trimEnd() + '\n';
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
        await show();
      } catch {
        status.textContent = 'Note not saved: the ClaudeHouse server did not answer.';
      }
    });
    return form;
  }

  function dayView(day, date) {
    const d = longDate(date);
    const isToday = !STATIC && date === todayStr();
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
        dayFilters(day),
        projectStrip(day),
        el('div', { id: 'day-results' }, dayResults(day)),
      ],
      noteForm(date));
  }

  function emptyDay(date) {
    return el('div', { class: 'empty' },
      el('p', { class: 'empty-title', text: `No Claude activity was recorded on ${longDate(date).weekday}, ${longDate(date).rest}.` }),
      el('p', { class: 'muted' }, 'If you did work with Claude Code that day, check the setup: run ',
        el('code', { text: '/worklog:dashboard' }), ' in Claude Code, or ', el('code', { text: 'node plugin/app/cli.js doctor' }), ' in a terminal.'));
  }

  // ---------- week ----------

  function weekLabel(range) {
    const a = parseDate(range.from);
    const b = parseDate(range.to);
    const sameMonth = a.getMonth() === b.getMonth();
    const left = a.toLocaleDateString(undefined, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
    return `${left} to ${b.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }

  function weekChart(range) {
    const max = Math.max(1, ...range.days.map((d) => d.activeMs));
    const today = todayStr();
    return el('section', { class: 'weekchart', 'aria-label': 'Active time per day' },
      el('div', { class: 'section-head' },
        el('h2', { text: 'Active time per day' }),
        el('p', { class: 'muted', text: 'Pick a day to open it' })),
      el('ol', { class: 'bars' }, range.days.map((d) => {
        const date = parseDate(d.date);
        const has = d.prompts || d.tasksTotal || d.shots;
        const fill = el('span', { class: 'bar-fill' });
        fill.style.height = `${has ? Math.max(3, Math.round((d.activeMs / max) * 100)) : 0}%`;
        const long = date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
        const tip = has ? `${long}: ${dur(d.activeMs)} active, ${plural(d.prompts, 'prompt')}, ${d.tasksDone} tasks done` : `${long}: no activity`;
        const inner = [
          el('span', { class: 'bar-track' }, fill),
          el('span', { class: 'bar-day', text: date.toLocaleDateString(undefined, { weekday: 'short' }) }),
          el('span', { class: 'bar-date', text: date.getDate() }),
          el('span', { class: 'bar-val', text: has ? dur(d.activeMs) : '–' }),
        ];
        const cls = `wbar${d.date === today ? ' today' : ''}${has ? '' : ' none'}`;
        return el('li', {}, d.date > today
          ? el('span', { class: `${cls} future`, title: tip }, inner)
          : el('a', { class: cls, href: `#/day/${d.date}`, title: tip, 'aria-label': tip }, inner));
      })));
  }

  function checklist(title, items, emptyText) {
    return el('section', { class: 'weeklist', 'aria-label': title },
      el('div', { class: 'section-head' }, el('h2', { text: title }), el('p', { class: 'muted', text: plural(items.length, 'task') })),
      items.length
        ? el('ul', { class: 'checklist' }, items.map((t) => el('li', { class: t.status },
          el('span', { class: 'check', role: 'img', 'aria-label': t.status === 'completed' ? 'Done' : t.status === 'in_progress' ? 'In progress' : 'To do' }),
          el('a', { class: 'check-text', href: `#/day/${t.date}`, onclick: () => { state.focusKey = t.key || null; } }, t.subject),
          el('span', { class: 'check-meta' }, t.projectName ? [projectDot(t.projectName), t.projectName, ' · '] : null, shortDate(t.ts)))))
        : el('p', { class: 'muted', text: emptyText }));
  }

  /** The week as Markdown. This is what "Copy weekly summary" copies. */
  function weekText(range) {
    const t = range.totals;
    const out = [`# Week of ${weekLabel(range)}`, ''];
    out.push(`${dur(t.activeMs)} active on ${plural(t.activeDays, 'day')}, ${plural(t.sessions, 'session')}, ${plural(t.prompts, 'prompt')}, ${t.tasksDone}/${t.tasksTotal} tasks done, ${plural(t.filesTouched, 'file')} changed.`, '');
    out.push('## Projects', '');
    for (const p of range.projects) out.push(`- ${p.name}: ${dur(p.activeMs)}, ${plural(p.prompts, 'prompt')}, ${p.tasksDone} done`);
    if (range.done.length) {
      out.push('', '## Done', '');
      for (const e of range.done) out.push(`- [x] ${oneLine(e.subject, 160)}${e.projectName ? ` (${e.projectName})` : ''}`);
    }
    if (range.open.length) {
      out.push('', '## Still open', '');
      for (const e of range.open) out.push(`- [ ] ${oneLine(e.subject, 160)}${e.status === 'in_progress' ? ' (in progress)' : ''}${e.projectName ? ` (${e.projectName})` : ''}`);
    }
    if (range.notes.length) {
      out.push('', '## Notes', '');
      for (const n of range.notes) out.push(`- ${oneLine(n.text, 200)}`);
    }
    return out.join('\n') + '\n';
  }

  function weekView(range) {
    const today = todayStr();
    const thisWeek = weekOf(today).from;
    const isThisWeek = range.from === thisWeek;
    const prev = shiftDate(range.from, -7);
    const next = shiftDate(range.from, 7);
    const t = range.totals;
    const b = (v) => el('strong', { text: v });
    const link = (d, text, label) => d
      ? el('a', { class: 'btn', href: `#/week/${d}`, 'aria-label': label, title: label, text })
      : el('span', { class: 'btn disabled', 'aria-hidden': 'true', text });
    const head = el('header', { class: 'day-head' },
      el('div', { class: 'title-block' },
        el('h1', {}, el('span', { class: 'weekday', text: isThisWeek ? 'This week' : 'Week' }), el('span', { class: 'date', text: weekLabel(range) })),
        el('div', { class: 'badges' }, range.demo ? el('span', { class: 'badge demo', text: 'Demo data' }) : null)),
      el('div', { class: 'day-nav' },
        link(prev, '‹', 'Previous week'),
        isThisWeek ? el('span', { class: 'btn current', text: 'This week' }) : link(thisWeek, 'This week', 'Jump to this week'),
        link(next <= thisWeek ? next : null, '›', 'Next week'),
        t.activeDays ? copyButton('Copy summary', () => weekText(state.data), 'btn copy') : null));
    if (!t.activeDays) {
      return el('div', { class: 'day week' }, head, el('div', { class: 'empty' },
        el('p', { class: 'empty-title', text: 'No Claude activity was recorded in this week.' }),
        el('p', { class: 'muted', text: 'Use the arrows to look at another week.' })));
    }
    return el('div', { class: 'day week' },
      head,
      el('p', { class: 'totals' },
        b(dur(t.activeMs)), ' of active work on ', b(plural(t.activeDays, 'day')), ' across ', b(plural(range.projects.length, 'project')), ' and ', b(plural(t.sessions, 'session')), '. ',
        b(plural(t.prompts, 'prompt')), ', ', b(`${t.tasksDone}/${t.tasksTotal}`), ' tasks done, ', b(plural(t.filesTouched, 'file')), ' changed, ', b(plural(t.shots, 'screenshot')), '.'),
      weekChart(range),
      el('section', { class: 'weekprojects', 'aria-label': 'Projects this week' },
        el('div', { class: 'section-head' }, el('h2', { text: 'Projects' }), el('p', { class: 'muted', text: plural(range.projects.length, 'project') })),
        el('div', { class: 'table-wrap' }, el('table', { class: 'ptable' },
          el('thead', {}, el('tr', {}, ['Project', 'Active', 'Prompts', 'Done', 'Days'].map((h, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: h })))),
          el('tbody', {}, range.projects.map((p) => el('tr', {},
            el('th', { scope: 'row' }, el('a', { class: 'pt-name', href: `#/sessions/project/${encodeURIComponent(p.name)}` }, projectDot(p.name), p.name)),
            el('td', { class: 'num', text: dur(p.activeMs) }),
            el('td', { class: 'num', text: p.prompts }),
            el('td', { class: 'num', text: p.tasksDone }),
            el('td', { class: 'num', text: p.days }))))))),
      checklist('Done this week', range.done, 'No tasks were completed this week.'),
      range.open.length ? checklist('Still open', range.open, '') : null,
      range.notes.length ? el('section', { class: 'weeklist', 'aria-label': 'Notes' },
        el('div', { class: 'section-head' }, el('h2', { text: 'Notes' })),
        el('div', { class: 'task-stack' }, range.notes.map((n) => noteCard({ text: n.text, projectName: n.projectName, shots: [] }, [], null)))) : null);
  }

  // ---------- search ----------

  const KIND_LABEL = { turn: 'Prompt', task: 'Task', note: 'Note', session: 'Session' };
  const FIELD_LABEL = { reply: 'In the reply', file: 'In a changed file', description: 'In the description', prompt: 'Further in the prompt', note: 'Further in the note' };

  function searchResults(data) {
    const q = state.route && state.route.q;
    if (!q) {
      return [el('div', { class: 'empty' },
        el('p', { class: 'empty-title', text: 'Search everything you have done with Claude.' }),
        el('p', { class: 'muted', text: 'Prompts, replies, changed files, tasks and notes, across every day, session and project. All the words you type must appear.' }))];
    }
    if (!data.total) {
      return [el('div', { class: 'empty' },
        el('p', { class: 'empty-title' }, 'Nothing found for ', el('q', { text: q }), '.'),
        el('p', { class: 'muted', text: 'Try fewer or shorter words. Search matches parts of words, in any order.' }))];
    }
    const out = [el('p', { class: 'muted result-count', role: 'status',
      text: data.truncated ? `${data.total} results, showing the newest ${data.results.length}.` : plural(data.total, 'result') + '.' })];
    let date = null;
    let list = null;
    for (const r of data.results) {
      if (r.date !== date) {
        date = r.date;
        const d = longDate(date);
        list = el('ol', { class: 'results' });
        out.push(el('section', { class: 'result-day' },
          el('h2', {}, el('a', { href: `#/day/${date}`, text: `${d.weekday}, ${d.rest}` })),
          list));
      }
      const href = r.kind === 'session' ? `#/session/${encodeURIComponent(r.sessionId)}` : `#/day/${r.date}`;
      list.appendChild(el('li', {}, el('a', { class: `result kind-${r.kind}`, href, onclick: () => { state.focusKey = r.kind === 'session' ? null : r.key; } },
        el('span', { class: 'result-meta' },
          el('time', { datetime: r.ts, text: hhmm(r.ts) }),
          el('span', { class: 'badge small kind', text: KIND_LABEL[r.kind] || r.kind }),
          r.projectName ? el('span', { class: 'proj' }, projectDot(r.projectName), r.projectName) : null,
          r.kind === 'task' ? el('span', { text: r.status === 'completed' ? 'Done' : r.status === 'in_progress' ? 'In progress' : 'To do' }) : null,
          r.shots ? el('span', { text: plural(r.shots, 'screenshot') }) : null),
        el('span', { class: 'result-title' }, hl(r.title, data.terms)),
        r.snippet ? el('span', { class: 'result-snippet' }, el('span', { class: 'field-label', text: `${FIELD_LABEL[r.field] || 'Match'}: ` }), hl(r.snippet, data.terms)) : null)));
    }
    return out;
  }

  function onSearchText(value) {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(async () => {
      if (!state.route || state.route.view !== 'search') return;
      try { history.replaceState(null, '', `#/search/${encodeURIComponent(value.trim())}`); } catch { /* keep going without the address */ }
      const route = parseRoute();
      if (route.view !== 'search') return;
      state.route = route;
      const seq = startLoading(route, route);
      let data;
      try { data = await load(route); } catch { stopLoading(seq); return; }
      if (seq !== state.loadSeq) return;
      state.data = data;
      state.lastJson = comparable(data);
      const box = document.getElementById('search-results');
      if (box) { box.replaceChildren(); append(box, searchResults(data)); }
      stopLoading(seq);
    }, SEARCH_DELAY_MS);
  }

  function searchView(data) {
    const input = searchField('search-box', 'Search all history', 'Search prompts, replies, files, tasks, notes…', state.route.q, onSearchText);
    input.classList.add('big');
    setTimeout(() => { if (document.contains(input) && !state.lightbox) input.focus(); }, 0);
    return el('div', { class: 'page search' },
      el('div', { class: 'section-head' }, el('h1', { class: 'page-title', text: 'Search' }), el('p', { class: 'muted', text: 'All days, sessions and projects' })),
      el('form', { class: 'search-form', role: 'search', onsubmit: (ev) => ev.preventDefault() }, input),
      el('div', { id: 'search-results' }, searchResults(data)));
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
        const href = `#/sessions/project/${encodeURIComponent(p.name)}`;
        return el('li', { class: 'project-card' },
          el('h2', {}, projectDot(p.name), el('a', { href, text: p.name })),
          p.path ? el('p', { class: 'path', title: p.path, text: p.path }) : null,
          el('dl', { class: 'counts' },
            el('div', {}, el('dt', { text: 'Sessions' }), el('dd', { text: p.sessions })),
            el('div', {}, el('dt', { text: 'Prompts' }), el('dd', { text: p.prompts })),
            el('div', {}, el('dt', { text: 'Tasks done' }), el('dd', { text: p.tasksDone })),
            el('div', {}, el('dt', { text: 'Screenshots' }), el('dd', { text: p.shots }))),
          el('p', { class: 'card-foot' }, el('span', { class: 'muted', text: last }), el('a', { href, text: 'See its sessions' })));
      })));
  }

  function localDay(iso) {
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // ---------- sessions ----------

  function filteredSessions(rows) {
    const f = state.sfilter;
    const terms = termsOf(f.q);
    const today = todayStr();
    const since = f.when === '7' || f.when === '30' ? Date.now() - Number(f.when) * 86400000 : null;
    const out = rows.filter((r) => {
      if (f.project && r.projectName !== f.project) return false;
      if (f.when === 'today' && localDay(r.endedAt) !== today && localDay(r.startedAt) !== today) return false;
      if (since !== null && !((Date.parse(r.endedAt) || Date.parse(r.startedAt) || 0) >= since)) return false;
      if (terms.length) {
        const hay = `${r.title}\n${r.projectName}\n${r.gitBranch || ''}\n${r.model || ''}`.toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
    const time = (r) => Date.parse(r.endedAt) || Date.parse(r.startedAt) || 0;
    if (f.sort === 'oldest') out.sort((a, b) => time(a) - time(b));
    else if (f.sort === 'prompts') out.sort((a, b) => b.prompts - a.prompts || time(b) - time(a));
    else if (f.sort === 'active') out.sort((a, b) => b.activeMs - a.activeMs || time(b) - time(a));
    else out.sort((a, b) => time(b) - time(a));
    return out;
  }

  function sessionResults(rows) {
    const f = state.sfilter;
    const shown = filteredSessions(rows);
    const terms = termsOf(f.q);
    const filtered = !!(f.q.trim() || f.project || f.when !== 'all');
    const clear = () => el('button', { type: 'button', class: 'link', text: 'Clear filters', onclick: () => {
      state.sfilter = newSessionFilter();
      if (state.route.project !== undefined) location.hash = '#/sessions'; else paintView(true);
    } });
    if (!shown.length) {
      return [el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: 'No sessions match these filters.' }), el('p', {}, clear()))];
    }
    return [
      filtered ? el('p', { class: 'muted filter-note', role: 'status' }, `Showing ${shown.length} of ${plural(rows.length, 'session')}. `, clear()) : null,
      el('div', { class: 'session-list', role: 'table', 'aria-label': 'Sessions' },
        el('div', { class: 'srow head', role: 'row' },
          ['Session', 'Project', 'Started', 'Active', 'Prompts', 'Tasks'].map((h) => el('span', { role: 'columnheader', text: h }))),
        shown.map((r) => el('a', { class: 'srow', role: 'row', href: `#/session/${encodeURIComponent(r.id)}` },
          el('span', { class: 'stitle', role: 'cell' }, hl(r.title, terms)),
          el('span', { class: 'sproj', role: 'cell' }, projectDot(r.projectName), r.projectName, r.source === 'claude-ai' ? el('span', { class: 'badge small', text: 'claude.ai' }) : null),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Started', text: r.startedAt ? `${shortDate(r.startedAt)}, ${hhmm(r.startedAt)}` : '' }),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Active', text: dur(r.activeMs) }),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Prompts', text: r.prompts }),
          el('span', { class: 'snum', role: 'cell', 'data-label': 'Tasks', text: r.tasksTotal ? `${r.tasksDone}/${r.tasksTotal}` : '–' })))),
    ];
  }

  function updateSessionResults() {
    const box = document.getElementById('session-results');
    if (!box || !Array.isArray(state.data)) return;
    box.replaceChildren();
    append(box, sessionResults(state.data));
  }

  function sessionsView(rows) {
    if (!rows.length) {
      return el('div', { class: 'page' }, el('h1', { class: 'page-title', text: 'Sessions' }),
        el('div', { class: 'empty' }, el('p', { class: 'empty-title', text: 'No sessions yet.' }),
          el('p', { class: 'muted' }, 'Run ', el('code', { text: 'node plugin/app/cli.js doctor' }), ' to check where ClaudeHouse is looking.')));
    }
    const f = state.sfilter;
    const names = [...new Set(rows.map((r) => r.projectName).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (f.project && !names.includes(f.project)) names.unshift(f.project);
    const set = (k) => (v) => { state.sfilter[k] = v; updateSessionResults(); };
    return el('div', { class: 'page' },
      el('div', { class: 'section-head' }, el('h1', { class: 'page-title', text: 'Sessions' }), el('p', { class: 'muted', text: plural(rows.length, 'session') })),
      el('div', { class: 'toolbar', role: 'search', 'aria-label': 'Filter sessions' },
        searchField('session-filter', 'Filter sessions', 'Filter by title, project or branch…', f.q, set('q')),
        selectField('Project', [['', 'All projects']].concat(names.map((n) => [n, n])), f.project, set('project')),
        selectField('When', [['all', 'Any time'], ['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']], f.when, set('when')),
        selectField('Sort', [['recent', 'Newest first'], ['oldest', 'Oldest first'], ['prompts', 'Most prompts'], ['active', 'Longest active']], f.sort, set('sort'))),
      el('div', { id: 'session-results' }, sessionResults(rows)));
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
    // Only real Claude Code sessions can be picked up again; imported chats and demo data cannot.
    const resume = s.source !== 'claude-ai' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.id) ? `claude --resume ${s.id}` : null;
    return el('div', { class: 'page session' },
      el('p', { class: 'crumb' }, el('a', { href: '#/sessions', text: 'All sessions' })),
      el('h1', { class: 'page-title', text: s.title }),
      el('p', { class: 'session-meta' },
        el('a', { class: 'proj', href: `#/sessions/project/${encodeURIComponent(s.projectName)}` }, projectDot(s.projectName), s.projectName),
        s.startedAt ? el('a', { href: `#/day/${localDay(s.startedAt)}`, text: `${shortDate(s.startedAt)}, ${hhmm(s.startedAt)} to ${hhmm(s.endedAt)}` }) : null,
        s.gitBranch && s.gitBranch !== 'HEAD' ? el('span', { text: `branch ${s.gitBranch}` }) : null,
        s.models && s.models.length ? el('span', { text: s.models[s.models.length - 1] }) : null,
        s.source === 'claude-ai' ? el('span', { class: 'badge small', text: 'claude.ai' }) : null),
      totalsLine({ sessions: 1, prompts: turns.length, tasksDone: done, tasksTotal: tasks.length, filesTouched: (s.stats && s.stats.filesTouched) || 0, shots: all.length, activeMs: turns.reduce((a, t) => a + Math.min(30 * 60000, Math.max(0, Date.parse(t.endTs) - Date.parse(t.ts) || 0)), 0) }, 1, true),
      resume ? el('div', { class: 'resume' },
        el('p', { class: 'resume-text' }, 'Pick this session up again', s.projectPath ? [' from ', el('code', { text: s.projectPath })] : null, ':'),
        el('div', { class: 'resume-cmd' }, el('code', { text: resume }), copyButton('Copy', () => resume, 'btn small'))) : null,
      tasks.length ? el('section', { class: 'tasks-block', 'aria-label': 'Tasks' }, el('h2', { text: 'Tasks' }), el('div', { class: 'task-stack' }, tasks.map((t) => taskCard(t, all, null)))) : null,
      el('section', { class: 'log', 'aria-label': 'Turns' },
        el('div', { class: 'log-head' }, el('h2', { text: 'Turns' }), turns.length > 1 ? orderToggle(() => {
          const list = document.querySelector('.session .log .timeline');
          if (list) list.replaceWith(timelineList(ordered(turns), all, null));
        }) : null),
        turns.length ? timelineList(ordered(turns), all, null) : el('p', { class: 'muted', text: 'No prompts in this session.' })),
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

  // ---------- keyboard ----------

  // "/" searches, arrow keys step through days or weeks, "t" jumps to today.
  function onShortcut(e) {
    if (state.lightbox || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTextField(e.target)) return;
    const r = state.route;
    if (!r) return;
    if (e.key === '/') {
      e.preventDefault();
      const here = document.getElementById(r.view === 'search' ? 'search-box' : STATIC ? 'day-filter' : '');
      if (here) here.focus(); else location.hash = '#/search/';
      return;
    }
    const today = todayStr();
    if (r.view === 'day' && !STATIC) {
      if (e.key === 'ArrowLeft') location.hash = `#/day/${shiftDate(r.date, -1)}`;
      else if (e.key === 'ArrowRight' && r.date < today) location.hash = `#/day/${shiftDate(r.date, 1)}`;
      else if (e.key === 't' && r.date !== today) location.hash = `#/day/${today}`;
    } else if (r.view === 'week') {
      const thisWeek = weekOf(today).from;
      if (e.key === 'ArrowLeft') location.hash = `#/week/${shiftDate(r.date, -7)}`;
      else if (e.key === 'ArrowRight' && r.date < thisWeek) location.hash = `#/week/${shiftDate(r.date, 7)}`;
      else if (e.key === 't' && r.date !== thisWeek) location.hash = `#/week/${thisWeek}`;
    }
  }

  // ---------- start ----------

  function start() {
    initTheme();
    if (STATIC) {
      root.classList.add('static');
      for (const a of document.querySelectorAll('[data-nav]:not([data-nav="day"])')) a.remove();
      for (const a of document.querySelectorAll('a[href="#/day/today"]')) a.setAttribute('href', `#/day/${STATIC.defaultDate}`);
    }
    window.addEventListener('hashchange', () => { closeLightbox(); clearTimeout(state.searchTimer); state.lastJson = ''; show(); });
    document.addEventListener('keydown', onShortcut);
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
