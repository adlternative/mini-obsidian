// app.js — workspace glue: explorer, tabs, editor, panels, switcher, graph.
'use strict';

const $ = id => document.getElementById(id);
if (/Electron/i.test(navigator.userAgent)) document.body.classList.add('is-electron');
const cache = new MetadataCache();
let files = [];               // [{path, mtime}]
let tabs = [];                // open paths
let activePath = null;
let dirty = false;
let mode = 'read';            // edit | split | read — default rendered like Obsidian live preview
let history = [], historyIdx = -1;
let graph = null;
let graphOpen = false;
let saveTimer = null;
let config = {};

// ---- API ------------------------------------------------------------------
const api = {
  files: () => fetch('/api/files').then(r => r.json()),
  read: p => fetch('/api/file?path=' + encodeURIComponent(p)).then(r => r.ok ? r.json() : null),
  write: (p, content) => fetch('/api/file?path=' + encodeURIComponent(p), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) }).then(r => r.json()),
  del: p => fetch('/api/file?path=' + encodeURIComponent(p), { method: 'DELETE' }),
  rename: (from, to) => fetch('/api/rename', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to }) }).then(r => r.json()),
  config: () => fetch('/api/config').then(r => r.json()),
  saveConfig: c => fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }),
};

async function loadVault() {
  files = await api.files();
  cache.setFiles(files);
  await Promise.all(files.map(async f => {
    const data = await api.read(f.path);
    if (data) cache.updateFile(f.path, data.content, data.mtime);
  }));
  cache.resolveAll();
  renderExplorer();
  renderTagPane();
}

function debounceConfigSave() {
  clearTimeout(debounceConfigSave.t);
  debounceConfigSave.t = setTimeout(() => {
    config.lastOpenFile = activePath;
    config.theme = document.body.classList.contains('theme-dark') ? 'dark' : 'light';
    api.saveConfig(config);
  }, 1000);
}

// ---- explorer ---------------------------------------------------------------
function renderExplorer() {
  const root = { folders: {}, files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let node = root;
    for (const dir of parts.slice(0, -1)) { node.folders[dir] = node.folders[dir] || { folders: {}, files: [] }; node = node.folders[dir]; }
    node.files.push(f);
  }
  const render = node => {
    let html = '';
    for (const [name, child] of Object.entries(node.folders).sort()) {
      html += `<div class="tree-folder"><div class="folder-name">▸ ${esc(name)}</div><div class="tree-children">${render(child)}</div></div>`;
    }
    for (const f of node.files.sort((a, b) => a.path.localeCompare(b.path))) {
      const name = f.path.split('/').pop().replace(/\.md$/i, '');
      html += `<div class="tree-file${f.path === activePath ? ' active' : ''}" data-path="${esc(f.path)}">${esc(name)}</div>`;
    }
    return html;
  };
  $('file-explorer').innerHTML = render(root);
  $('file-explorer').querySelectorAll('.tree-file').forEach(el =>
    el.addEventListener('click', () => openFile(el.dataset.path)));
  $('file-explorer').querySelectorAll('.folder-name').forEach(el =>
    el.addEventListener('click', () => {
      const kids = el.nextElementSibling;
      kids.classList.toggle('hidden');
      el.textContent = el.textContent.replace(/^[▸▾]/, kids.classList.contains('hidden') ? '▸' : '▾');
    }));
}

function renderTagPane() {
  const tags = cache.getAllTags();
  $('tag-pane').innerHTML = Object.keys(tags).length
    ? Object.entries(tags).sort().map(([t, ps]) => `<span class="tag-item" data-tag="${esc(t)}">${esc(t)} <small>${ps.length}</small></span>`).join('')
    : '<div class="side-empty">' + t('plugins.tag-pane.label-no-tags') + '</div>';
  $('tag-pane').querySelectorAll('.tag-item').forEach(el =>
    el.addEventListener('click', () => { showSearch(); $('search-input').value = el.dataset.tag; runSearch(); }));
}

