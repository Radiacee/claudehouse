// Local dashboard server. Binds 127.0.0.1 by default; rejects foreign Host headers and path traversal.
import http from 'node:http';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { localDate } from './paths.js';
import { buildDay, buildRange, listDays, listProjects, sessionRows, sessionDetail } from './day.js';
import { searchAll } from './search.js';
import { scanAll } from './scan.js';
import { addNote, shotPath } from './store.js';

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', 'web');

export const APP_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(here, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

const IMAGE_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bin': 'application/octet-stream',
};

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const SCAN_EVERY_MS = 5000;
const MAX_BODY = 1 << 20;

function hostName(h) {
  if (typeof h !== 'string' || !h) return null;
  h = h.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end === -1 ? null : h.slice(0, end + 1);
  }
  return h.split(':')[0];
}

const isIpLiteral = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-f:.]+\]$/.test(h);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(body);
}

function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'content-type': 'application/json; charset=utf-8' });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createServer(opts = {}) {
  const config = loadConfig();
  const host = opts.host || config.host || '127.0.0.1';
  const allowed = new Set([...LOOPBACK, hostName(host)]);
  const wildcard = host === '0.0.0.0' || host === '::';

  let lastScan = 0;
  let scanning = null;
  const freshScan = async () => {
    if (scanning) return scanning;
    if (Date.now() - lastScan < SCAN_EVERY_MS) return null;
    scanning = scanAll().catch(() => null).finally(() => { lastScan = Date.now(); scanning = null; });
    return scanning;
  };

  const handle = async (req, res) => {
    const h = hostName(req.headers.host);
    if (!h || !(allowed.has(h) || (wildcard && isIpLiteral(h)))) return json(res, 403, { error: 'forbidden host' });
    if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    const rawPath = String(req.url || '/').split('?')[0];

    if (req.method === 'POST') {
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        return json(res, 415, { error: 'use application/json' });
      }
      if (rawPath === '/api/rescan') {
        await readBody(req);
        lastScan = Date.now();
        return json(res, 200, await scanAll());
      }
      if (rawPath === '/api/notes') {
        let body;
        try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return json(res, 400, { error: 'invalid JSON' }); }
        const text = body && typeof body.text === 'string' ? body.text.trim() : '';
        if (!text || text.length > 5000) return json(res, 400, { error: 'text must be 1-5000 characters' });
        const project = body && typeof body.project === 'string' && body.project.trim() ? body.project.trim().slice(0, 200) : null;
        addNote({ ts: new Date().toISOString(), text, project, shot: null });
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'not found' });
    }

    // GET
    if (rawPath === '/api/health') return json(res, 200, { ok: true, app: 'claudehouse', version: APP_VERSION });
    if (rawPath === '/api/days') { await freshScan(); return json(res, 200, listDays()); }
    if (rawPath.startsWith('/api/day/')) {
      const d = rawPath.slice('/api/day/'.length);
      const date = d === 'today' ? localDate(new Date()) : d;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return json(res, 400, { error: 'bad date' });
      await freshScan();
      return json(res, 200, buildDay(date));
    }
    if (rawPath.startsWith('/api/range/')) {
      const [from, to, extra] = rawPath.slice('/api/range/'.length).split('/');
      if (extra !== undefined) return json(res, 400, { error: 'bad range' });
      await freshScan();
      try { return json(res, 200, buildRange(from, to)); } catch (err) {
        if (err instanceof RangeError) return json(res, 400, { error: err.message });
        throw err;
      }
    }
    if (rawPath === '/api/search') {
      let params;
      try { params = new URL(String(req.url), 'http://local').searchParams; } catch { return json(res, 400, { error: 'bad query' }); }
      const q = (params.get('q') || '').slice(0, 200);
      await freshScan();
      return json(res, 200, searchAll(q, { project: params.get('project') || null, limit: params.get('limit') }));
    }
    if (rawPath === '/api/projects') { await freshScan(); return json(res, 200, listProjects()); }
    if (rawPath === '/api/sessions') { await freshScan(); return json(res, 200, sessionRows()); }
    if (rawPath.startsWith('/api/sessions/')) {
      let id;
      try { id = decodeURIComponent(rawPath.slice('/api/sessions/'.length)); } catch { return json(res, 400, { error: 'bad id' }); }
      const det = sessionDetail(id);
      return det ? json(res, 200, det) : json(res, 404, { error: 'not found' });
    }
    if (rawPath.startsWith('/shots/')) {
      let file;
      try { file = decodeURIComponent(rawPath.slice('/shots/'.length)); } catch { return json(res, 400, { error: 'bad path' }); }
      const abs = shotPath(file);
      let st = null;
      try { st = abs ? statSync(abs) : null; } catch { st = null; }
      if (!abs || !st || !st.isFile()) return json(res, 404, { error: 'not found' });
      const type = IMAGE_TYPES[extname(abs).toLowerCase()] || 'application/octet-stream';
      const headers = { 'content-type': type, 'content-length': st.size, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' };
      if (type === 'image/svg+xml') headers['content-security-policy'] = 'sandbox';
      res.writeHead(200, headers);
      createReadStream(abs).on('error', () => res.destroy()).pipe(res);
      return undefined;
    }
    const st = STATIC[rawPath];
    if (st) {
      let body;
      try { body = readFileSync(join(WEB, st[0])); } catch { return json(res, 404, { error: 'not found' }); }
      return send(res, 200, body, {
        'content-type': st[1],
        'content-security-policy': CSP,
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      });
    }
    return json(res, 404, { error: 'not found' });
  };

  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) { res.destroy(); return; }
      json(res, err && err.status ? err.status : 500, { error: err && err.status ? err.message : 'internal error' });
    });
  });
}

export function startServer(opts = {}) {
  const config = loadConfig();
  const host = opts.host || config.host || '127.0.0.1';
  const port = opts.port ?? config.port ?? 4777;
  const server = createServer({ ...opts, host });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const actual = server.address().port;
      const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;
      resolve({ server, url: `http://${shown}:${actual}/`, port: actual });
    });
  });
}
