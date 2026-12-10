// Smoke tests for the shared core, the vault layer and the CLI. Zero deps: node --test test/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const core = require('../lib/core');
const { Vault } = require('../lib/vault');

const BIN = path.join(__dirname, '..', 'bin', 'mo.js');

function tmpVault(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-test-'));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

test('extractMeta finds links, embeds, tags, headings — ignores code', () => {
  const meta = core.extractMeta('---\ntags: [a]\n---\n# H\n[[b]] ![[c]] #t\n```\n[[not-a-link]]\n```\n');
  assert.deepStrictEqual(meta.links.map(l => l.link), ['b']);
  assert.deepStrictEqual(meta.embeds.map(l => l.link), ['c']);
  assert.deepStrictEqual(meta.tags.map(t => t.tag).sort(), ['#a', '#t']);
  assert.deepStrictEqual(meta.headings.map(h => h.heading), ['H']);
});

test('link resolution: basename, case-insensitive, same-folder preference', () => {
  const idx = new core.VaultIndex([
    { path: 'a/Note.md', content: 'x' },
    { path: 'b/note.md', content: '[[NOTE]]' },
    { path: 'b/target.md', content: '[[a/Note]]' },
  ]);
  assert.deepStrictEqual(idx.resolvedLinks['b/note.md'], { 'b/note.md': 1 }); // self-folder wins
  assert.deepStrictEqual(idx.resolvedLinks['b/target.md'], { 'a/Note.md': 1 });
  assert.deepStrictEqual(idx.backlinks('a/Note.md').map(b => b.path), ['b/target.md']);
});

test('unresolved links and orphans', () => {
  const idx = new core.VaultIndex([
    { path: 'one.md', content: '[[ghost]]' },
    { path: 'two.md', content: 'no links here' },
  ]);
  assert.deepStrictEqual(Object.keys(idx.unresolvedLinks['one.md']), ['ghost']);
  assert.deepStrictEqual(idx.orphans(), ['two.md']);
});

test('renameLinksInText keeps subpath, alias and embeds', () => {
  const text = '[[Old]] [[Old#head]] [[Old|alias]] ![[Old]] [[Other]]';
  assert.strictEqual(core.renameLinksInText(text, 'Old.md', 'New.md'),
    '[[New]] [[New#head]] [[New|alias]] ![[New]] [[Other]]');
});

test('vault.rename updates referencing notes (collected before the rename)', () => {
  const root = tmpVault({ 'a.md': '[[b]]', 'b.md': '# b' });
  const v = new Vault(root);
  const sources = v.linkSources('b.md');
  v.rename('b.md', 'c.md');
  assert.deepStrictEqual(v.updateLinks('b.md', 'c.md', sources), ['a.md']);
  assert.strictEqual(v.read('a.md'), '[[c]]');
  assert.strictEqual(v.resolve('c'), 'c.md');
});

test('cli: json info + search + write/append over a temp vault', () => {
  const root = tmpVault({ 'note.md': '# hello\nworld\n' });
  const run = (...args) => execFileSync(process.execPath, [BIN, ...args, '--vault', root], { encoding: 'utf8' });

  assert.strictEqual(JSON.parse(run('info', '--json')).notes, 1);
  assert.match(run('search', 'world'), /^note\.md:2:/m);
  run('write', 'note', '--text', 'appended\n', '--append');
  assert.match(run('read', 'note'), /appended/);
  assert.match(run('ls'), /^note\.md$/m);
});

// ---- community plugins -----------------------------------------------------
const pluginLib = require('../lib/plugins');

function writePlugin(root, id, dir = '.mini-obsidian/plugins') {
  const base = path.join(root, dir, id);
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, 'manifest.json'), JSON.stringify({ id, name: id.toUpperCase(), version: '1.2.3' }));
  fs.writeFileSync(path.join(base, 'main.js'), 'module.exports = class extends require("obsidian").Plugin {}');
  return base;
}

test('plugins: list, enable/disable, data round-trip', () => {
  const root = tmpVault({ 'note.md': '# n' });
  writePlugin(root, 'alpha');
  writePlugin(root, 'beta');

  let list = pluginLib.listPlugins(root);
  assert.deepStrictEqual(list.map(p => p.id), ['alpha', 'beta']);
  assert.strictEqual(list[0].enabled, false);
  assert.strictEqual(list[0].version, '1.2.3');

  pluginLib.setEnabled(root, 'alpha', true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, '.mini-obsidian/community-plugins.json'), 'utf8')), ['alpha']);
  assert.strictEqual(pluginLib.listPlugins(root).find(p => p.id === 'alpha').enabled, true);

  pluginLib.writePluginData(root, 'alpha', { greet: 'hi' });
  assert.deepStrictEqual(pluginLib.readPluginData(root, 'alpha'), { greet: 'hi' });
});

test('plugins: .obsidian/plugins is read, install lands in .mini-obsidian', () => {
  const root = tmpVault({ 'note.md': '# n' });
  writePlugin(root, 'legacy', '.obsidian/plugins');
  assert.deepStrictEqual(pluginLib.listPlugins(root).map(p => p.id), ['legacy']);

  const src = tmpVault({});
  writePlugin(src, 'fresh');
  const [installed] = pluginLib.installPlugin(root, path.join(src, '.mini-obsidian/plugins/fresh'));
  assert.strictEqual(installed.dir, '.mini-obsidian/plugins/fresh');
  assert.ok(fs.existsSync(path.join(root, installed.dir, 'main.js')));
  assert.deepStrictEqual(pluginLib.listPlugins(root).map(p => p.id), ['fresh', 'legacy']);
});