// ---- tabs & editor ------------------------------------------------------------
async function openFile(p, subpath, fromHistory = false) {
  if (!files.some(f => f.path === p)) {
    // unresolved link → create note (Obsidian behavior)
    if (!/\.md$/i.test(p)) p += '.md';
    await api.write(p, '# ' + p.replace(/\.md$/i, '').split('/').pop() + '\n');
    await refreshFiles();
    cache.resolveAll();
  }
  await flushSave();
  if (!fromHistory) { history = history.slice(0, historyIdx + 1); history.push(p); historyIdx = history.length - 1; }
  if (!tabs.includes(p)) tabs.push(p);
  activePath = p;
  dirty = false;
  graphOpen = false;
  $('graph-view').classList.add('hidden');
  if (graph) graph.stop();
  const c = cache.getCache(p) || await loadOne(p);
  $('editor').value = c ? c.content : '';
  $('note-title').textContent = p.replace(/\.md$/i, '');
  $('inline-title-edit').textContent = p.split('/').pop().replace(/\.md$/i, '');
  $('empty-state').classList.add('hidden');
  $('note-view').classList.remove('hidden');
  applyMode();
  renderTabs(); renderExplorer(); renderPreview(); renderPanels(); updateStatus();
  debounceConfigSave();
  if (subpath) scrollToHeading(subpath);
  const vault = window.PluginHost && PluginHost.app && PluginHost.app.vault;
  if (vault) vault.trigger('open', makeFileRef(p));
  const ws = window.PluginHost && PluginHost.app && PluginHost.app.workspace;
  if (ws) ws.trigger('file-open', makeFileRef(p));
}
function makeFileRef(path) {
  const name = path.split('/').pop();
  return { path, name, basename: name.replace(/\.[^.]+$/, ''), extension: (name.match(/\.([^.]+)$/) || [, ''])[1] };
}
async function loadOne(p) {
  const data = await api.read(p);
  if (!data) return null;
  if (!files.some(f => f.path === p)) files.push({ path: p, mtime: data.mtime });
  cache.setFiles(files);
  return { content: data.content, meta: cache.updateFile(p, data.content, data.mtime) };
}
async function refreshFiles() {
  files = await api.files();
  cache.setFiles(files);
  const known = new Set(cache.fileCache.keys());
  for (const f of files) if (!known.has(f.path)) await loadOne(f.path);
  for (const p of [...known]) if (!files.some(f => f.path === p)) cache.removeFile(p);
  renderExplorer(); renderTagPane();
}

function renderTabs() {
  $('tabs').innerHTML = tabs.map(p =>
    `<div class="tab${p === activePath ? ' active' : ''}" data-path="${esc(p)}"><span class="title">${esc(p.split('/').pop().replace(/\.md$/i, ''))}</span>${p === activePath && dirty ? '<span class="dirty">●</span>' : ''}<span class="close" data-close="${esc(p)}"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></span></div>`).join('') +
    `<button class="tab-newtab" title="新建标签页"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>`;
  $('tabs').querySelector('.tab-newtab').addEventListener('click', () => openSwitcher());
  $('tabs').querySelectorAll('.tab').forEach(el => {
    el.addEventListener('click', e => { if (!e.target.closest('.close')) openFile(el.dataset.path); });
  });
  $('tabs').querySelectorAll('.close').forEach(el =>
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const p = el.dataset.close;
      if (p === activePath) await flushSave();
      tabs = tabs.filter(t => t !== p);
      if (p === activePath) { activePath = null; tabs.length ? openFile(tabs[tabs.length - 1]) : showEmpty(); }
      renderTabs();
    }));
}
function showEmpty() {
  $('note-view').classList.add('hidden');
  $('empty-state').classList.remove('hidden');
  $('word-count').textContent = '';
  renderPanels(); renderExplorer();
}
function applyMode() {
  $('note-view').className = 'mode-' + mode;
  $('btn-mode').title = (mode === 'read' ? t('clone.mode-read') : mode === 'edit' ? t('clone.mode-edit') : t('clone.mode-split')) + ' (Ctrl+E)';
}
function cycleMode() { mode = mode === 'split' ? 'read' : mode === 'read' ? 'edit' : 'split'; applyMode(); renderPreview(); }
function goBack() { if (historyIdx > 0) { historyIdx--; openFile(history[historyIdx], undefined, true); } }
function goForward() { if (historyIdx < history.length - 1) { historyIdx++; openFile(history[historyIdx], undefined, true); } }
function toggleRightSidebar() { $('right-sidebar').classList.toggle('hidden'); }

function scheduleSave() {
  dirty = true;
  $('save-status').textContent = t('clone.editing');
  renderTabs();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 1000); // Obsidian-style debounce
  // live update preview + metadata while typing
  const content = $('editor').value;
  cache.updateFile(activePath, content, Date.now());
  renderPreview(); renderPanels(); updateStatus();
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!dirty || !activePath) return;
  const p = activePath, content = $('editor').value;
  const res = await api.write(p, content);
  dirty = false;
  $('save-status').textContent = t('clone.saved');
  const f = files.find(f => f.path === p); if (f) f.mtime = res.mtime;
  renderTabs(); renderTagPane();
  const vault = window.PluginHost && PluginHost.app && PluginHost.app.vault;
  if (vault) vault.trigger('modify', makeFileRef(p));
  const mc = window.PluginHost && PluginHost.app && PluginHost.app.metadataCache;
  if (mc) mc.trigger('changed', makeFileRef(p), $('editor').value, cache.getCache(p)?.meta);
}
function updateStatus() {
  const text = $('editor').value;
  const words = (text.match(/[\w\u4e00-\u9fff]+/g) || []).length;
  const back = activePath ? cache.getBacklinks(activePath).length : 0;
  $('backlink-status').textContent = back ? t('clone.backlink-count', { count: back }) : '';
  $('word-count').textContent = t('nouns.word-with-count', { count: words }) + ' ' + t('nouns.character-with-count', { count: text.length });
}

