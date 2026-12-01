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
  await ctx.close();
}

await dayCheck(1280, 900, 'desktop');
await dayCheck(390, 844, 'phone');
await dayCheck(360, 740, 'phone360');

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
