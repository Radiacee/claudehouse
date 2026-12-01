import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpHome } from './helpers.js';
import { DEFAULTS } from '../plugin/app/lib/config.js';
import { desktopCommand, shouldCapture, captureDesktop } from '../plugin/app/lib/screenshot.js';

const none = () => false;

test('desktopCommand per platform', () => {
  assert.deepEqual(desktopCommand('darwin', '/tmp/a.png', {}, none), { cmd: 'screencapture', args: ['-x', '-t', 'png', '/tmp/a.png'] });
  const w = desktopCommand('win32', "C:\\Users\\o'neil\\a.png", {}, none);
  assert.equal(w.cmd, 'powershell.exe');
  assert.deepEqual(w.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']);
  assert.ok(w.args.at(-1).includes('CopyFromScreen'));
  assert.ok(w.args.at(-1).includes('System.Windows.Forms'));
  assert.ok(w.args.at(-1).includes("'C:\\Users\\o''neil\\a.png'"));
  assert.equal(desktopCommand('linux', '/tmp/a.png', {}, () => true), null);
  assert.deepEqual(desktopCommand('linux', '/tmp/a.png', { DISPLAY: ':0' }, (b) => b === 'scrot'), { cmd: 'scrot', args: ['-o', '/tmp/a.png'] });
  assert.deepEqual(desktopCommand('linux', '/tmp/a.png', { WAYLAND_DISPLAY: 'wayland-0' }, () => true), { cmd: 'grim', args: ['/tmp/a.png'] });
  assert.deepEqual(desktopCommand('linux', '/tmp/a.png', { DISPLAY: ':0' }, (b) => b === 'gnome-screenshot'), { cmd: 'gnome-screenshot', args: ['-f', '/tmp/a.png'] });
  assert.deepEqual(desktopCommand('linux', '/tmp/a.png', { DISPLAY: ':0' }, (b) => b === 'import'), { cmd: 'import', args: ['-window', 'root', '/tmp/a.png'] });
  assert.equal(desktopCommand('linux', '/tmp/a.png', { DISPLAY: ':0' }, none), null);
  assert.equal(desktopCommand('freebsd', '/tmp/a.png', { DISPLAY: ':0' }, () => true), null);
});

const cfg = (desktop) => ({ ...DEFAULTS, screenshots: { ...DEFAULTS.screenshots, desktop } });
const NOW = Date.parse('2026-12-01T10:00:00Z');

test('shouldCapture rules', () => {
  assert.equal(shouldCapture('TaskCompleted', cfg('auto'), undefined, NOW, {}), true);
  assert.equal(shouldCapture('TaskCompleted', cfg('task'), undefined, NOW, {}), true);
  assert.equal(shouldCapture('TaskCompleted', cfg('off'), undefined, NOW, {}), false);
  assert.equal(shouldCapture('Stop', cfg('task'), undefined, NOW, {}), false);
  assert.equal(shouldCapture('Stop', cfg('off'), undefined, NOW, {}), false);
  assert.equal(shouldCapture('Stop', cfg('auto'), undefined, NOW, {}), true);
  assert.equal(shouldCapture('Stop', cfg('auto'), NOW - 9 * 60000, NOW, {}), false);
  assert.equal(shouldCapture('Stop', cfg('auto'), NOW - 10 * 60000, NOW, {}), true);
  assert.equal(shouldCapture('TaskCompleted', cfg('auto'), undefined, NOW, { CLAUDE_CODE_REMOTE: 'true' }), false);
  assert.equal(shouldCapture('TaskCompleted', cfg('auto'), undefined, NOW, { CLAUDEHOUSE_NO_SHOTS: '1' }), false);
});

test('captureDesktop resolves null when no capture tool is available', async () => {
  tmpHome();
  const saved = process.env.PATH;
  process.env.PATH = '';
  try {
    assert.equal(await captureDesktop({ ts: new Date().toISOString(), label: 'x' }), null);
  } finally {
    process.env.PATH = saved;
  }
});
