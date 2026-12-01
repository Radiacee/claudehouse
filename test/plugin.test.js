import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { REPO } from './helpers.js';

const json = (p) => JSON.parse(readFileSync(join(REPO, p), 'utf8'));
const PLUGIN = join(REPO, 'plugin');

test('manifests parse and use allowed names', () => {
  const plugin = json('plugin/.claude-plugin/plugin.json');
  const market = json('.claude-plugin/marketplace.json');
  json('plugin/hooks/hooks.json');
  assert.equal(plugin.name, 'worklog');
  assert.equal(market.name, 'radiacee');
  assert.equal(market.plugins[0].name, 'worklog');
  assert.equal(market.plugins[0].source, './plugin');
  for (const n of [plugin.name, market.name, ...market.plugins.map((p) => p.name)]) {
    assert.ok(!/claude|anthropic/i.test(n), n);
  }
});

test('hooks: exactly the five events, async, running app/hook.js', () => {
  const { hooks } = json('plugin/hooks/hooks.json');
  assert.deepEqual(Object.keys(hooks).sort(), ['SessionEnd', 'SessionStart', 'Stop', 'TaskCompleted', 'TaskCreated']);
  for (const groups of Object.values(hooks)) {
    for (const g of groups) {
      for (const h of g.hooks) {
        assert.equal(h.async, true);
        assert.equal(h.type, 'command');
        assert.ok(JSON.stringify(h).includes('${CLAUDE_PLUGIN_ROOT}/app/hook.js'));
      }
    }
  }
});

test('no bin dir; skills have frontmatter', () => {
  assert.ok(!existsSync(join(PLUGIN, 'bin')));
  for (const s of ['today', 'dashboard', 'note']) {
    const md = readFileSync(join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8');
    assert.ok(md.startsWith('---\n'), s);
    const fm = md.split('---')[1];
    assert.match(fm, /^name: /m);
    assert.match(fm, /^description: /m);
    assert.ok(md.includes('${CLAUDE_PLUGIN_ROOT}/app/cli.js'), s);
  }
});

function jsFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (/\.m?js$/.test(e.name)) out.push(p);
  }
  return out;
}

test('app code never imports from outside plugin/', () => {
  const re = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
  for (const f of jsFiles(join(PLUGIN, 'app'))) {
    const src = readFileSync(f, 'utf8');
    let m;
    while ((m = re.exec(src))) {
      const spec = m[1];
      if (!spec.startsWith('.')) {
        assert.ok(spec.startsWith('node:'), `${relative(REPO, f)} imports non-builtin ${spec}`);
        continue;
      }
      const target = resolve(dirname(f), spec);
      assert.ok(target.startsWith(PLUGIN + sep), `${relative(REPO, f)} imports ${spec} outside plugin/`);
    }
  }
});

test('no dependencies', () => {
  for (const p of ['package.json', 'plugin/app/package.json']) {
    const pkg = json(p);
    for (const k of ['dependencies', 'devDependencies']) {
      assert.ok(!pkg[k] || Object.keys(pkg[k]).length === 0, `${p} ${k}`);
    }
  }
});
