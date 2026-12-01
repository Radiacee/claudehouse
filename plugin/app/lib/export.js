// Writes one day as a folder that opens from disk: index.html (styles, script and data inlined) + shots/.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDay } from './day.js';
import { shotPath } from './store.js';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');

function safeJson(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function exportDay(date, outDir) {
  const out = resolve(outDir || `claudehouse-${date}`);
  const day = buildDay(date);
  mkdirSync(out, { recursive: true });

  const files = new Set();
  for (const s of day.shots) files.add(s.file);
  for (const e of day.timeline) for (const s of e.shots || []) files.add(s.file);
  let copied = 0;
  for (const f of files) {
    const src = shotPath(f);
    if (!src || !existsSync(src)) continue;
    const dest = join(out, 'shots', ...f.split('/'));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    copied++;
  }

  const css = readFileSync(join(WEB, 'styles.css'), 'utf8').replace(/<\/style/gi, '<\\/style');
  const js = readFileSync(join(WEB, 'app.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
  const data = { days: { [date]: day }, defaultDate: date };
  let html = readFileSync(join(WEB, 'index.html'), 'utf8');
  html = html.replace('<title>ClaudeHouse</title>', `<title>ClaudeHouse, ${date}</title>`);
  html = html.replace(/<link rel="stylesheet" href="styles\.css">/, () => `<style>\n${css}\n</style>`);
  html = html.replace(/<script src="app\.js" defer><\/script>/, () => `<script>window.__CLAUDEHOUSE_STATIC__ = ${safeJson(data)};</script>\n<script>\n${js}\n</script>`);
  const indexPath = join(out, 'index.html');
  writeFileSync(indexPath, html);
  return { indexPath, shots: copied };
}