// ---- preview ---------------------------------------------------------------
function renderCtx(depth = 0) {
  return {
    sourcePath: activePath,
    wikilink(raw) {
      const [target, display] = raw.split('|');
      const hashIdx = target.indexOf('#');
      const linkpath = (hashIdx === -1 ? target : target.slice(0, hashIdx)).trim();
      const subpath = hashIdx === -1 ? '' : target.slice(hashIdx + 1);
      const dest = cache.getFirstLinkpathDest(linkpath, activePath);
      const label = esc(display ? display.trim() : (linkpath || '') + (subpath ? ' > ' + subpath : ''));
      if (dest) return `<a class="internal-link" data-path="${esc(dest)}" data-subpath="${esc(subpath)}">${label}</a>`;
      return `<a class="internal-link unresolved" data-path="${esc(linkpath)}">${label}</a>`;
    },
    embed(raw, d = depth + 1) {
      const [target] = raw.split('|');
      const dest = cache.getFirstLinkpathDest(target.trim(), activePath);
      if (!dest) return `<div class="embed"><div class="embed-title">⚠ ${t('clone.embed-unresolved')}: ${esc(target)}</div></div>`;
      const c = cache.getCache(dest);
      if (!c) return '';
      return `<div class="embed">${renderMarkdown(c.content, renderCtx(d), d)}</div>`;
    },
  };
}
function renderPreview() {
  if (!activePath || mode === 'edit') return;
  $('preview').innerHTML = `<h1 class="inline-title-preview">${esc(activePath.split('/').pop().replace(/\.md$/i, ''))}</h1>` + renderMarkdown($('editor').value, renderCtx());
  $('preview').querySelectorAll('a.internal-link').forEach(a =>
    a.addEventListener('click', () => openFile(a.dataset.path, a.dataset.subpath || undefined)));
  $('preview').querySelectorAll('a.tag').forEach(a =>
    a.addEventListener('click', () => { showSearch(); $('search-input').value = a.dataset.tag; runSearch(); }));
  if (window.PluginHost) PluginHost.applyPostProcessors($('preview'), { sourcePath: activePath, getSectionInfo: () => null });
}
function scrollToHeading(subpath) {
  const el = [...$('preview').querySelectorAll('[data-heading]')].find(h => h.dataset.heading === subpath);
  if (el) el.scrollIntoView({ behavior: 'smooth' });
}

// ---- right panels ------------------------------------------------------------
function renderPanels() {
  if (!activePath) { $('backlinks').innerHTML = $('outgoing').innerHTML = $('outline').innerHTML = ''; $('backlink-count').textContent = ''; return; }
  const back = cache.getBacklinks(activePath);
  $('backlink-count').textContent = back.length ? `(${back.length})` : '';
  $('backlinks').innerHTML = back.length
    ? back.map(b => `<div class="side-link" data-path="${esc(b.path)}">${esc(b.path.replace(/\.md$/, ''))} <small>×${b.count}</small></div>`).join('')
    : '<div class="side-empty">' + t('plugins.backlinks.label-no-backlinks') + '</div>';
  const res = cache.resolvedLinks[activePath] || {}, unres = cache.unresolvedLinks[activePath] || {};
  $('outgoing').innerHTML = [
    ...Object.keys(res).map(p => `<div class="side-link" data-path="${esc(p)}">${esc(p.replace(/\.md$/, ''))}</div>`),
    ...Object.keys(unres).map(l => `<div class="side-link unresolved" data-path="${esc(l)}">${esc(l)}（${t('clone.unresolved')}）</div>`),
  ].join('') || '<div class="side-empty">' + t('plugins.outgoing-links.label-no-links') + '</div>';
  const meta = cache.getCache(activePath)?.meta;
  $('outline').innerHTML = meta && meta.headings.length
    ? meta.headings.map(h => `<div class="outline-item" style="padding-left:${(h.level - 1) * 12 + 6}px" data-heading="${esc(h.heading)}">${esc(h.heading)}</div>`).join('')
    : '<div class="side-empty">' + t('plugins.outline.label-no-headings') + '</div>';
  document.querySelectorAll('#backlinks .side-link, #outgoing .side-link').forEach(el =>
    el.addEventListener('click', () => openFile(el.dataset.path)));
  $('outline').querySelectorAll('.outline-item').forEach(el =>
    el.addEventListener('click', () => { if (mode === 'edit') cycleMode(); scrollToHeading(el.dataset.heading); }));
}

