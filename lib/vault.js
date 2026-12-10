// vault.js — filesystem side of a vault (Node only). Zero dependencies.
// Pure parsing/link rules live in core.js; this file only touches disk.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const core = require('./core');

const CONFIG_DIR = '.mini-obsidian';     // deliberately not .obsidian
const NOTE_RE = /\.(md|markdown|txt)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build']);

// local calendar date, not UTC (toISOString shifts back a day east of Greenwich)
function localIso(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isNote(name) { return NOTE_RE.test(name) && !name.startsWith('.'); }

function walk(dir, base, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), rel, out);
    else if (isNote(e.name)) {
      const st = fs.statSync(path.join(dir, e.name));
      out.push({ path: rel, mtime: st.mtimeMs, size: st.size });
    }
  }
  return out;
}

// Where is the vault? --vault > $MINI_OBSIDIAN_VAULT > nearest .obsidian/.mini-obsidian
// ancestor > cwd (if it holds notes) > ./vault next to this package.
function discoverVault(explicit) {
  const candidates = [];
  if (explicit) candidates.push(path.resolve(explicit));
  if (process.env.MINI_OBSIDIAN_VAULT) candidates.push(path.resolve(process.env.MINI_OBSIDIAN_VAULT));
  let dir = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(dir, '.obsidian')) || fs.existsSync(path.join(dir, CONFIG_DIR))) { candidates.push(dir); break; }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const cwd = process.cwd();
  // a folder full of notes counts as a vault, but only when it holds them at top level
  try { if (fs.readdirSync(cwd).some(isNote)) candidates.push(cwd); } catch {}
  const bundled = path.join(__dirname, '..', 'vault');
  if (fs.existsSync(bundled)) candidates.push(bundled);
  const found = candidates.find(d => fs.existsSync(d) && fs.statSync(d).isDirectory());
  if (!found) throw new Error('no vault found — pass --vault=/path/to/notes or set MINI_OBSIDIAN_VAULT');
  return found;
}

class Vault {
  constructor(root) {
    this.root = path.resolve(root);
    fs.mkdirSync(this.root, { recursive: true });
  }

  get name() { return path.basename(this.root); }

  abs(rel) {
    const abs = path.resolve(this.root, rel);
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) throw new Error('path escapes vault: ' + rel);
    return abs;
  }
  rel(abs) { return path.relative(this.root, abs).split(path.sep).join('/'); }

  list() { return walk(this.root, '', []).sort((a, b) => a.path.localeCompare(b.path)); }
  paths() { return this.list().map(f => f.path); }
  exists(rel) { try { return fs.existsSync(this.abs(rel)) && fs.statSync(this.abs(rel)).isFile(); } catch { return false; } }

  // Accept a path, a path without .md, or just the note's basename (case-insensitive).
  resolve(ref) {
    if (!ref) return null;
    const clean = String(ref).replace(/^\.\//, '').split('/').filter(p => p !== '').join('/');
    const variants = [clean, clean + '.md'];
    for (const v of variants) if (this.exists(v)) return v;
    const want = core.stripMd(clean).toLowerCase();
    const notes = this.paths();
    const byBase = notes.filter(p => core.baseName(p).toLowerCase() === want);
    const byPath = notes.filter(p => core.stripMd(p).toLowerCase() === want);
    const pick = byPath[0] || byBase[0];
    if (pick) return pick;
    const loose = notes.filter(p => core.stripMd(p).toLowerCase().endsWith('/' + want));
    return loose[0] || null;
  }

  require(ref) {
    const found = this.resolve(ref);
    if (!found) throw new Error('note not found: ' + ref);
    return found;
  }

  read(rel) { return fs.readFileSync(this.abs(rel), 'utf8'); }

  write(rel, content) {
    const abs = this.abs(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    return rel;
  }

  append(rel, content) {
    const before = this.exists(rel) ? this.read(rel) : '';
    const joined = before && !before.endsWith('\n') ? before + '\n' + content : before + content;
    return this.write(rel, joined);
  }

  prepend(rel, content) {
    const before = this.exists(rel) ? this.read(rel) : '';
    return this.write(rel, content + before);
  }

  remove(rel) { fs.unlinkSync(this.abs(rel)); }

  rename(from, to) {
    const src = this.abs(from), dst = this.abs(to);
    if (fs.existsSync(dst)) throw new Error('target exists: ' + to);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
  }

  // Unique note path for a title, creating "Title 2.md" on collision.
  uniquePath(title) {
    const safe = String(title).replace(/[\/\\:*?"<>|]/g, '-').trim() || 'Untitled';
    let rel = safe + '.md', n = 2;
    while (this.exists(rel)) rel = `${safe} ${n++}.md`;
    return rel;
  }

  index() {
    return new core.VaultIndex(this.list().map(f => ({ path: f.path, content: this.read(f.path), mtime: f.mtime })));
  }

  // Notes whose [[links]] resolve to `target` right now.
  linkSources(target) { return this.index().backlinks(target).map(b => b.path); }

  // Rewrite [[links]] in the given notes (call with sources collected BEFORE the
  // rename — afterwards the links are unresolved and no longer findable).
  updateLinks(from, to, sources) {
    const changed = [];
    for (const src of sources || this.linkSources(from)) {
      const before = this.read(src);
      const after = core.renameLinksInText(before, from, to);
      if (after !== before) { this.write(src, after); changed.push(src); }
    }
    return changed;
  }

  configFile() { return path.join(this.root, CONFIG_DIR, 'app.json'); }
  config() {
    try { return JSON.parse(fs.readFileSync(this.configFile(), 'utf8')); } catch { return {}; }
  }
  saveConfig(patch) {
    const next = { ...this.config(), ...patch };
    fs.mkdirSync(path.dirname(this.configFile()), { recursive: true });
    fs.writeFileSync(this.configFile(), JSON.stringify(next, null, 2));
    return next;
  }
  dailyPath(iso) {
    return (this.config().dailyFolder ? this.config().dailyFolder.replace(/\/$/, '') + '/' : '') + iso + '.md';
  }
  daily(date = new Date()) { return this.dailyPath(localIso(date)); }
}

module.exports = { Vault, discoverVault, isNote, CONFIG_DIR, core };
