// Real-browser check of the dashboard (not part of `npm test`).
// Run: NODE_PATH=$(npm root -g) node test/e2e/browser-check.mjs [outDir]
// Needs Playwright (global) and Chrome at /usr/bin/google-chrome (or CHROME_PATH).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpHome, fixture } from '../helpers.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const OUT = process.argv[2] || '/home/claude/ref';
mkdirSync(OUT, { recursive: true });

const { ingestTranscript } = await import('../../plugin/app/lib/scan.js');
const { startServer } = await import('../../plugin/app/lib/server.js');

tmpHome();
for (const f of ['basic', 'tasks', 'todos', 'images', 'midnight']) await ingestTranscript(fixture(`${f}.jsonl`));
const { server, url } = await startServer({ port: 0 });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); };

async function dayCheck(width, height, name) {
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Manila' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${url}#/day/2026-12-01`);
  await page.waitForSelector('.timeline .row');
  await page.evaluate(async () => {
    for (const i of document.querySelectorAll('#app img')) i.loading = 'eager';
    await Promise.all([...document.querySelectorAll('#app img')].map((i) => i.decode().catch(() => {})));
  });
  const r = await page.evaluate(() => ({
    injected: document.querySelectorAll('#app script, #app b').length,
    literal: document.body.textContent.includes('<script>alert(1)</script>'),
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    rows: document.querySelectorAll('.timeline .row').length,
    imgs: [...document.querySelectorAll('#app img')].filter((i) => i.complete && i.naturalWidth > 0).length,
  }));
  check(r.injected === 0, `${name}: markup in a prompt creates no elements`);
  check(r.literal, `${name}: markup prompt is shown literally`);
  check(r.scrollW <= r.innerW, `${name}: no horizontal scroll (${r.scrollW} <= ${r.innerW})`);
  check(r.rows >= 8, `${name}: timeline has rows (${r.rows})`);
  check(r.imgs >= 2, `${name}: screenshots load (${r.imgs})`);
  check(errors.length === 0, `${name}: no console errors ${errors.join(' | ')}`);
  await page.screenshot({ path: join(OUT, `fixtures-day-${name}.png`), fullPage: true });
  // lightbox
  await page.click('.gallery .shot');
  check(await page.isVisible('.lightbox'), `${name}: lightbox opens`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  check(!(await page.isVisible('.lightbox')), `${name}: Esc closes lightbox`);
  // project filter
  await page.click('.project-chip >> nth=0');
  await page.waitForSelector('.project-chip.on');
  const filtered = await page.evaluate(() => document.querySelectorAll('.timeline .row').length);
  check(filtered < r.rows, `${name}: project filter narrows timeline (${filtered} < ${r.rows})`);
  // newest first is the default, ordered by when each entry last changed
  await page.goto(`${url}#/day/2026-12-01`);
  await page.waitForSelector('.timeline .row');
  const times = () => page.evaluate(() => [...document.querySelectorAll('.timeline .row .rail time')].map((t) => Date.parse(t.getAttribute('datetime'))));
  const desc = await times();
  check(desc.every((t, i) => i === 0 || desc[i - 1] >= t), `${name}: newest first by default, by latest time`);
  check(await page.isVisible('.seg.order button.on[data-value="newest"]'), `${name}: Newest first is selected`);
  const spans = await page.evaluate(() => [...document.querySelectorAll('.timeline .until')].map((x) => x.textContent));
  check(spans.length > 0 && spans.every((x) => x.startsWith('from ')), `${name}: long prompts show the latest time with "from" the start`);
  await page.click('.seg.order button[data-value="oldest"]');
  const asc = await times();
  check(asc.every((t, i) => i === 0 || asc[i - 1] <= t), `${name}: Oldest first puts the day in start order`);
  await page.reload();
  await page.waitForSelector('.timeline .row');
  check(await page.isVisible('.seg.order button.on[data-value="oldest"]'), `${name}: the order choice is remembered`);
  const rw = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  check(rw[0] <= rw[1], `${name}: no horizontal scroll with the order switch (${rw[0]} <= ${rw[1]})`);
  await page.screenshot({ path: `/tmp/order-${name}.png` });
  await ctx.close();
}

await dayCheck(1280, 900, 'desktop');
await dayCheck(390, 844, 'phone');
await dayCheck(360, 740, 'phone360');

// Loading state, filters, search, week view, sessions filters.
async function featureCheck(width, height, name) {
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Manila', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const noOverflow = async (what) => {
    const r = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(r[0] <= r[1], `${name}: ${what} has no horizontal scroll (${r[0]} <= ${r[1]})`);
  };
  const rows = () => page.evaluate(() => document.querySelectorAll('.timeline .row').length);

  await page.goto(`${url}#/day/2026-12-01`);
  await page.waitForSelector('.timeline .row');
  const allRows = await rows();

  // Slow answers: the bar shows at once, and a new kind of view gets a skeleton.
  let slow = 700;
  await page.route('**/api/**', async (route) => { if (slow) await new Promise((r) => setTimeout(r, slow)); await route.continue(); });
  await page.click('[data-nav="sessions"]');
  await page.waitForTimeout(60);
  const early = await page.evaluate(() => ({
    busy: document.documentElement.classList.contains('busy'),
    ariaBusy: document.getElementById('app').getAttribute('aria-busy'),
    bar: getComputedStyle(document.getElementById('progress')).opacity,
    nav: document.querySelector('[data-nav="sessions"]').getAttribute('aria-current'),
  }));
  check(early.busy && early.ariaBusy === 'true', `${name}: switching views marks the page busy straight away`);
  check(Number(early.bar) > 0.9, `${name}: progress bar is visible while loading (opacity ${early.bar})`);
  check(early.nav === 'page', `${name}: the tab you picked is highlighted before the data arrives`);
  await page.waitForSelector('.skeleton');
  check(true, `${name}: a skeleton replaces the old view during a slow switch`);
  await page.screenshot({ path: join(OUT, `loading-${name}.png`) });
  await page.waitForSelector('.session-list a.srow');
  const after = await page.evaluate(() => ({
    busy: document.documentElement.classList.contains('busy'),
    ariaBusy: document.getElementById('app').getAttribute('aria-busy'),
    sk: document.querySelectorAll('.skeleton').length,
  }));
  check(!after.busy && after.ariaBusy === 'false' && after.sk === 0, `${name}: busy state clears when the view arrives`);

  // Same kind of view (day to day): bar and dimmed content, no skeleton.
  await page.goto(`${url}#/day/2026-12-01`);
  await page.waitForSelector('.timeline .row');
  await page.click('.day-nav a[aria-label="Previous day"]');
  await page.waitForTimeout(350);
  const mid = await page.evaluate(() => ({
    busy: document.documentElement.classList.contains('busy'),
    sk: document.querySelectorAll('.skeleton').length,
    dim: Number(getComputedStyle(document.getElementById('app')).opacity),
  }));
  check(mid.busy && mid.sk === 0 && mid.dim < 0.9, `${name}: day-to-day switch dims the old day and keeps it in place (opacity ${mid.dim})`);
  await page.waitForFunction(() => !document.documentElement.classList.contains('busy'));
  check(page.url().endsWith('#/day/2026-11-30') && (await page.isVisible('.empty-title')), `${name}: the other day rendered (an empty one)`);
  slow = 0;

  // A fast switch still shows the bar finishing.
  await page.goto(`${url}#/day/2026-12-01`);
  await page.waitForFunction(() => document.documentElement.classList.contains('loaded'));
  check(true, `${name}: a fast switch still flashes the progress bar`);
  await page.waitForSelector('.timeline .row');

  // Day filters.
  await page.fill('#day-filter', 'responsive');
  await page.waitForFunction((n) => document.querySelectorAll('.timeline .row').length < n, allRows);
  const f1 = await page.evaluate(() => ({
    rows: document.querySelectorAll('.timeline .row').length,
    marks: document.querySelectorAll('.timeline mark').length,
    focused: document.activeElement && document.activeElement.id,
    note: (document.querySelector('.filter-note') || {}).textContent || '',
  }));
  check(f1.rows >= 1 && f1.rows < allRows, `${name}: typing in the filter narrows the day (${f1.rows} of ${allRows})`);
  check(f1.marks >= 1, `${name}: matches are highlighted`);
  check(f1.focused === 'day-filter', `${name}: the filter box keeps focus while typing`);
  check(/Showing \d+ of \d+ entries/.test(f1.note), `${name}: filter count is shown ("${f1.note.trim()}")`);
  await page.fill('#day-filter', '<b>x</b><img src=x onerror=alert(1)>');
  check(await page.evaluate(() => document.querySelectorAll('#app b, #app img[src="x"]').length === 0), `${name}: markup typed in the filter creates no elements`);
  await page.fill('#day-filter', '');
  await page.click('.seg button[data-value="task"]');
  const f2 = await page.evaluate(() => [...document.querySelectorAll('.timeline .row')].map((r) => r.className));
  check(f2.length > 0 && f2.every((c) => c.includes('kind-task')), `${name}: "Tasks" shows only tasks (${f2.length})`);
  await page.click('.seg button[data-value="open"]');
  const f3 = await page.evaluate(() => [...document.querySelectorAll('.timeline .task')].map((r) => r.className));
  check(f3.length > 0 && f3.every((c) => !c.includes('completed')), `${name}: "Open tasks" hides finished ones (${f3.length})`);
  await page.click('.seg button[data-value="all"]');
  await page.click('.toolbar .toggle');
  const f4 = await page.evaluate(() => [...document.querySelectorAll('.timeline .row')].every((r) => r.querySelector('.shot')));
  check(f4 && (await rows()) > 0, `${name}: "With screenshots" keeps only entries that have one`);
  await page.click('.filter-note .link');
  check((await rows()) === allRows, `${name}: "Clear filters" restores the day`);
  await noOverflow('day with filter bar');
  await page.screenshot({ path: join(OUT, `filters-${name}.png`) });

  // Copy summary.
  await page.click('.btn.copy');
  await page.waitForFunction(() => document.querySelector('.btn.copy').textContent === 'Copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check(clip.startsWith('# Tuesday') && clip.includes('- [x] Build nav') && clip.includes('## acme-shop') && clip.includes('tasks done'), `${name}: "Copy summary" puts the day on the clipboard as Markdown`);
  await page.click('.project-chip[data-value="bez-agency"]');
  await page.click('.btn.copy');
  await page.waitForFunction(() => document.querySelector('.btn.copy').textContent === 'Copied');
  const clip2 = await page.evaluate(() => navigator.clipboard.readText());
  check(clip2.includes('bez-agency') && !clip2.includes('## acme-shop'), `${name}: the copied summary follows the filters`);

  // Week.
  await page.goto(`${url}#/week/2026-12-03`);
  await page.waitForSelector('.bars .wbar');
  const w = await page.evaluate(() => ({
    bars: document.querySelectorAll('.bars .wbar').length,
    filled: [...document.querySelectorAll('.bar-fill')].filter((b) => b.getBoundingClientRect().height > 2).length,
    rows: document.querySelectorAll('.ptable tbody tr').length,
    done: document.querySelectorAll('.checklist li').length,
    title: document.querySelector('.date').textContent,
  }));
  check(w.bars === 7 && w.filled === 2, `${name}: week chart has 7 days, 2 with bars (${w.bars}, ${w.filled})`);
  check(w.rows >= 2 && w.done >= 2, `${name}: week lists projects and tasks (${w.rows}, ${w.done})`);
  check(/30 Nov|Nov 30/.test(w.title), `${name}: week starts on Monday ("${w.title}")`);
  await noOverflow('week');
  await page.screenshot({ path: join(OUT, `week-${name}.png`), fullPage: true });
  await page.click('.bars a.wbar >> nth=1');
  await page.waitForSelector('.timeline .row');
  check(page.url().endsWith('#/day/2026-12-01'), `${name}: a bar opens its day`);

  // Search.
  await page.keyboard.press('/');
  await page.waitForSelector('#search-box');
  check(await page.evaluate(() => document.activeElement.id === 'search-box'), `${name}: "/" opens search with the box focused`);
  await page.keyboard.type('hero');
  await page.waitForSelector('.result');
  const s1 = await page.evaluate(() => ({
    n: document.querySelectorAll('.result').length,
    marks: document.querySelectorAll('.result mark').length,
    focused: document.activeElement.id,
    hash: location.hash,
  }));
  check(s1.n >= 1 && s1.marks >= 1, `${name}: search finds and highlights (${s1.n} results)`);
  check(s1.focused === 'search-box' && s1.hash === '#/search/hero', `${name}: search keeps focus and updates the address (${s1.hash})`);
  await page.fill('#search-box', '<script>alert(1)</script>');
  await page.waitForFunction(() => location.hash.includes('script'));
  await page.waitForFunction(() => !document.documentElement.classList.contains('busy'));
  check(await page.evaluate(() => document.querySelectorAll('#app script').length === 0), `${name}: searching for markup creates no elements`);
  await noOverflow('search');
  await page.fill('#search-box', 'zzzznothing');
  await page.waitForFunction(() => /Nothing found/.test(document.getElementById('search-results').textContent));
  check(true, `${name}: empty search result says so`);
  await page.fill('#search-box', 'responsive');
  await page.waitForSelector('.result.kind-turn');
  await page.screenshot({ path: join(OUT, `search-${name}.png`) });
  await page.click('.result.kind-turn');
  await page.waitForSelector('.row.flash');
  const flash = await page.evaluate(() => {
    const r = document.querySelector('.row.flash').getBoundingClientRect();
    return { text: document.querySelector('.row.flash').textContent, inView: r.top >= 0 && r.top < window.innerHeight };
  });
  check(flash.text.includes('Make it responsive') && flash.inView, `${name}: a search result opens its day at that entry`);

  // Sessions filters.
  await page.goto(`${url}#/sessions`);
  await page.waitForSelector('.session-list a.srow');
  const total = await page.evaluate(() => document.querySelectorAll('.session-list a.srow').length);
  await page.fill('#session-filter', 'nav');
  await page.waitForFunction((n) => document.querySelectorAll('.session-list a.srow').length < n, total);
  check(await page.evaluate(() => document.activeElement.id === 'session-filter'), `${name}: sessions filter keeps focus`);
  await page.fill('#session-filter', '');
  await page.selectOption('.toolbar select >> nth=0', 'acme-shop');
  const only = await page.evaluate(() => [...document.querySelectorAll('.session-list a.srow .sproj')].map((n) => n.textContent));
  check(only.length > 0 && only.length < total && only.every((t) => t.includes('acme-shop')), `${name}: project filter on sessions (${only.length} of ${total})`);
  await page.selectOption('.toolbar select >> nth=2', 'prompts');
  const counts = await page.evaluate(() => [...document.querySelectorAll('.session-list a.srow')].map((r) => Number(r.querySelectorAll('.snum')[2].textContent)));
  check(counts.every((c, i) => i === 0 || counts[i - 1] >= c), `${name}: sort by most prompts (${counts.join(',')})`);
  await noOverflow('sessions with filters');
  await page.screenshot({ path: join(OUT, `sessions-${name}.png`) });
  await page.goto(`${url}#/projects`);
  await page.waitForSelector('.project-card a');
  await page.click('.project-card h2 a >> nth=0');
  await page.waitForSelector('.session-list a.srow');
  check(page.url().includes('#/sessions/project/'), `${name}: a project card opens its sessions`);

  // Keyboard: arrows step through days.
  await page.goto(`${url}#/day/2026-12-02`);
  await page.waitForSelector('.timeline .row');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => location.hash === '#/day/2026-12-01');
  check(true, `${name}: left arrow goes to the previous day`);
  check(errors.length === 0, `${name}: no console errors in feature checks ${errors.join(' | ')}`);
  await ctx.close();
}

