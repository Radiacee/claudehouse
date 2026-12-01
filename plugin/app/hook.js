#!/usr/bin/env node
// Entry point for the worklog plugin's hooks.
// Rules: never write to stdout, always exit 0, never throw. Failures go to <home>/hook-errors.log.

let finished = false;
function done() {
  if (finished) return;
  finished = true;
  process.exit(0);
}

async function logFailure(err) {
  try {
    const { logError } = await import('./lib/hook-handler.js');
    logError('hook', err);
  } catch { /* nothing else to do */ }
}

process.on('uncaughtException', (err) => { logFailure(err).finally(done); });
process.on('unhandledRejection', (err) => { logFailure(err).finally(done); });

function readStdin(limitMs) {
  return new Promise((resolve) => {
    const chunks = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { process.stdin.pause(); } catch { /* ignore */ }
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, limitMs);
    try {
      process.stdin.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))));
      process.stdin.on('end', finish);
      process.stdin.on('error', finish);
    } catch {
      finish();
    }
  });
}

async function main() {
  try {
    const raw = await readStdin(3000);
    if (!raw.trim()) return;
    let input;
    try { input = JSON.parse(raw); } catch { await logFailure(new Error('hook input was not JSON')); return; }
    const { handleHook } = await import('./lib/hook-handler.js');
    await handleHook(input);
  } catch (err) {
    await logFailure(err);
  }
}

main().finally(done);
