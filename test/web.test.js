import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP } from './helpers.js';

const web = (f) => readFileSync(join(APP, 'web', f), 'utf8');

test('index.html is self-contained', () => {
  const html = web('index.html');
  assert.ok(html.includes('<div id="app"'));
  assert.ok(html.includes('app.js'));
  assert.ok(html.includes('styles.css'));
  assert.ok(!/https?:\/\//.test(html));
});

test('app.js never puts unescaped data into innerHTML', () => {
  const js = web('app.js');
  const re = /\.(?:innerHTML|outerHTML)\s*\+?=\s*([^;]*)/g;
  let m;
  while ((m = re.exec(js))) {
    assert.ok(/^esc\(/.test(m[1].trim()) || /^''$|^""$/.test(m[1].trim()), `unsafe innerHTML: ${m[0]}`);
  }
  assert.ok(!/insertAdjacentHTML/.test(js));
  assert.ok(!/\beval\(/.test(js));
  assert.ok(!/document\.write/.test(js));
  assert.ok(!/new Function\(/.test(js));
  assert.ok(!/https?:\/\//.test(js));
  assert.ok(js.length > 1000);
});

test('styles.css has dark mode and a phone breakpoint', () => {
  const css = web('styles.css');
  assert.ok(css.includes('prefers-color-scheme'));
  assert.ok(/max-width:\s*(720|719)px/.test(css));
  assert.ok(!/@import|url\(\s*['"]?https?:/.test(css));
});

test('the page has a loading indicator and the new views', () => {
  const html = web('index.html');
  const js = web('app.js');
  const css = web('styles.css');
  assert.ok(html.includes('id="progress"'));
  for (const nav of ['day', 'week', 'projects', 'sessions', 'search']) assert.ok(html.includes(`data-nav="${nav}"`), nav);
  assert.ok(js.includes("setAttribute('aria-busy', 'true')"));
  assert.ok(js.includes("classList.add('busy')"));
  assert.ok(/\.busy \.progress/.test(css));
  assert.ok(/\.skeleton/.test(css));
  assert.ok(css.includes('prefers-reduced-motion'));
});

test('timelines can be shown newest or oldest first, and the choice is remembered', () => {
  const js = web('app.js');
  assert.ok(js.includes("'claudehouse-order'"));
  assert.ok(js.includes('Newest first') && js.includes('Oldest first'));
  assert.ok(/function storedOrder\(\)[\s\S]*?try[\s\S]*?catch/.test(js));
  assert.ok(js.includes('from ${hhmm(e.ts)}'));
});
