#!/usr/bin/env node
// ClaudeHouse command line. Run `node cli.js --help`.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, statSync, mkdtempSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { paths, claudeDir, localDate } from './lib/paths.js';
import { loadConfig } from './lib/config.js';

const CLI = fileURLToPath(import.meta.url);

const USAGE = `ClaudeHouse: a local work log and dashboard for Claude Code.

Usage: node cli.js <command> [options]

  serve [--port N] [--host H] [--open]   Start the dashboard and keep it running
  up [--open]                            Start the dashboard in the background if needed, print its URL
  scan [--force]                         Read Claude Code transcripts into the work log
  today [--date YYYY-MM-DD] [--json]     Print a day's work as Markdown (or JSON)
  week [--date YYYY-MM-DD] [--json]      Print the Monday-to-Sunday week containing a day
  search <words...> [--project NAME] [--json]
                                         Find prompts, replies, files, tasks and notes in all history
  note <text...> [--shot FILE] [--project NAME]
                                         Add a manual entry, optionally with an image
  export [--date YYYY-MM-DD] [--out DIR] Write one day as a self-contained folder (index.html + shots)
  import <folder>                        Import a claude.ai data export (experimental)
  demo [--home DIR]                      Write demo data into a fresh data folder
  doctor                                 Check the setup

Data folder: ${'$'}CLAUDEHOUSE_HOME or ~/.claudehouse. Claude folder: ${'$'}CLAUDE_CONFIG_DIR or ~/.claude.
`;

const BOOLEAN = new Set(['open', 'json', 'force', 'help']);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { flags.help = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
      if (eq !== -1) flags[name] = a.slice(eq + 1);
      else if (BOOLEAN.has(name)) flags[name] = true;
      else if (i + 1 < argv.length) flags[name] = argv[++i];
      else flags[name] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

class UsageError extends Error {}

function dateFlag(v) {
  if (v === undefined || v === true || v === 'today') return localDate(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new UsageError(`--date must look like 2026-12-01 (got "${v}")`);
  return String(v);
}

function healthCheck(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: '/api/health', timeout: 1000, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve({ up: true, ours: JSON.parse(body).app === 'claudehouse' }); } catch { resolve({ up: true, ours: false }); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ up: true, ours: false, timeout: true }); });
    req.on('error', () => resolve({ up: false, ours: false }));
  });
}

function openBrowser(url) {
  try {
    const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];
    const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    c.on('error', () => {});
    c.unref();
  } catch { /* the URL is printed anyway */ }
}

const isLoopback = (h) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(h));

async function cmdServe(flags) {
  const { scanAll } = await import('./lib/scan.js');
  const { startServer } = await import('./lib/server.js');
  const config = loadConfig();
  const host = typeof flags.host === 'string' ? flags.host : config.host;
  const port = flags.port !== undefined ? Number(flags.port) : config.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError('--port must be a number from 0 to 65535');
  if (!isLoopback(host)) console.log(`Warning: listening on ${host} makes the dashboard (prompts and screenshots) reachable from your network.`);
  const r = await scanAll();
  let srv;
  try {
    srv = await startServer({ host, port });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Try: node cli.js serve --port ${port + 1}`);
      return 1;
    }
    throw err;
  }
  console.log(`ClaudeHouse is running at ${srv.url}  (${r.total} transcripts, press Ctrl+C to stop)`);
  if (flags.open) openBrowser(srv.url);
  await new Promise(() => {}); // keep running
  return 0;
}

async function cmdUp(flags) {
  const config = loadConfig();
  const port = flags.port !== undefined ? Number(flags.port) : config.port;
  const url = `http://127.0.0.1:${port}/`;
  let h = await healthCheck(port);
  if (h.up && !h.ours) {
    console.error(`Port ${port} is taken by another program. Set "port" in ${paths().config} or run: node cli.js serve --port ${port + 1}`);
    return 1;
  }
  if (!h.up) {
    const args = [CLI, 'serve', '--port', String(port)];
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
    child.on('error', () => {});
    child.unref();
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 200));
      h = await healthCheck(port);
      if (h.up) break;
    }
    if (!h.ours) {
      console.error(`The dashboard did not start on port ${port}. Run "node ${CLI} serve" to see why.`);
      return 1;
    }
  }
  console.log(`ClaudeHouse dashboard: ${url}`);
  if (flags.open) openBrowser(url);
  return 0;
}

