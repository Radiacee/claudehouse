// Desktop screenshots with the OS's own tools. Local only; every failure resolves to null.
import { execFile } from 'node:child_process';
import { readFileSync, rmSync, statSync, accessSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { randomBytes } from 'node:crypto';
import { saveShot } from './store.js';

const TIMEOUT_MS = 8000;

/** Is an executable with this name on PATH? */
export function onPath(bin, env = process.env) {
  const dirs = String(env.PATH || env.Path || '').split(delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? String(env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const d of dirs) {
    for (const e of exts) {
      try {
        const p = join(d, bin + e);
        if (statSync(p).isFile()) { accessSync(p, constants.X_OK); return true; }
      } catch { /* keep looking */ }
    }
  }
  return false;
}

function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

/** The command that captures the whole screen to outFile on this platform, or null. */
export function desktopCommand(platform, outFile, env = {}, has = (b) => onPath(b, env)) {
  if (platform === 'darwin') return { cmd: 'screencapture', args: ['-x', '-t', 'png', outFile] };
  if (platform === 'win32') {
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      'Add-Type -AssemblyName System.Drawing',
      '$b = [System.Windows.Forms.SystemInformation]::VirtualScreen',
      '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
      '$g = [System.Drawing.Graphics]::FromImage($bmp)',
      '$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)',
      `$bmp.Save(${psQuote(outFile)}, [System.Drawing.Imaging.ImageFormat]::Png)`,
      '$g.Dispose()',
      '$bmp.Dispose()',
    ].join('; ');
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script] };
  }
  if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
    const options = [
      { cmd: 'grim', args: [outFile] },
      { cmd: 'gnome-screenshot', args: ['-f', outFile] },
      { cmd: 'scrot', args: ['-o', outFile] },
      { cmd: 'import', args: ['-window', 'root', outFile] },
    ];
    return options.find((o) => has(o.cmd)) || null;
  }
  return null;
}

/** Whether the hook should take a desktop screenshot now. */
export function shouldCapture(event, config, lastStopShotMs, nowMs, env = {}) {
  if (env.CLAUDE_CODE_REMOTE === 'true' || env.CLAUDEHOUSE_NO_SHOTS) return false;
  const mode = config && config.screenshots ? config.screenshots.desktop : 'auto';
  if (mode === 'off') return false;
  if (event === 'TaskCompleted') return mode === 'auto' || mode === 'task';
  if (event === 'Stop') {
    if (mode !== 'auto') return false;
    if (lastStopShotMs === undefined || lastStopShotMs === null) return true;
    const interval = Number(config.screenshots.stopIntervalMinutes ?? 10) * 60000;
    return nowMs - lastStopShotMs >= interval;
  }
  return false;
}

/** Capture the screen and store it. Resolves to a ShotRecord or null. */
export function captureDesktop({ ts, label }) {
  return new Promise((resolve) => {
    let out;
    let c;
    try {
      out = join(tmpdir(), `claudehouse-${process.pid}-${randomBytes(6).toString('hex')}.png`);
      c = desktopCommand(process.platform, out, process.env);
    } catch {
      resolve(null);
      return;
    }
    if (!c) { resolve(null); return; }
    const finish = (rec) => {
      try { rmSync(out, { force: true }); } catch { /* ignore */ }
      resolve(rec);
    };
    try {
      execFile(c.cmd, c.args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', windowsHide: true }, (err) => {
        if (err) { finish(null); return; }
        try {
          const buf = readFileSync(out);
          finish(buf.length ? saveShot(buf, 'image/png', ts, 'desktop', label) : null);
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
}
