// metadata.js — MetadataCache: the heart of the clone.
// Same core tables as Obsidian: resolvedLinks[src][dst]=count, unresolvedLinks[src][linktext]=count.
// Parsing + link-resolution rules live in lib/core.js so the CLI sees the same index.
'use strict';

const { VaultIndex, buildLookup, resolveTarget } = window.MiniCore;

class MetadataCache {
  constructor() {
    this.fileCache = new Map();      // path -> {meta, content, mtime}
    this.resolvedLinks = {};         // srcPath -> {targetPath: count}
    this.unresolvedLinks = {};       // srcPath -> {linktext: count}
    this.paths = [];                 // known note paths
    this.lookup = buildLookup([]);   // lowercase basename/path -> [paths]
    this.listeners = new Set();
  }
  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const fn of this.listeners) fn(); }

  setFiles(files) {
    this.paths = files.map(f => f.path);
    this.lookup = buildLookup(this.paths);
  }

  updateFile(filePath, content, mtime) {
    const meta = extractMeta(content);
    this.fileCache.set(filePath, { meta, content, mtime });
    if (!this.paths.includes(filePath)) {
      this.paths.push(filePath);
      this.lookup = buildLookup(this.paths);
    }
    this.resolveLinks(filePath);
    this.emit();
    return meta;
  }
  removeFile(filePath) {
    this.fileCache.delete(filePath);
    this.paths = this.paths.filter(p => p !== filePath);
    this.lookup = buildLookup(this.paths);
    delete this.resolvedLinks[filePath];
    delete this.unresolvedLinks[filePath];
    // other files' links may now resolve differently
    for (const src of Object.keys(this.resolvedLinks)) this.resolveLinks(src);
    this.emit();
  }
  getCache(filePath) { return this.fileCache.get(filePath) || null; }

  // Obsidian rule: basename match (case-insensitive), ambiguity resolved by
  // preferring path relative to / closest to the source file.
  getFirstLinkpathDest(linkpath, sourcePath) {
    return resolveTarget(this.lookup, this.paths, linkpath, sourcePath);
  }

  resolveLinks(srcPath) {
    const cache = this.fileCache.get(srcPath);
    if (!cache) return;
    const resolved = {}, unresolved = {};
    const refs = [...cache.meta.links, ...cache.meta.embeds];
    for (const ref of refs) {
      const dest = this.getFirstLinkpathDest(ref.link, srcPath);
      if (dest) resolved[dest] = (resolved[dest] || 0) + 1;
      else if (ref.link) unresolved[ref.link] = (unresolved[ref.link] || 0) + 1;
    }
    this.resolvedLinks[srcPath] = resolved;
    this.unresolvedLinks[srcPath] = unresolved;
  }
  resolveAll() { for (const p of this.fileCache.keys()) this.resolveLinks(p); this.emit(); }

  getBacklinks(targetPath) {
    const out = [];
    for (const [src, targets] of Object.entries(this.resolvedLinks)) {
      if (Object.hasOwn(targets, targetPath)) out.push({ path: src, count: targets[targetPath] });
    }
    return out;
  }
  getAllTags() {
    const tags = {};
    for (const [p, c] of this.fileCache) for (const t of c.meta.tags) {
      tags[t.tag] = tags[t.tag] || [];
      if (!tags[t.tag].includes(p)) tags[t.tag].push(p);
    }
    return tags;
  }
  graphData() {
    const idx = new VaultIndex([...this.fileCache].map(([path, c]) => ({ path, content: c.content, mtime: c.mtime })));
    return idx.graph();
  }
}
