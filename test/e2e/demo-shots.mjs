// Screenshots of the dashboard with demo data (not part of `npm test`).
// Run: NODE_PATH=$(npm root -g) node test/e2e/demo-shots.mjs <demo home> <out dir>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [home = '/tmp/demo-home', out = '/home/claude/ref/shots'] = process.argv.slice(2);
process.env.CLAUDEHOUSE_HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, 'no-claude-dir');
mkdirSync(out, { recursive: true });

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { startServer } = await import('../../plugin/app/lib/server.js');
const { server, url } = await startServer({ port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];

async function shot(name, hash, { width = 1280, height = 900, scheme = 'light', full = true, wait = '.timeline .row, .project-card, a.srow' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${name}: ${m.text()}`); });
  await page.goto(url + hash);
  await page.waitForSelector(wait);
  await page.evaluate(async () => {
    for (const i of document.querySelectorAll('img')) i.loading = 'eager';
    await Promise.all([...document.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  });
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  if (w[0] > w[1]) problems.push(`${name}: horizontal scroll ${w[0]} > ${w[1]}`);
  const file = join(out, `${name}.png`);
  await page.screenshot({ path: file, fullPage: full });
  console.log(file);
  await ctx.close();
  return page;
}

await shot('day-desktop', '#/day/today');
await shot('projects-desktop', '#/projects');
await shot('sessions-desktop', '#/sessions');
await shot('session-desktop', '#/session/demo-harbor-nav');
await shot('day-phone', '#/day/today', { width: 390, height: 844 });
await shot('day-phone-360', '#/day/today', { width: 360, height: 740 });
await shot('day-desktop-dark', '#/day/today', { scheme: 'dark' });
await shot('day-phone-dark', '#/day/today', { width: 390, height: 844, scheme: 'dark' });
await shot('sessions-phone', '#/sessions', { width: 390, height: 844 });

// lightbox
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url + '#/day/today');
  await page.waitForSelector('.gallery .shot');
  await page.click('.gallery .shot >> nth=2');
  await page.waitForSelector('.lightbox img');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(out, 'lightbox-desktop.png') });
  console.log(join(out, 'lightbox-desktop.png'));
  await ctx.close();
}

await browser.close();
server.close();
console.log(problems.length ? `problems:\n${problems.join('\n')}` : 'no problems');
