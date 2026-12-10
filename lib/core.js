// core.js — shared Markdown parsing + link resolution. Zero dependencies.
// Single source of truth for the browser UI and the CLI:
// the browser loads it as a plain script (window.MiniCore), Node requires it.
(function (root, factory) {
  const Core = factory();
  if (typeof module === 'object' && module.exports) module.exports = Core;
  if (root) root.MiniCore = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---- frontmatter (simple YAML: key: value, inline lists, block lists) ----
  function parseFrontmatter(text) {
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!m) return { frontmatter: null, body: text };
    const fm = {};
    let lastKey = null;
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (kv) {
        lastKey = kv[1];
        let v = kv[2].trim();
        if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1).split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
        else if (v === '') v = [];
        else v = v.replace(/^['"]|['"]$/g, '');
        fm[lastKey] = v;
      } else if (/^\s*-\s+/.test(line) && lastKey) {
        const item = line.replace(/^\s*-\s+/, '').replace(/^['"]|['"]$/g, '');
        if (!Array.isArray(fm[lastKey])) fm[lastKey] = [];
        fm[lastKey].push(item);
      }
    }
    return { frontmatter: fm, body: text.slice(m[0].length) };
  }

  // ---- metadata extraction -------------------------------------------------
  // Strip fenced/inline code before scanning so code samples don't create links.
  function stripCode(text) {
    return text.replace(/^```[\s\S]*?^```\s*$/gm, m => ' '.repeat(m.length))
               .replace(/`[^`\n]*`/g, m => ' '.repeat(m.length));
  }
  function splitSubpath(linkpath) {
    const i = linkpath.indexOf('#');
    return i === -1 ? { path: linkpath, subpath: '' } : { path: linkpath.slice(0, i), subpath: linkpath.slice(i + 1) };
  }
  function extractMeta(text) {
    const { frontmatter, body } = parseFrontmatter(text);
    const scan = stripCode(body);
    const meta = { frontmatter, links: [], embeds: [], tags: [], headings: [] };
    let m;
    const wikiRe = /(!?)\[\[([^\[\]]+?)\]\]/g;
    while ((m = wikiRe.exec(scan))) {
      const raw = m[2];
      const [target, display] = raw.split('|');
      const { path: linkpath, subpath } = splitSubpath(target.trim());
      const entry = { link: linkpath, subpath, displayText: display ? display.trim() : null, original: m[0], offset: m.index };
      (m[1] ? meta.embeds : meta.links).push(entry);
    }
    const tagRe = /(^|\s)#([A-Za-z0-9_\/\-\u4e00-\u9fff]+)/g;
    while ((m = tagRe.exec(scan))) meta.tags.push({ tag: '#' + m[2], offset: m.index + m[1].length });
    if (frontmatter && frontmatter.tags) {
      const t = Array.isArray(frontmatter.tags) ? frontmatter.tags : [frontmatter.tags];
      for (const tag of t) meta.tags.push({ tag: '#' + String(tag).replace(/^#/, ''), offset: 0, frontmatter: true });
    }
    const headRe = /^(#{1,6})\s+(.+)$/gm;
    while ((m = headRe.exec(scan))) meta.headings.push({ heading: m[2].trim(), level: m[1].length, offset: m.index });
    // markdown links count as links too (internal .md handled by the resolver)
    const mdRe = /(?<!!)\[([^\]]*)\]\(([^)\s]+)\)/g;
    while ((m = mdRe.exec(scan))) {
      if (/^[a-z]+:\/\//i.test(m[2]) || m[2].startsWith('#')) continue;
      meta.links.push({ link: decodeURIComponent(m[2]), subpath: '', displayText: m[1], original: m[0], offset: m.index, markdown: true });
    }
    return meta;
  }

  // ---- link resolution (Obsidian's rules) ----------------------------------
  const baseName = p => p.split('/').pop().replace(/\.md$/i, '');
  const stripMd = p => p.replace(/\.md$/i, '');

  // lowercase basename and lowercase full path -> [paths]
  function buildLookup(paths) {
    const lookup = new Map();
    const add = (key, p) => {
      if (!lookup.has(key)) lookup.set(key, []);
      lookup.get(key).push(p);
    };
    for (const p of paths) {
      add(baseName(p).toLowerCase(), p);
      add(stripMd(p).toLowerCase(), p);
    }
    return lookup;
  }

  // basename match (case-insensitive); ambiguity resolved by preferring the
  // source's own folder, then the shortest path.
  function resolveTarget(lookup, paths, linkpath, sourcePath) {
    if (!linkpath) return sourcePath; // [[#heading]] is a self-link
    const key = stripMd(linkpath).toLowerCase();
    let candidates = lookup.get(key);
    if (!candidates || !candidates.length) {
      const full = stripMd(linkpath).toLowerCase() + '.md';
      for (const p of paths) if (p.toLowerCase() === full) return p;
      return null;
    }
    candidates = [...new Set(candidates)];
    if (candidates.length === 1) return candidates[0];
    const srcDir = (sourcePath || '').split('/').slice(0, -1).join('/');
    const sameDir = candidates.filter(p => p.split('/').slice(0, -1).join('/') === srcDir);
    if (sameDir.length) return sameDir[0];
    return candidates.sort((a, b) => a.split('/').length - b.split('/').length)[0];
  }

  // ---- in-memory index over a set of notes --------------------------------
  class VaultIndex {
    constructor(entries) {
      this.entries = new Map();   // path -> {content, meta, mtime}
      for (const e of entries) this.set(e.path, e.content, e.mtime);
      this.paths = [...this.entries.keys()].sort();
      this.lookup = buildLookup(this.paths);
      this.resolvedLinks = {};    // src -> {targetPath: count}
      this.unresolvedLinks = {};  // src -> {linktext: count}
      for (const p of this.paths) this.resolveLinks(p);
    }
    set(filePath, content, mtime) {
      this.entries.set(filePath, { content, meta: extractMeta(content), mtime });
    }
    get(filePath) { return this.entries.get(filePath) || null; }
    resolveLinks(srcPath) {
      const entry = this.entries.get(srcPath);
      if (!entry) return;
      const resolved = {}, unresolved = {};
      for (const ref of [...entry.meta.links, ...entry.meta.embeds]) {
        const dest = resolveTarget(this.lookup, this.paths, ref.link, srcPath);
        if (dest) resolved[dest] = (resolved[dest] || 0) + 1;
        else if (ref.link) unresolved[ref.link] = (unresolved[ref.link] || 0) + 1;
      }
      this.resolvedLinks[srcPath] = resolved;
      this.unresolvedLinks[srcPath] = unresolved;
    }
    backlinks(targetPath) {
      const out = [];
      for (const [src, targets] of Object.entries(this.resolvedLinks)) {
        if (Object.hasOwn(targets, targetPath)) out.push({ path: src, count: targets[targetPath] });
      }
      return out.sort((a, b) => a.path.localeCompare(b.path));
    }
    outgoing(srcPath) {
      const resolved = Object.entries(this.resolvedLinks[srcPath] || {}).map(([path, count]) => ({ path, count }));
      const unresolved = Object.keys(this.unresolvedLinks[srcPath] || {});
      return { resolved, unresolved };
    }
    tags() {
      const tags = {};
      for (const [p, e] of this.entries) for (const t of e.meta.tags) {
        if (!tags[t.tag]) tags[t.tag] = [];
        if (!tags[t.tag].includes(p)) tags[t.tag].push(p);
      }
      return tags;
    }
    graph() {
      const nodes = new Map(), edges = [];
      for (const p of this.paths) nodes.set(p, { id: p, resolved: true, label: baseName(p) });
      for (const [src, targets] of Object.entries(this.resolvedLinks))
        for (const [dst, count] of Object.entries(targets)) edges.push({ source: src, target: dst, count });
      for (const [src, targets] of Object.entries(this.unresolvedLinks))
        for (const link of Object.keys(targets)) {
          const id = 'unresolved:' + link;
          if (!nodes.has(id)) nodes.set(id, { id, resolved: false, label: link });
          edges.push({ source: src, target: id, count: 1 });
        }
      return { nodes: [...nodes.values()], edges };
    }
    // isolated in the graph: nothing links here and this note links nowhere
    // (an unresolved link still counts as an edge, as it does in the UI graph)
    orphans() {
      const linked = new Set();
      for (const targets of Object.values(this.resolvedLinks)) for (const dst of Object.keys(targets)) linked.add(dst);
      return this.paths.filter(p => {
        const { resolved, unresolved } = this.outgoing(p);
        return !linked.has(p) && !resolved.length && !unresolved.length;
      });
    }
  }

  // Rewrite [[old]] to [[new]] in a note's text (basename links only, keeps
  // #subpath and |alias), mirroring the app's rename link-updater.
  function renameLinksInText(text, oldPath, newPath) {
    const oldBase = baseName(oldPath), newBase = baseName(newPath);
    const oldFull = stripMd(oldPath);
    return text.replace(/(!?)\[\[([^\[\]]+?)\]\]/g, (whole, bang, inner) => {
      const [target, alias] = inner.split('|');
      const hashIdx = target.indexOf('#');
      const base = (hashIdx === -1 ? target : target.slice(0, hashIdx)).trim();
      const sub = hashIdx === -1 ? '' : target.slice(hashIdx);
      const low = base.toLowerCase();
      if (low === oldBase.toLowerCase() || low === oldFull.toLowerCase()) {
        return bang + '[[' + newBase + sub + (alias ? '|' + alias : '') + ']]';
      }
      return whole;
    });
  }

  return { parseFrontmatter, stripCode, splitSubpath, extractMeta, buildLookup, resolveTarget, VaultIndex, renameLinksInText, baseName, stripMd };
});
