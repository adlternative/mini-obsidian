// plugins.js — community-plugin bookkeeping on disk (Node only).
// Layout follows Obsidian: <plugins-dir>/<plugin-id>/{manifest.json,main.js,styles.css,data.json}
// and the enabled list in community-plugins.json. Plugins are read from
// .mini-obsidian/plugins first, then .obsidian/plugins, so an existing Obsidian
// install can be pointed at (installs still land in .mini-obsidian).
'use strict';

const fs = require('fs');
const path = require('path');

const WRITE_DIR = '.mini-obsidian/plugins';
const READ_DIRS = [WRITE_DIR, '.obsidian/plugins'];
const ENABLED_FILE = '.mini-obsidian/community-plugins.json';
const LEGACY_ENABLED = '.obsidian/community-plugins.json';
const SERVABLE = new Set(['main.js', 'styles.css', 'manifest.json', 'data.json']);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function enabledIds(root) {
  const own = readJson(path.join(root, ENABLED_FILE), null);
  if (Array.isArray(own)) return new Set(own);
  const legacy = readJson(path.join(root, LEGACY_ENABLED), null);
  return new Set(Array.isArray(legacy) ? legacy : []);
}

function listPlugins(root) {
  const enabled = enabledIds(root);
  const out = [], seen = new Set();
  for (const rel of READ_DIRS) {
    const base = path.join(root, rel);
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base).sort()) {
      if (name.startsWith('.')) continue;
      const dir = path.join(base, name);
      try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
      const manifest = readJson(path.join(dir, 'manifest.json'), null);
      const id = (manifest && manifest.id) || name;
      if (seen.has(id)) continue;               // .mini-obsidian wins over .obsidian
      seen.add(id);
      out.push({
        id,
        dir: rel + '/' + name,
        name: (manifest && manifest.name) || id,
        version: (manifest && manifest.version) || '0.0.0',
        description: (manifest && manifest.description) || '',
        author: (manifest && manifest.author) || '',
        minAppVersion: (manifest && manifest.minAppVersion) || '',
        isDesktopOnly: !!(manifest && manifest.isDesktopOnly),
        hasMain: fs.existsSync(path.join(dir, 'main.js')),
        hasStyles: fs.existsSync(path.join(dir, 'styles.css')),
        hasData: fs.existsSync(path.join(dir, 'data.json')),
        enabled: enabled.has(id),
        error: manifest ? (fs.existsSync(path.join(dir, 'main.js')) ? null : 'main.js 缺失') : 'manifest.json 缺失或损坏',
      });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function findPlugin(root, id) {
  return listPlugins(root).find(p => p.id === id || p.dir.endsWith('/' + id)) || null;
}

function setEnabled(root, id, enabled) {
  const plugin = findPlugin(root, id);
  if (!plugin) throw new Error('plugin not installed: ' + id);
  const ids = [...enabledIds(root)];
  const next = enabled ? [...new Set([...ids, plugin.id])] : ids.filter(x => x !== plugin.id);
  writeJson(path.join(root, ENABLED_FILE), next);
  return next;
}

// Resolve a file inside a plugin dir; only the known plugin files are exposed.
function resolvePluginFile(root, dir, file) {
  if (!SERVABLE.has(file)) throw new Error('not a plugin file: ' + file);
  const base = path.resolve(root, dir);
  const abs = path.resolve(base, file);
  if (!abs.startsWith(base + path.sep)) throw new Error('path escapes plugin dir');
  return abs;
}

function readPluginData(root, id) {
  const plugin = findPlugin(root, id);
  if (!plugin) return {};
  return readJson(path.join(root, plugin.dir, 'data.json'), {});
}
function writePluginData(root, id, data) {
  const plugin = findPlugin(root, id);
  if (!plugin) throw new Error('plugin not installed: ' + id);
  writeJson(path.join(root, plugin.dir, 'data.json'), data);
  return data;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name), dst = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

// Install from a local folder (a plugin's own dir, or a plugins/ dir holding several).
function installPlugin(root, srcPath) {
  const src = path.resolve(srcPath);
  if (!fs.existsSync(src)) throw new Error('no such path: ' + srcPath);
  const targets = [];
  const looksLikePlugin = fs.existsSync(path.join(src, 'manifest.json'));
  if (looksLikePlugin) targets.push(src);
  else for (const name of fs.readdirSync(src)) {
    const sub = path.join(src, name);
    if (fs.statSync(sub).isDirectory() && fs.existsSync(path.join(sub, 'manifest.json'))) targets.push(sub);
  }
  if (!targets.length) throw new Error('找不到 manifest.json（不是 Obsidian 插件目录）');
  return targets.map(dir => {
    const manifest = readJson(path.join(dir, 'manifest.json'), {});
    const id = manifest.id || path.basename(dir);
    if (!fs.existsSync(path.join(dir, 'main.js'))) throw new Error(`${id}: main.js 缺失`);
    const dest = path.join(root, WRITE_DIR, id);
    fs.rmSync(dest, { recursive: true, force: true });
    copyDir(dir, dest);
    return { id, name: manifest.name || id, version: manifest.version || '0.0.0', dir: WRITE_DIR + '/' + id };
  });
}

function removePlugin(root, id) {
  const plugin = findPlugin(root, id);
  if (!plugin) throw new Error('plugin not installed: ' + id);
  fs.rmSync(path.join(root, plugin.dir), { recursive: true, force: true });
  // the plugin dir is gone now, so prune the enabled list directly (setEnabled
  // would look the plugin up again and fail)
  writeJson(path.join(root, ENABLED_FILE), [...enabledIds(root)].filter(x => x !== plugin.id));
  return plugin;
}

module.exports = {
  WRITE_DIR, READ_DIRS, ENABLED_FILE,
  listPlugins, findPlugin, setEnabled, enabledIds,
  resolvePluginFile, readPluginData, writePluginData,
  installPlugin, removePlugin,
};