// ---- search -------------------------------------------------------------------
function showSearch() {
  $('search-panel').classList.remove('hidden');
  $('file-explorer').classList.add('hidden');
  $('search-input').focus();
}
function runSearch() {
  const q = $('search-input').value.trim().toLowerCase();
  if (!q) { $('search-results').innerHTML = ''; return; }
  const hits = [];
  for (const [p, c] of cache.fileCache) {
    const idx = c.content.toLowerCase().indexOf(q);
    const nameHit = p.toLowerCase().includes(q);
    if (idx >= 0 || nameHit) {
      const start = Math.max(0, idx - 30);
      const excerpt = idx >= 0 ? esc(c.content.slice(start, idx)) + '<mark>' + esc(c.content.slice(idx, idx + q.length)) + '</mark>' + esc(c.content.slice(idx + q.length, idx + q.length + 60)) : '';
      hits.push({ p, excerpt, nameHit });
    }
  }
  $('search-results').innerHTML = hits.map(h =>
    `<div class="search-hit" data-path="${esc(h.p)}"><div class="path">${esc(h.p.replace(/\.md$/, ''))}</div><div class="excerpt">${h.excerpt}</div></div>`).join('') || '<div class="side-empty">' + t('plugins.search.label-no-matches') + '</div>';
  $('search-results').querySelectorAll('.search-hit').forEach(el =>
    el.addEventListener('click', () => openFile(el.dataset.path)));
}

// ---- quick switcher -------------------------------------------------------------
let switchSel = 0, switchItems = [];
function openSwitcher(initial = '', renameMode = false) {
  $('modal-overlay').classList.remove('hidden');
  const input = $('switcher-input');
  input.value = initial;
  input.placeholder = renameMode ? t('clone.rename-placeholder') : '输入文件名，或 > 执行插件命令…';
  input.dataset.rename = renameMode ? '1' : '';
  updateSwitcher();
  input.focus(); input.select();
}
function closeSwitcher() { $('modal-overlay').classList.add('hidden'); }
function updateSwitcher() {
  const q = $('switcher-input').value.trim();
  const ql = q.toLowerCase();
  const commandMode = q.startsWith('>');
  if (commandMode && window.PluginHost) {
    switchItems = PluginHost.searchCommands(q.slice(1).trim()).slice(0, 20).map(c => '__cmd__:' + c.id);
  } else {
    switchItems = files.map(f => f.path)
      .filter(p => !ql || p.toLowerCase().includes(ql))
      .sort((a, b) => score(b, ql) - score(a, ql)).slice(0, 12);
    if (q && !files.some(f => f.path.toLowerCase() === (q + '.md').toLowerCase()) && !$('switcher-input').dataset.rename) {
      switchItems.push('__create__:' + q);
    }
  }
  if ($('switcher-input').dataset.rename && q) switchItems = ['__rename__:' + q];
  switchSel = 0;
  $('switcher-results').innerHTML = switchItems.map((p, i) => {
    if (p.startsWith('__create__:')) return `<div class="switch-item${i === 0 ? ' selected' : ''}" data-i="${i}">＋ ${t('clone.create')} <b>${esc(p.slice(11))}</b></div>`;
    if (p.startsWith('__rename__:')) return `<div class="switch-item${i === 0 ? ' selected' : ''}" data-i="${i}">✏️ ${t('clone.rename-to')} <b>${esc(p.slice(11))}</b></div>`;
    if (p.startsWith('__cmd__:')) {
      const cmd = window.PluginHost && PluginHost.searchCommands('').find(c => c.id === p.slice(8));
      return `<div class="switch-item${i === 0 ? ' selected' : ''}" data-i="${i}">⚡ ${esc(cmd ? cmd.name : p.slice(8))}<div class="sub">${esc(p.slice(8))}</div></div>`;
    }
    return `<div class="switch-item${i === 0 ? ' selected' : ''}" data-i="${i}">${esc(p.replace(/\.md$/, ''))}<div class="sub">${esc(p)}</div></div>`;
  }).join('');
  $('switcher-results').querySelectorAll('.switch-item').forEach(el =>
    el.addEventListener('click', () => chooseSwitcher(+el.dataset.i)));
}
function score(p, ql) {
  const name = p.split('/').pop().toLowerCase();
  if (!ql) return 0;
  return (name.startsWith(ql) ? 3 : 0) + (name.includes(ql) ? 2 : 0) + (p.toLowerCase().includes(ql) ? 1 : 0);
}
async function chooseSwitcher(i) {
  const item = switchItems[i];
  if (!item) return;
  closeSwitcher();
  if (item.startsWith('__create__:')) await openFile(item.slice(11));
  else if (item.startsWith('__rename__:')) await renameActive(item.slice(11));
  else if (item.startsWith('__cmd__:')) { try { PluginHost.runCommand(item.slice(8)); } catch (e) { console.error(e); } }
  else await openFile(item);
}
async function renameActive(newName) {
  if (!activePath) return;
  await flushSave();
  const oldPath = activePath;
  const dir = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/') + 1) : '';
  let newPath = dir + newName.replace(/\.md$/i, '') + '.md';
  const res = await api.rename(oldPath, newPath);
  if (res.error) { $('save-status').textContent = res.error; return; }
  // update links in other notes (Obsidian link-updater behavior, basename links only)
  const oldBase = oldPath.split('/').pop().replace(/\.md$/i, '');
  const newBase = newPath.split('/').pop().replace(/\.md$/i, '');
  for (const [src, targets] of Object.entries(cache.resolvedLinks)) {
    if (!Object.hasOwn(targets, oldPath) || src === oldPath) continue;
    const c = cache.getCache(src);
    const updated = c.content.replace(/\[\[([^\]]+)\]\]/g, (whole, inner) => {
      const [target, alias] = inner.split('|');
      const hashIdx = target.indexOf('#');
      const base = hashIdx === -1 ? target : target.slice(0, hashIdx);
      const sub = hashIdx === -1 ? '' : target.slice(hashIdx);
      if (base.trim().toLowerCase() === oldBase.toLowerCase() || base.trim().toLowerCase() === oldPath.replace(/\.md$/i, '').toLowerCase()) {
        return '[[' + newBase + sub + (alias ? '|' + alias : '') + ']]';
      }
      return whole;
    });
    if (updated !== c.content) { await api.write(src, updated); cache.updateFile(src, updated, Date.now()); }
  }
  cache.removeFile(oldPath);
  await refreshFiles(); await loadOne(newPath); cache.resolveAll();
  tabs = tabs.map(t => t === oldPath ? newPath : t);
  activePath = null;
  await openFile(newPath);
}