async function cmdScan(flags) {
  const { scanAll } = await import('./lib/scan.js');
  const r = await scanAll({ force: !!flags.force });
  console.log(`Scanned ${r.total} transcripts: ${r.parsed} updated, ${r.skipped} unchanged, ${r.failed} failed.`);
  return 0;
}

async function cmdToday(flags) {
  const date = dateFlag(flags.date);
  const { scanAll } = await import('./lib/scan.js');
  const { buildDay } = await import('./lib/day.js');
  const { dayMarkdown } = await import('./lib/report.js');
  await scanAll();
  const day = buildDay(date);
  process.stdout.write(flags.json ? JSON.stringify(day, null, 2) + '\n' : dayMarkdown(day));
  return 0;
}

async function cmdWeek(flags) {
  const date = dateFlag(flags.date);
  const { scanAll } = await import('./lib/scan.js');
  const { buildRange, weekOf } = await import('./lib/day.js');
  const { rangeMarkdown } = await import('./lib/report.js');
  await scanAll();
  const { from, to } = weekOf(date);
  const range = buildRange(from, to);
  process.stdout.write(flags.json ? JSON.stringify(range, null, 2) + '\n' : rangeMarkdown(range));
  return 0;
}

async function cmdSearch(pos, flags) {
  const q = pos.join(' ').trim();
  if (!q) throw new UsageError('search needs at least one word, e.g. node cli.js search hero mobile');
  const { scanAll } = await import('./lib/scan.js');
  const { searchAll } = await import('./lib/search.js');
  await scanAll();
  const r = searchAll(q, { project: typeof flags.project === 'string' ? flags.project : null, limit: 50 });
  if (flags.json) { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return 0; }
  if (!r.total) { console.log(`Nothing found for "${q}".`); return 0; }
  console.log(`${r.total} result${r.total === 1 ? '' : 's'} for "${q}"${r.truncated ? ` (showing the newest ${r.results.length})` : ''}:\n`);
  const label = { turn: 'prompt', task: 'task', note: 'note', session: 'session' };
  for (const x of r.results) {
    const time = new Date(x.ts);
    const hm = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
    console.log(`- ${x.date} ${hm} [${label[x.kind]}] ${x.projectName ? x.projectName + ': ' : ''}${x.title}`);
    if (x.snippet) console.log(`    ${x.field}: ${x.snippet}`);
  }
  return 0;
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

async function cmdNote(pos, flags) {
  const text = pos.join(' ').trim();
  if (!text) throw new UsageError('note needs some text, e.g. node cli.js note "Sent preview to client"');
  const { addNote, saveShot } = await import('./lib/store.js');
  const ts = new Date().toISOString();
  let shot = null;
  if (flags.shot !== undefined) {
    const file = resolve(String(flags.shot));
    const mime = MIME[extname(file).toLowerCase()];
    if (!mime) throw new UsageError('--shot must be a .png, .jpg, .webp, .gif or .svg file');
    let buf;
    try { buf = readFileSync(file); } catch { throw new UsageError(`Cannot read ${file}`); }
    shot = saveShot(buf, mime, ts, 'manual', text.slice(0, 120));
  }
  addNote({ ts, text: text.slice(0, 5000), project: typeof flags.project === 'string' ? flags.project : null, shot });
  console.log(`Note added to ${localDate(ts)}${shot ? ' with a screenshot' : ''}.`);
  return 0;
}

async function cmdExport(flags) {
  const date = dateFlag(flags.date);
  const { scanAll } = await import('./lib/scan.js');
  const { exportDay } = await import('./lib/export.js');
  await scanAll();
  const out = typeof flags.out === 'string' ? resolve(flags.out) : resolve(`claudehouse-${date}`);
  const r = exportDay(date, out);
  console.log(`Exported ${date} with ${r.shots} screenshots to ${r.indexPath}`);
  console.log('Open that file in a browser, or copy the whole folder to your phone. It contains your prompts and screenshots; share it deliberately.');
  return 0;
}

async function cmdImport(pos) {
  if (!pos[0]) throw new UsageError('import needs the folder of an unzipped claude.ai export');
  const { importClaudeAiExport } = await import('./lib/import-claude-ai.js');
  const r = importClaudeAiExport(resolve(pos[0]));
  console.log(`Imported ${r.imported} claude.ai conversations (${r.skipped} skipped). This importer is experimental.`);
  return 0;
}

async function cmdDemo(flags) {
  const home = typeof flags.home === 'string' ? resolve(flags.home) : mkdtempSync(join(tmpdir(), 'claudehouse-demo-'));
  const { writeDemo } = await import('./lib/demo.js');
  const r = writeDemo(home);
  console.log(`Demo data written to ${home} (${r.sessions} sessions, ${r.shots} screenshots).`);
  console.log('View it with:');
  console.log(`  CLAUDEHOUSE_HOME=${home} node ${CLI} serve --open`);
  return 0;
}

function countTranscripts() {
  let n = 0;
  const root = join(claudeDir(), 'projects');
  try {
    for (const d of readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      try { n += readdirSync(join(root, d.name)).filter((f) => f.endsWith('.jsonl')).length; } catch { /* skip */ }
    }
  } catch { return 0; }
  return n;
}

async function cmdDoctor() {
  const p = paths();
  const config = loadConfig();
  const { listSessions, readEvents, lastEventTime } = await import('./lib/store.js');
  const { desktopCommand } = await import('./lib/screenshot.js');
  const today = localDate(new Date());
  const lines = [];
  const row = (k, v) => lines.push(`${(k + ':').padEnd(22)} ${v}`);
  row('Node', process.version + (Number(process.versions.node.split('.')[0]) < 18 ? '  (ClaudeHouse needs Node 18 or newer)' : ''));
  row('Data folder', p.home + (existsSync(p.home) ? '' : '  (not created yet)'));
  row('Claude folder', claudeDir() + (existsSync(claudeDir()) ? '' : '  (missing)'));
  row('Transcripts found', countTranscripts());
  row('Sessions stored', listSessions().length);
  row('Hook events today', readEvents(today).length);
  const last = lastEventTime();
  row('Last hook event', last ? new Date(last).toLocaleString() : 'no hook events yet. Is the worklog plugin installed and enabled?');
  const mode = config.screenshots.desktop;
  let shot;
  if (mode === 'off') shot = 'off (screenshots.desktop is "off" in config.json)';
  else if (process.env.CLAUDE_CODE_REMOTE === 'true') shot = 'skipped: this is a cloud session';
  else {
    const c = desktopCommand(process.platform, '<file>', process.env);
    shot = c ? `${c.cmd} (mode "${mode}")`
      : process.platform === 'linux' ? 'none: no display, or none of grim, gnome-screenshot, scrot, import is installed'
        : `none for platform ${process.platform}`;
  }
  row('Desktop capture', shot);
  let errLog = 'empty';
  try { const s = statSync(p.errorLog); errLog = s.size ? `${s.size} bytes in ${p.errorLog}` : 'empty'; } catch { /* none */ }
  row('Hook error log', errLog);
  const h = await healthCheck(config.port);
  row('Dashboard', h.ours ? `running at http://127.0.0.1:${config.port}/` : h.up ? `port ${config.port} is used by another program` : 'not running (start it with: node cli.js up --open)');
  console.log(lines.join('\n'));
  return 0;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const { pos, flags } = parseArgs(rest);
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help' || flags.help) { process.stdout.write(USAGE); return 0; }
  switch (cmd) {
    case 'serve': return cmdServe(flags);
    case 'up': return cmdUp(flags);
    case 'scan': return cmdScan(flags);
    case 'today': return cmdToday(flags);
    case 'week': return cmdWeek(flags);
    case 'search': return cmdSearch(pos, flags);
    case 'note': return cmdNote(pos, flags);
    case 'export': return cmdExport(flags);
    case 'import': return cmdImport(pos);
    case 'demo': return cmdDemo(flags);
    case 'doctor': return cmdDoctor();
    default:
      process.stderr.write(`Unknown command "${cmd}".\n\n${USAGE}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    process.stderr.write(err instanceof UsageError ? `${err.message}\n` : `ClaudeHouse error: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 1;
  },
);
