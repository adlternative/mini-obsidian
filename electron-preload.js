// electron-preload.js — Node + Electron bridge for desktop-only plugins.
// Runs in the renderer window (nodeIntegration: true, navigation locked to
// localhost) and enforces an allowlist on plugin `require()` calls.
'use strict';

const ALLOWED = new Set([
  'fs', 'fs/promises', 'path', 'os', 'crypto', 'child_process', 'util', 'events', 'stream',
  'url', 'querystring', 'buffer', 'zlib', 'http', 'https', 'net', 'string_decoder', 'assert',
  'process', 'timers', 'tty', 'readline', 'worker_threads', 'module', 'vm',
]);

window.moNode = {
  require(id) {
    const clean = String(id).replace(/^node:/, '');
    if (clean === 'electron') return require('electron');
    if (!ALLOWED.has(clean)) throw new Error(`require('${id}') is not in the desktop allowlist`);
    return require(id);
  },
  allowed: [...ALLOWED],
  platform: process.platform,
  versions: { node: process.versions.node, electron: process.versions.electron, chrome: process.versions.chrome },
};

if (!window.electron) {
  try { window.electron = require('electron'); } catch {}
}