await featureCheck(1280, 900, 'features-desktop');
await featureCheck(360, 740, 'features-phone360');

// Export mode, opened from file:// (Task 11).
try {
  const { exportDay } = await import('../../plugin/app/lib/export.js');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'ch-export-'));
  const { indexPath } = exportDay('2026-12-01', dir);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Manila' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`file://${indexPath}`);
  await page.waitForSelector('.timeline .row');
  await page.evaluate(async () => {
    for (const i of document.querySelectorAll('#app img')) i.loading = 'eager';
    await Promise.all([...document.querySelectorAll('#app img')].map((i) => i.decode().catch(() => {})));
  });
  const r = await page.evaluate(() => ({
    scripts: document.querySelectorAll('#app script').length,
    rows: document.querySelectorAll('.timeline .row').length,
    imgs: [...document.querySelectorAll('#app img')].filter((i) => i.complete && i.naturalWidth > 0).length,
    literal: document.body.textContent.includes('<script>alert(1)</script>'),
  }));
  check(r.scripts === 0, 'export: no script elements inside #app');
  check(r.rows >= 8, `export: timeline renders from file:// (${r.rows})`);
  check(r.imgs >= 2, `export: screenshots load from file:// (${r.imgs})`);
  check(r.literal, 'export: markup prompt shown literally');
  check(errors.length === 0, `export: no page errors ${errors.join(' | ')}`);
  await page.screenshot({ path: join(OUT, 'fixtures-export-phone.png'), fullPage: true });
  await ctx.close();
} catch (err) {
  if (err && err.code === 'ERR_MODULE_NOT_FOUND') console.log('skip export check (export.js not built yet)');
  else { failures.push(`export check threw: ${err && err.message}`); console.log(err); }
}

await browser.close();
server.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nall browser checks passed');
process.exit(failures.length ? 1 : 0);