// ---- wikilink autocomplete ---------------------------------------------------------
let acItems = [], acSel = 0, acStart = -1;
function editorInput() {
  scheduleSave();
  const ta = $('editor'), pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const m = before.match(/\[\[([^\[\]\n]*)$/);
  if (!m) return hideAc();
  acStart = pos - m[1].length;
  const q = m[1].toLowerCase();
  acItems = files.map(f => f.path.replace(/\.md$/, '')).filter(n => n.toLowerCase().includes(q)).slice(0, 10);
  if (!acItems.length) return hideAc();
  acSel = 0;
  const rect = ta.getBoundingClientRect();
  // approximate caret position: use mirror measurement
  const coords = caretCoords(ta, pos);
  const ac = $('autocomplete');
  ac.style.left = Math.min(rect.left + coords.left, window.innerWidth - 300) + 'px';
  ac.style.top = Math.min(rect.top + coords.top + 22, window.innerHeight - 250) + 'px';
  renderAc();
  ac.classList.remove('hidden');
}
function renderAc() {
  $('autocomplete').innerHTML = acItems.map((n, i) => `<div class="ac-item${i === acSel ? ' selected' : ''}" data-i="${i}">${esc(n)}</div>`).join('');
  $('autocomplete').querySelectorAll('.ac-item').forEach(el => el.addEventListener('mousedown', e => { e.preventDefault(); acceptAc(+el.dataset.i); }));
}
function acceptAc(i) {
  const ta = $('editor'), pos = ta.selectionStart;
  const name = acItems[i];
  let after = ta.value.slice(pos);
  const insert = name + (after.startsWith(']]') ? '' : ']]');
  ta.value = ta.value.slice(0, acStart) + insert + after;
  ta.selectionStart = ta.selectionEnd = acStart + insert.length + (after.startsWith(']]') ? 2 : 0);
  hideAc(); scheduleSave(); ta.focus();
}
function hideAc() { $('autocomplete').classList.add('hidden'); acItems = []; }
function caretCoords(ta, pos) {
  const div = document.createElement('div');
  const style = getComputedStyle(ta);
  for (const prop of ['fontFamily', 'fontSize', 'lineHeight', 'padding', 'border', 'whiteSpace', 'wordWrap', 'width']) div.style[prop] = style[prop];
  div.style.position = 'absolute'; div.style.visibility = 'hidden'; div.style.whiteSpace = 'pre-wrap'; div.style.wordWrap = 'break-word';
  div.textContent = ta.value.slice(0, pos);
  const span = document.createElement('span'); span.textContent = '|'; div.appendChild(span);
  document.body.appendChild(div);
  const coords = { left: span.offsetLeft, top: span.offsetTop - ta.scrollTop };
  div.remove();
  return coords;
}

// ---- graph ------------------------------------------------------------------------
function toggleGraph() {
  graphOpen = !graphOpen;
  $('graph-view').classList.toggle('hidden', !graphOpen);
  $('note-view').classList.toggle('hidden', graphOpen || !activePath);
  $('empty-state').classList.add('hidden');
  if (graphOpen) {
    if (!graph) graph = new GraphView($('graph-canvas'), node => {
      if (node.resolved) openFile(node.id);
      else openFile(node.label);
    });
    graph.setData(cache.graphData());
    graph.running = true; graph.tick();
  } else if (graph) graph.stop();
}

// ---- misc commands -------------------------------------------------------------------
function newNote() { openSwitcher('', false); $('switcher-input').value = '未命名'; updateSwitcher(); }
async function dailyNote() {
  const d = new Date();
  const name = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await openFile(name + '.md');
}
async function deleteActive() {
  if (!activePath) return;
  const p = activePath;
  await api.del(p);
  tabs = tabs.filter(t => t !== p);
  activePath = null; dirty = false;
  cache.removeFile(p);
  await refreshFiles(); cache.resolveAll();
  tabs.length ? openFile(tabs[tabs.length - 1]) : showEmpty();
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

// ---- events ---------------------------------------------------------------------------
$('editor').addEventListener('input', editorInput);
$('editor').addEventListener('keydown', e => {
  if (!$('autocomplete').classList.contains('hidden')) {
    if (e.key === 'ArrowDown') { e.preventDefault(); acSel = (acSel + 1) % acItems.length; renderAc(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); acSel = (acSel - 1 + acItems.length) % acItems.length; renderAc(); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); acceptAc(acSel); return; }
    if (e.key === 'Escape') { hideAc(); return; }
  }
  if (e.key === 'Tab') { e.preventDefault(); const t = e.target; t.setRangeText('  ', t.selectionStart, t.selectionEnd, 'end'); scheduleSave(); }
});
$('editor').addEventListener('blur', () => setTimeout(hideAc, 200));
$('btn-mode').addEventListener('click', cycleMode);
$('btn-new-note').addEventListener('click', newNote);
$('btn-daily').addEventListener('click', dailyNote);
$('btn-graph').addEventListener('click', toggleGraph);
$('btn-delete').addEventListener('click', deleteActive);
$('btn-rename').addEventListener('click', () => activePath && openSwitcher(activePath.split('/').pop().replace(/\.md$/i, ''), true));
$('inline-title-edit').addEventListener('click', () => activePath && openSwitcher(activePath.split('/').pop().replace(/\.md$/i, ''), true));
$('btn-search').addEventListener('click', showSearch);
$('btn-files').addEventListener('click', () => { $('search-panel').classList.add('hidden'); $('file-explorer').classList.remove('hidden'); });
$('btn-back').addEventListener('click', goBack);
$('btn-forward').addEventListener('click', goForward);
$('btn-right-sidebar').addEventListener('click', toggleRightSidebar);
$('btn-collapse-all').addEventListener('click', () => $('file-explorer').querySelectorAll('.tree-children').forEach(el => el.classList.add('hidden')));
// ---- settings ----------------------------------------------------------------
const SETTINGS_TABS = [
  { id: 'community-plugins', name: '社区插件' },
  { id: 'plugin-status', name: '插件状态' },
  { id: 'migrate', name: '从 Obsidian 迁移' },
  { id: 'about', name: '关于' },
];
let settingsTab = 'community-plugins';

function openSettings(tab) {
  if (tab) settingsTab = tab;
  $('settings-overlay').classList.remove('hidden');
  renderSettings();
}
function closeSettings() { $('settings-overlay').classList.add('hidden'); }
function renderSettings() {
  $('settings-nav').innerHTML =
    `<div class="settings-title">设置</div>` +
    SETTINGS_TABS.map(item => `<div class="settings-nav-item${item.id === settingsTab ? ' active' : ''}" data-id="${item.id}">${item.name}</div>`).join('') +
    `<div class="spacer"></div><div class="settings-nav-item" data-id="__close__">关闭</div>`;
  $('settings-nav').querySelectorAll('.settings-nav-item').forEach(el =>
    el.addEventListener('click', () => {
      if (el.dataset.id === '__close__') return closeSettings();
      settingsTab = el.dataset.id;
      renderSettings();
    }));
  const body = $('settings-body');
  if (settingsTab === 'about') {
    body.innerHTML = `<h3 class="settings-h">关于 Mini Obsidian</h3>
      <p class="settings-note">Obsidian 的最小复刻：仓库就是一堆 Markdown 文件，双向链接 / 图谱 / 标签都由 resolvedLinks 表算出。</p>
      <p class="settings-note">插件目录：<code>.mini-obsidian/plugins/&lt;id&gt;/</code>（也会读取 <code>.obsidian/plugins</code>）。<br>
      安装：<code>mo plugin add &lt;插件目录&gt;</code>，或直接把插件文件夹拷进去后重载。</p>`;
  } else if (settingsTab === 'migrate') {
    renderMigrateTab(body);
  } else if (window.PluginHost) {
    PluginHost.renderTab(settingsTab, body);
  } else {
    body.innerHTML = '<div class="side-empty">插件系统未加载</div>';
  }
}

async function runMigrateAction(src, mode, statusEl) {
  statusEl.textContent = '正在迁移…';
  try {
    const r = await fetch('/api/migrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ src, mode, open: mode !== 'import' }),
    });
    const data = await r.json();
    if (!r.ok || data.error) throw new Error(data.error || '迁移失败');
    const res = data.result;
    const msg = `迁移完成：复制插件 ${res.pluginsCopied.length} 个（启用 ${res.pluginsEnabled.length} 个）` +
      (res.mode === 'copy' ? `，笔记 ${res.notesCopied} 篇` : '，原 .obsidian 未改动');
    statusEl.textContent = msg + '，即将刷新…';
    setTimeout(() => location.reload(), 600);
  } catch (e) {
    statusEl.textContent = '迁移失败：' + e.message;
  }
}

async function renderMigrateTab(body) {
  body.innerHTML = `<h3 class="settings-h">从 Obsidian 一键迁移</h3>
    <p class="settings-note">读取 <code>.obsidian/</code> 下的主题、日记、社区插件（含 <code>data.json</code>）与启用状态写入 <code>.mini-obsidian/</code>，不会修改或删除原 <code>.obsidian/</code>。</p>
    <div id="migrate-manual" class="plugin-row">
      <div class="plugin-info"><input id="migrate-path-input" type="text" placeholder="输入任意 Obsidian 仓库路径，例如 /Users/you/Documents/Vault" style="width:100%;box-sizing:border-box;padding:6px 8px;background:var(--background-secondary);border:var(--border-width) solid var(--background-modifier-border-hover);color:var(--text-normal);border-radius:var(--radius-s);"></div>
      <div class="plugin-actions">
        <button id="btn-migrate-open">迁移并打开</button>
        <button id="btn-migrate-import">导入到当前仓库</button>
      </div>
    </div>
    <div id="migrate-status" class="settings-note">正在扫描本机 Obsidian 仓库…</div>
    <div id="migrate-list" class="plugin-list"></div>`;
  const statusEl = body.querySelector('#migrate-status');
  const listEl = body.querySelector('#migrate-list');
  const input = body.querySelector('#migrate-path-input');
  body.querySelector('#btn-migrate-open').addEventListener('click', () => input.value.trim() && runMigrateAction(input.value.trim(), 'in-place', statusEl));
  body.querySelector('#btn-migrate-import').addEventListener('click', () => input.value.trim() && runMigrateAction(input.value.trim(), 'import', statusEl));
  try {
    const res = await fetch('/api/obsidian-vaults').then(r => r.json());
    statusEl.textContent = `当前仓库：${res.currentVault || ''}。` + (res.vaults.length ? ` 检测到 ${res.vaults.length} 个 Obsidian 仓库：` : ' 未在 Obsidian 配置中找到仓库，可在上方手动填路径。');
    for (const v of res.vaults) {
      const row = document.createElement('div');
      row.className = 'plugin-row';
      row.innerHTML = `
        <div class="plugin-info">
          <div class="plugin-name">${esc(v.name)}
            ${v.hasGit ? '<span class="plugin-badge ok">git</span>' : ''}
            ${v.alreadyMigrated ? '<span class="plugin-badge ok">已迁移</span>' : ''}
          </div>
          <div class="plugin-meta">${esc(v.path)}</div>
          <div class="plugin-desc">${v.notes} 篇笔记 · ${v.plugins.length} 个插件（${v.enabledPlugins.length} 个启用）${v.theme ? ' · 主题 ' + v.theme : ''}</div>
        </div>
        <div class="plugin-actions">
          <button data-act="in-place">迁移并打开</button>
          <button data-act="import">导入到当前</button>
        </div>`;
      row.querySelector('[data-act="in-place"]').addEventListener('click', () => runMigrateAction(v.path, 'in-place', statusEl));
      row.querySelector('[data-act="import"]').addEventListener('click', () => runMigrateAction(v.path, 'import', statusEl));
      listEl.appendChild(row);
    }
  } catch (e) {
    statusEl.textContent = '扫描失败：' + e.message;
  }
}

async function initPlugins() {
  if (!window.PluginHost) return;
  await PluginHost.init({
    api,
    cache,
    files: () => files,
    activePath: () => activePath,
    openFile,
    refresh: refreshFiles,
    touch: p => { if (!files.some(f => f.path === p)) files.push({ path: p, mtime: Date.now() }); },
    getEditorValue: () => $('editor').value,
    setEditorValue: v => { $('editor').value = v; scheduleSave(); },
    vaultName: () => $('vault-name').textContent || 'vault',
    isDesktop: () => /Electron/i.test(navigator.userAgent) || !!window.moNode,
    nodeRequire: id => (window.moNode ? window.moNode.require(id) : undefined),
    renderMarkdown: (md) => renderMarkdown(md, renderCtx()),
    wireLinks: el => el.querySelectorAll('a.internal-link').forEach(a =>
      a.addEventListener('click', () => openFile(a.dataset.path, a.dataset.subpath || undefined))),
    openSettings,
    refreshCommands: () => {},
  });
}

$('btn-settings').addEventListener('click', () => openSettings());
$('settings-overlay').addEventListener('mousedown', e => { if (e.target === $('settings-overlay')) closeSettings(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('settings-overlay').classList.contains('hidden')) closeSettings(); });
$('btn-theme').addEventListener('click', () => {
  document.body.classList.toggle('theme-dark');
  document.body.classList.toggle('theme-light');
  debounceConfigSave();
});
$('search-input').addEventListener('input', runSearch);
$('switcher-input').addEventListener('input', updateSwitcher);
$('switcher-input').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); switchSel = (switchSel + 1) % Math.max(1, switchItems.length); updateSwitcherSel(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); switchSel = (switchSel - 1 + switchItems.length) % Math.max(1, switchItems.length); updateSwitcherSel(); }
  else if (e.key === 'Enter') chooseSwitcher(switchSel);
  else if (e.key === 'Escape') closeSwitcher();
});
function updateSwitcherSel() {
  $('switcher-results').querySelectorAll('.switch-item').forEach((el, i) => el.classList.toggle('selected', i === switchSel));
}
$('modal-overlay').addEventListener('click', e => { if (e.target === $('modal-overlay')) closeSwitcher(); });
window.addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === 'p') { e.preventDefault(); openSwitcher(); }
  else if (mod && e.key === 'n') { e.preventDefault(); newNote(); }
  else if (mod && e.key === 'g') { e.preventDefault(); toggleGraph(); }
  else if (mod && e.key === 'e') { e.preventDefault(); cycleMode(); }
  else if (mod && e.key === 's') { e.preventDefault(); flushSave(); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); showSearch(); }
});
window.addEventListener('beforeunload', () => { if (dirty && activePath) navigator.sendBeacon && fetch('/api/file?path=' + encodeURIComponent(activePath), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: $('editor').value }), keepalive: true }); });

