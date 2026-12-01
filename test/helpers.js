import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'Asia/Manila';

const here = dirname(fileURLToPath(import.meta.url));

export const PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
export const PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

export const REPO = join(here, '..');
export const APP = join(REPO, 'plugin', 'app');

export function tmpHome() {
  const root = mkdtempSync(join(tmpdir(), 'claudehouse-test-'));
  const home = join(root, 'home');
  const claude = join(root, 'claude');
  mkdirSync(home, { recursive: true });
  mkdirSync(claude, { recursive: true });
  process.env.CLAUDEHOUSE_HOME = home;
  process.env.CLAUDE_CONFIG_DIR = claude;
  return { home, claude, root };
}

export function fixture(name) {
  return join(here, 'fixtures', name);
}
