import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tmpHome } from './helpers.js';
import { localDate, projectNameFromPath, paths, homeDir, claudeDir } from '../plugin/app/lib/paths.js';
import { loadConfig, DEFAULTS } from '../plugin/app/lib/config.js';

test('localDate uses local timezone', () => {
  assert.equal(localDate('2026-12-01T15:50:00Z'), '2026-12-01');
  assert.equal(localDate('2026-12-01T16:10:00Z'), '2026-12-02');
});

test('projectNameFromPath', () => {
  assert.equal(projectNameFromPath('/Users/dev/sites/acme-shop'), 'acme-shop');
  assert.equal(projectNameFromPath('C:\\Users\\dev\\sites\\bez-agency\\'), 'bez-agency');
  assert.equal(projectNameFromPath(''), 'unknown');
});

test('paths follow env at call time', () => {
  const { home, claude } = tmpHome();
  assert.equal(paths().home, home);
  assert.equal(homeDir(), home);
  assert.equal(claudeDir(), claude);
  const other = mkdtempSync(join(tmpdir(), 'ch-other-'));
  process.env.CLAUDEHOUSE_HOME = other;
  assert.equal(paths().home, other);
  assert.equal(paths().config, join(other, 'config.json'));
});

test('loadConfig merges over defaults', () => {
  const { home } = tmpHome();
  assert.equal(loadConfig().port, 4777);
  assert.equal(DEFAULTS.port, 4777);
  writeFileSync(join(home, 'config.json'), '{"screenshots":{"desktop":"off"}}');
  const c = loadConfig();
  assert.equal(c.screenshots.desktop, 'off');
  assert.equal(c.screenshots.stopIntervalMinutes, 10);
  writeFileSync(join(home, 'config.json'), 'not json');
  assert.deepEqual(loadConfig(), DEFAULTS);
});