// ---- external changes (SSE) ---------------------------------------------------------------
let sseTimer = null;
const sse = new EventSource('/api/events');
sse.onmessage = async () => {
  clearTimeout(sseTimer);
  sseTimer = setTimeout(async () => {
    const prevActive = activePath;
    const wasDirty = dirty;
    await refreshFiles();
    if (prevActive && files.some(f => f.path === prevActive)) {
      const data = await api.read(prevActive);
      const c = cache.getCache(prevActive);
      if (data && c && data.mtime > c.mtime + 50) {
        cache.updateFile(prevActive, data.content, data.mtime);
        if (!wasDirty && prevActive === activePath) { $('editor').value = data.content; renderPreview(); }
      }
    }
    cache.resolveAll();
    renderPanels();
    if (graphOpen && graph) graph.setData(cache.graphData());
  }, 400);
};

// ---- boot ---------------------------------------------------------------------------------
(async () => {
  config = await api.config();
  if (config.theme === 'light') { document.body.classList.remove('theme-dark'); document.body.classList.add('theme-light'); }
  await loadVault();
  $('vault-name').textContent = t('clone.vault-name');
  try { await initPlugins(); } catch (e) { console.error('[plugins] init failed', e); }
  const urlFile = new URLSearchParams(location.search).get('file');
  const baseName = p => p.split('/').pop().replace(/\.md$/i, '').toLowerCase();
  const fromUrl = urlFile && (files.find(f => f.path === urlFile)
    || files.find(f => baseName(f.path) === baseName(urlFile.replace(/^\/+/, ''))));
  const start = fromUrl ? fromUrl.path
    : config.lastOpenFile && files.some(f => f.path === config.lastOpenFile) ? config.lastOpenFile
    : (files.find(f => /从这里开始|start here/i.test(f.path)) || files[0])?.path;
  if (start) await openFile(start); else showEmpty();
})();