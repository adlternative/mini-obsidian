// migrate.js — non-destructive one-click migration from Obsidian to Mini Obsidian.
// Never deletes or edits `.obsidian/`; either initializes `.mini-obsidian/` in-place
// or copies notes + .git + config + plugins (with data.json) into a new vault dir.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { isNote } = require('./vault');
const plugins = require('./plugins');

const CONFIG_DIR = '.mini-obsidian';
const SKIP_COPY = new Set(['.obsidian', '.mini-obsidian', '.DS_Store']);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function obsidianConfigPath(home = os.homedir(), platform = process.platform) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'obsidian', 'obsidian.json');
  if (platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'obsidian', 'obsidian.json');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'obsidian', 'obsidian.json');
}

function countNotes(dir) {
  let count = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) count += countNotes(p);
    else if (isNote(e.name)) count++;
  }
  return count;
}

function listObsidianPlugins(obsDir) {
  const base = path.join(obsDir, 'plugins');
  if (!fs.existsSync(base)) return [];
  const enabled = new Set(readJson(path.join(obsDir, 'community-plugins.json'), []));
  const out = [];
  for (const name of fs.readdirSync(base).sort()) {
    if (name.startsWith('.')) continue;
    const dir = path.join(base, name);
    try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
    const manifest = readJson(path.join(dir, 'manifest.json'), null);
    const id = (manifest && manifest.id) || name;
    const hasMain = fs.existsSync(path.join(dir, 'main.js'));
    out.push({
      id,
      folder: name,
      name: (manifest && manifest.name) || id,
      version: (manifest && manifest.version) || '0.0.0',
      enabled: enabled.has(id),
      valid: !!(manifest && hasMain),
      hasData: fs.existsSync(path.join(dir, 'data.json')),
    });
  }
  return out;
}

function inspectObsidianVault(srcDir) {
  const root = path.resolve(srcDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return null;
  const obsDir = path.join(root, '.obsidian');
  const hasObsidian = fs.existsSync(obsDir) && fs.statSync(obsDir).isDirectory();
  const appearance = hasObsidian ? readJson(path.join(obsDir, 'appearance.json'), {}) : {};
  const daily = hasObsidian ? readJson(path.join(obsDir, 'daily-notes.json'), {}) : {};
  const theme = appearance.theme === 'moonstone' ? 'light' : appearance.theme === 'obsidian' ? 'dark' : undefined;
  const pluginList = hasObsidian ? listObsidianPlugins(obsDir) : [];
  return {
    path: root,
    name: path.basename(root),
    hasObsidian,
    alreadyMigrated: fs.existsSync(path.join(root, CONFIG_DIR, 'app.json')),
    hasGit: fs.existsSync(path.join(root, '.git')),
    notes: countNotes(root),
    theme,
    dailyFolder: daily.folder || '',
    plugins: pluginList,
    enabledPlugins: pluginList.filter(p => p.enabled).map(p => p.id),
  };
}

function findObsidianVaults(opts = {}) {
  const cfgPath = opts.configPath || obsidianConfigPath();
  const raw = readJson(cfgPath, null);
  if (!raw || !raw.vaults || typeof raw.vaults !== 'object') return [];
  const entries = Object.entries(raw.vaults)
    .map(([id, v]) => ({ id, path: v && v.path, ts: (v && v.ts) || 0, open: !!(v && v.open) }))
    .filter(v => v.path && fs.existsSync(v.path))
    .sort((a, b) => Number(b.open) - Number(a.open) || b.ts - a.ts);
  const out = [];
  for (const e of entries) {
    const info = inspectObsidianVault(e.path);
    if (info) out.push({ ...info, ts: e.ts, open: e.open });
  }
  return out;
}

function copyTree(src, dst, opts, stats, inGit = false) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP_COPY.has(e.name)) continue;
    if (e.name === '.git' && !opts.copyGit) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    const gitSub = inGit || e.name === '.git';
    if (e.isDirectory()) {
      copyTree(s, d, opts, stats, gitSub);
    } else if (e.isFile()) {
      if (!opts.overwrite && fs.existsSync(d)) continue;
      fs.copyFileSync(s, d);
      if (!gitSub) {
        if (isNote(e.name)) stats.notesCopied++;
        else stats.attachmentsCopied++;
      }
    }
  }
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