test('plugins: remove deletes the dir and prunes the enabled list', () => {
  const root = tmpVault({ 'note.md': '# n' });
  writePlugin(root, 'gone');
  pluginLib.setEnabled(root, 'gone', true);
  pluginLib.removePlugin(root, 'gone');
  assert.strictEqual(pluginLib.findPlugin(root, 'gone'), null);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, '.mini-obsidian/community-plugins.json'), 'utf8')), []);
});

test('plugins: only known plugin files are exposed', () => {
  const root = tmpVault({});
  writePlugin(root, 'alpha');
  const dir = '.mini-obsidian/plugins/alpha';
  assert.ok(pluginLib.resolvePluginFile(root, dir, 'main.js').endsWith('main.js'));
  assert.throws(() => pluginLib.resolvePluginFile(root, dir, '../../note.md'));
  assert.throws(() => pluginLib.resolvePluginFile(root, dir, 'secrets.env'));
});

// ---- Obsidian migration ----------------------------------------------------
const migrate = require('../lib/migrate');

function makeFakeObsidianVault(files, opts = {}) {
  const root = tmpVault(files);
  const obs = path.join(root, '.obsidian');
  fs.mkdirSync(path.join(obs, 'plugins', 'my-plugin'), { recursive: true });
  fs.writeFileSync(path.join(obs, 'appearance.json'), JSON.stringify({ theme: opts.theme || 'moonstone' }));
  fs.writeFileSync(path.join(obs, 'daily-notes.json'), JSON.stringify({ folder: opts.dailyFolder || 'Daily', format: 'YYYY-MM-DD' }));
  fs.writeFileSync(path.join(obs, 'community-plugins.json'), JSON.stringify(['my-plugin']));
  fs.writeFileSync(path.join(obs, 'plugins', 'my-plugin', 'manifest.json'), JSON.stringify({ id: 'my-plugin', name: 'My Plugin', version: '1.0.0' }));
  fs.writeFileSync(path.join(obs, 'plugins', 'my-plugin', 'main.js'), 'module.exports = class extends require("obsidian").Plugin {}');
  fs.writeFileSync(path.join(obs, 'plugins', 'my-plugin', 'data.json'), JSON.stringify({ key: 'kept' }));
  if (opts.withGit) {
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  }
  return root;
}

test('migrate: in-place creates .mini-obsidian config & plugins without touching .obsidian', () => {
  const src = makeFakeObsidianVault({ 'note.md': '# hi\n[[a]]' });
  const res = migrate.migrateFromObsidian(src, { inPlace: true });
  assert.strictEqual(res.mode, 'in-place');
  assert.strictEqual(res.config.theme, 'light');
  assert.strictEqual(res.config.dailyFolder, 'Daily');
  assert.deepStrictEqual(res.pluginsCopied, ['my-plugin']);
  assert.deepStrictEqual(res.pluginsEnabled, ['my-plugin']);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(src, '.mini-obsidian/plugins/my-plugin/data.json'), 'utf8')).key, 'kept');
  assert.ok(fs.existsSync(path.join(src, '.obsidian/appearance.json'))); // untouched
});

test('migrate: copy mode copies notes, .git, config & plugins to a new directory', () => {
  const src = makeFakeObsidianVault({ 'a.md': '# A', 'sub/b.md': '# B', 'pic.png': 'PNG' }, { theme: 'obsidian', withGit: true });
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-migrated-'));
  const res = migrate.migrateFromObsidian(src, { to: dest });
  assert.strictEqual(res.mode, 'copy');
  assert.strictEqual(res.notesCopied, 2);
  assert.strictEqual(res.attachmentsCopied, 1);
  assert.strictEqual(res.config.theme, 'dark');
  assert.ok(fs.existsSync(path.join(dest, 'sub/b.md')));
  assert.ok(fs.existsSync(path.join(dest, '.git/HEAD')));
  assert.ok(!fs.existsSync(path.join(dest, '.obsidian')));
  assert.ok(fs.existsSync(path.join(dest, '.mini-obsidian/plugins/my-plugin/main.js')));
});

test('migrate: cli `mo migrate` + `findObsidianVaults`', () => {
  const src = makeFakeObsidianVault({ 'hello.md': '# hello' });
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-obs-cfg-'));
  const cfgFile = path.join(cfgDir, 'obsidian.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ vaults: { abc: { path: src, ts: 123, open: true } } }));

  const found = migrate.findObsidianVaults({ configPath: cfgFile });
  assert.strictEqual(found.length, 1);
  assert.strictEqual(found[0].notes, 1);
  assert.deepStrictEqual(found[0].enabledPlugins, ['my-plugin']);

  const out = JSON.parse(execFileSync(process.execPath, [BIN, 'migrate', src, '--json'], { encoding: 'utf8' }));
  assert.strictEqual(out.mode, 'in-place');
  assert.deepStrictEqual(out.pluginsEnabled, ['my-plugin']);
});