function migrateFromObsidian(srcDir, opts = {}) {
  const src = path.resolve(srcDir);
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
    throw new Error('Obsidian vault folder does not exist: ' + srcDir);
  }
  const dest = opts.to ? path.resolve(opts.to) : src;
  const inPlace = opts.inPlace || dest === src;
  const dryRun = !!opts.dryRun;
  const copyConfig = opts.config !== false;
  const copyPlugins = opts.plugins !== false;
  const copyGit = opts.copyGit !== false;
  const overwrite = opts.overwrite !== false;

  const obsDir = path.join(src, '.obsidian');
  const info = inspectObsidianVault(src);

  const result = {
    mode: inPlace ? 'in-place' : 'copy',
    src,
    dest,
    dryRun,
    notesCopied: 0,
    attachmentsCopied: 0,
    configMigrated: false,
    config: {},
    pluginsCopied: [],
    pluginsEnabled: [],
    skippedPlugins: [],
  };

  if (!inPlace && !dryRun) {
    copyTree(src, dest, { copyGit, overwrite }, result);
  } else if (!inPlace && dryRun) {
    result.notesCopied = info.notes;
  }

  // 1) migrate settings (.obsidian/appearance.json + daily-notes.json + app.json)
  if (copyConfig) {
    const destCfgFile = path.join(dest, CONFIG_DIR, 'app.json');
    const existingCfg = readJson(destCfgFile, {});
    const obsApp = readJson(path.join(obsDir, 'app.json'), {});
    const appearance = readJson(path.join(obsDir, 'appearance.json'), {});
    const daily = readJson(path.join(obsDir, 'daily-notes.json'), {});
    const nextCfg = { ...existingCfg };
    if (appearance.theme === 'moonstone') nextCfg.theme = 'light';
    else if (appearance.theme === 'obsidian') nextCfg.theme = 'dark';
    if (daily.folder) nextCfg.dailyFolder = daily.folder;
    if (daily.format) nextCfg.dailyFormat = daily.format;
    if (obsApp.newFileFolderPath) nextCfg.newFileFolder = obsApp.newFileFolderPath;
    nextCfg.migratedFrom = { src, at: new Date().toISOString() };
    result.config = nextCfg;
    result.configMigrated = true;
    if (!dryRun) {
      fs.mkdirSync(path.dirname(destCfgFile), { recursive: true });
      fs.writeFileSync(destCfgFile, JSON.stringify(nextCfg, null, 2));
    }
  }

  // 2) migrate community plugins (preserving data.json + community-plugins.json)
  if (copyPlugins && fs.existsSync(path.join(obsDir, 'plugins'))) {
    const srcPlugins = listObsidianPlugins(obsDir);
    const prevEnabled = new Set(readJson(path.join(dest, CONFIG_DIR, 'community-plugins.json'), []));
    for (const p of srcPlugins) {
      if (!p.valid) {
        result.skippedPlugins.push({ id: p.id, reason: 'missing manifest.json or main.js' });
        continue;
      }
      const fromDir = path.join(obsDir, 'plugins', p.folder);
      const toDir = path.join(dest, plugins.WRITE_DIR, p.id);
      if (!dryRun) {
        fs.rmSync(toDir, { recursive: true, force: true });
        copyDir(fromDir, toDir);
      }
      result.pluginsCopied.push(p.id);
      if (p.enabled) prevEnabled.add(p.id);
    }
    const enabledArr = [...prevEnabled].sort();
    result.pluginsEnabled = enabledArr;
    if (!dryRun) {
      const enabledFile = path.join(dest, plugins.ENABLED_FILE);
      fs.mkdirSync(path.dirname(enabledFile), { recursive: true });
      fs.writeFileSync(enabledFile, JSON.stringify(enabledArr, null, 2));
    }
  }

  return result;
}

module.exports = {
  obsidianConfigPath,
  findObsidianVaults,
  inspectObsidianVault,
  migrateFromObsidian,
};
