// plugins.js — community-plugin host: discovery, sandboxed loading, commands,
// ribbon/status items, a settings UI, and markdown post-processors.
// Plugins are Obsidian plugin bundles (main.js + manifest.json); they get a
// hand-written `obsidian` module (plugin-api.js) instead of the real one.
'use strict';

// exposed on window: app.js, markdown.js and plugins themselves look it up there
window.PluginHost = (() => {
  const state = {
    entries: [],              // [{id, dir, name, version, enabled, ...}]
    vaultPath: '',            // filesystem path of the active vault (from /api/plugins)
    plugins: new Map(),       // id -> {plugin, entry, module}
    commands: new Map(),      // id -> {id, name, pluginId, callback, hotkeys}
    errors: new Map(),        // id -> message
    postProcessors: [],       // [{pluginId, fn}]
    codeBlocks: new Map(),    // lang -> [{pluginId, fn}]
    settingTabs: new Map(),   // id -> tab
    styleEls: new Map(),      // id -> <style>
    deps: null,
    api: null,
  };

  // Obsidian commands expose callback / checkCallback / editorCallback variants;
  // only one of them is defined.
  function invokeCommand(cmd, checking = false) {
    if (!cmd) return false;
    const editor = { getValue: () => (state.deps && state.deps.getEditorValue ? state.deps.getEditorValue() : ''), setValue() {}, getCursor: () => ({ line: 0, ch: 0 }), replaceSelection() {}, focus() {} };
    if (checking) {
      if (cmd.checkCallback) return !!cmd.checkCallback(true);
      if (cmd.editorCheckCallback) return !!cmd.editorCheckCallback(true, editor);
      return true;
    }
    if (cmd.callback) return cmd.callback();
    if (cmd.checkCallback) return cmd.checkCallback(false);
    if (cmd.editorCallback) return cmd.editorCallback(editor);
    if (cmd.editorCheckCallback) return cmd.editorCheckCallback(false, editor);
    return false;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---- loading -----------------------------------------------------------
  async function fetchEntries() {
    const res = await fetch('/api/plugins');
    const data = await res.json();
    state.entries = data.plugins || [];
    state.vaultPath = data.vaultPath || '';
    return state.entries;
  }

  function makeContext() {
    const d = state.deps;
    return {
      api: d.api,
      cache: d.cache,
      files: d.files,
      activePath: d.activePath,
      openFile: d.openFile,
      refresh: d.refresh,
      touch: d.touch,
      getEditorValue: d.getEditorValue,
      setEditorValue: d.setEditorValue,
      vaultName: d.vaultName,
      isDesktop: d.isDesktop,
      nodeRequire: d.nodeRequire,
      renderMarkdown: d.renderMarkdown,
      wireLinks: d.wireLinks,
      openSettings: d.openSettings,
      pluginData: async id => {
        const r = await fetch('/api/plugin-data?id=' + encodeURIComponent(id));
        return r.ok ? r.json() : {};
      },
      pluginSaveData: async (id, data) => {
        await fetch('/api/plugin-data?id=' + encodeURIComponent(id), {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        return data;
      },
      addCommand: cmd => {
        state.commands.set(cmd.id, cmd);
        d.refreshCommands && d.refreshCommands();
      },
      removeCommand: id => { state.commands.delete(id); d.refreshCommands && d.refreshCommands(); },
      executeCommand: id => {
        const c = state.commands.get(id);
        if (c) { c.callback && c.callback(); return true; }
        return false;
      },
      findCommand: id => state.commands.get(id),
      addPostProcessor: (pluginId, fn, sortOrder) => {
        const handle = { pluginId, fn, sortOrder: sortOrder || 0, unregister() { state.postProcessors = state.postProcessors.filter(p => p !== rec); } };
        const rec = { pluginId, fn, handle };
        state.postProcessors.push(rec);
        return handle;
      },
      addCodeBlockProcessor: (pluginId, lang, fn) => {
        if (!state.codeBlocks.has(lang)) state.codeBlocks.set(lang, []);
        const rec = { pluginId, fn };
        state.codeBlocks.get(lang).push(rec);
        return { pluginId, lang, unregister() { state.codeBlocks.set(lang, (state.codeBlocks.get(lang) || []).filter(x => x !== rec)); } };
      },
      addSettingTab: (pluginId, tab) => state.settingTabs.set(pluginId, tab),
    };
  }

  // Every plugin gets its own CommonJS scope; `require` resolves the shim and,
  // on desktop, the allowlisted Node modules handed over by the preload bridge.
  function evaluate(entry, code) {
    const mod = { exports: {} };
    const requireFn = id => {
      if (id === 'obsidian') return state.api.obsidian;
      if (id === 'electron') {
        if (!state.deps.nodeRequire) throw new Error('electron 模块仅在桌面版可用');
        return state.deps.nodeRequire('electron');
      }
      const cm = window.MiniPluginsApi.cmModule(id);
      if (cm) return cm;
      if (state.deps.nodeRequire) return state.deps.nodeRequire(id);
      throw new Error(`插件 require('${id}') 需要 Node 环境（桌面版），浏览器版不支持`);
    };
    requireFn.resolve = id => id;
    const pluginDir = state.vaultPath ? state.vaultPath.replace(/\/$/, '') + '/' + entry.dir : '/' + entry.dir;
    const fn = new Function('module', 'exports', 'require', 'console', '__dirname', '__filename', code + '\n//# sourceURL=plugin://' + entry.id + '/main.js');
    fn(mod, mod.exports, requireFn, console, pluginDir, pluginDir + '/main.js');
    return mod.exports;
  }

  async function loadStyle(entry) {
    if (!entry.hasStyles) return;
    const res = await fetch(`/api/plugin-file?dir=${encodeURIComponent(entry.dir)}&file=styles.css`);
    if (!res.ok) return;
    const css = await res.text();
    if (state.styleEls.has(entry.id)) state.styleEls.get(entry.id).remove();
    const el = document.createElement('style');
    el.dataset.plugin = entry.id;
    el.textContent = css;
    document.head.appendChild(el);
    state.styleEls.set(entry.id, el);
  }

  async function loadOne(entry) {
    if (!entry.hasMain) throw new Error(entry.error || 'main.js 缺失');
    if (entry.isDesktopOnly && !state.deps.isDesktop()) throw new Error('该插件标记为仅桌面版（isDesktopOnly）');
    const res = await fetch(`/api/plugin-file?dir=${encodeURIComponent(entry.dir)}&file=main.js`);
    if (!res.ok) throw new Error('读取 main.js 失败: HTTP ' + res.status);
    const code = await res.text();
    await loadStyle(entry);

    const exportsObj = evaluate(entry, code);
    const Cls = exportsObj && (exportsObj.default || exportsObj.Plugin || (typeof exportsObj === 'function' ? exportsObj : null));
    if (typeof Cls !== 'function') throw new Error('main.js 没有导出 Plugin 类（既不是 default 也不是 module.exports）');

    const plugin = new Cls(state.api.app, entry);
    plugin.manifest = entry;
    state.api.app.plugins.plugins[entry.id] = plugin;
    state.api.app.plugins.manifests[entry.id] = entry;
    state.api.app.plugins.enabledPlugins[entry.id] = true;
    await plugin.load();                       // runs onload()
    state.plugins.set(entry.id, { plugin, entry, exports: exportsObj });
    return plugin;
  }

  async function unloadOne(id) {
    const rec = state.plugins.get(id);
    if (!rec) return;
    try { rec.plugin.unload(); } catch (e) { console.error('[plugin] unload ' + id, e); }
    state.plugins.delete(id);
    state.postProcessors = state.postProcessors.filter(p => p.pluginId !== id);
    for (const [lang, list] of state.codeBlocks) state.codeBlocks.set(lang, list.filter(p => p.pluginId !== id));
    state.settingTabs.delete(id);
    const style = state.styleEls.get(id);
    if (style) { style.remove(); state.styleEls.delete(id); }
    for (const [cmdId, cmd] of [...state.commands]) if (cmd.pluginId === id) state.commands.delete(cmdId);
    delete state.api.app.plugins.plugins[id];
    delete state.api.app.plugins.enabledPlugins[id];
    state.deps.refreshCommands && state.deps.refreshCommands();
  }

  async function loadAll() {
    await fetchEntries();
    state.errors.clear();
    for (const entry of state.entries) {
      if (!entry.enabled) continue;
      try {
        await loadOne(entry);
      } catch (e) {
        console.error('[plugin] 加载失败 ' + entry.id, e);
        state.errors.set(entry.id, (e && e.stack) ? e.message + '\n' + String(e.stack).split('\n').slice(0, 4).join('\n') : e.message);
      }
    }
    if (state.entries.some(e => e.enabled)) markPluginsLoaded();
  }

  function markPluginsLoaded() {
    const empty = document.getElementById('empty-state');
    if (empty && !empty.classList.contains('hidden') && !document.getElementById('empty-state').dataset.pluginHint) {
      document.getElementById('empty-state').dataset.pluginHint = '1';
    }
  }

  async function setEnabled(id, enabled) {
    const res = await fetch('/api/plugin-enabled', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, enabled }),
    });
    if (!res.ok) throw new Error('切换插件失败');
    const entry = state.entries.find(e => e.id === id);
    if (!entry) return;
    entry.enabled = enabled;
    if (enabled) {
      try { await loadOne(entry); state.errors.delete(id); }
      catch (e) { state.errors.set(id, e.message); throw e; }
    } else {
      await unloadOne(id);
      state.errors.delete(id);
    }
  }

  async function reload(id) {
    const entry = state.entries.find(e => e.id === id);
    if (!entry) return;
    await unloadOne(id);
    if (!entry.enabled) return;
    try { await loadOne(entry); state.errors.delete(id); }
    catch (e) { state.errors.set(id, e.message); }
  }

  // ---- markdown hooks ----------------------------------------------------
  function div(cls, parent) {
    const el = document.createElement('div');
    if (cls) el.className = cls;
    if (parent) parent.appendChild(el);
    return el;
  }

  function applyPostProcessors(el, ctx) {
    const sorted = [...state.postProcessors].sort((a, b) => (a.handle.sortOrder || 0) - (b.handle.sortOrder || 0));
    for (const { fn } of sorted) {
      try {
        if (fn.length >= 2) fn(el, ctx); else fn(el);
      } catch (e) { console.error('[plugin] post-processor', e); }
    }
  }
  function renderCodeBlock(lang, code, sourcePath) {
    const handlers = state.codeBlocks.get(lang) || state.codeBlocks.get(lang.toLowerCase());
    if (!handlers || !handlers.length) return null;
    const wrap = div('plugin-code-block');
    const el = div('plugin-code-body', wrap);
    // Obsidian's signature is processor(source, el, ctx)
    const ctx = {
      sourcePath: sourcePath || '',
      docId: 'mo-' + Math.random().toString(36).slice(2),
      frontmatter: null,
      addChild(c) { return c; },
      getSectionInfo() { return null; },
    };
    for (const h of handlers) {
      try { h.fn(code, el, ctx); } catch (e) { el.textContent = '插件渲染失败: ' + e.message; console.error('[plugin] code block ' + lang, e); }
    }
    return wrap;
  }

  // ---- settings UI -------------------------------------------------------
  function commandList() { return [...state.commands.values()]; }

  function renderCommunityTab(container) {
    container.innerHTML = `
      <h3 class="settings-h">社区插件</h3>
      <p class="settings-note">从 Obsidian 的插件目录（manifest.json + main.js）复制到 <code>.mini-obsidian/plugins/</code>，或用 <code>mo plugin add &lt;目录&gt;</code>。也可以用 <code>mo plugin add</code> 直接指向现有 <code>.obsidian/plugins</code>。</p>
      <div class="plugin-list"></div>
      <p class="settings-note">支持：命令、Ribbon 图标、设置面板、Notice/Modal、vault/metadataCache/workspace 常用 API、requestUrl、Markdown 后处理。<br>不支持：自定义视图布局、编辑器扩展（CodeMirror）、Electron 专属插件在浏览器版。</p>`;
    const list = container.querySelector('.plugin-list');
    if (!state.entries.length) {
      list.innerHTML = '<div class="side-empty">还没有安装插件</div>';
      return;
    }
    for (const entry of state.entries) {
      const row = document.createElement('div');
      row.className = 'plugin-row';
      const err = state.errors.get(entry.id);
      row.innerHTML = `
        <div class="plugin-info">
          <div class="plugin-name">${esc(entry.name)} <span class="plugin-ver">v${esc(entry.version)}</span>
            ${entry.isDesktopOnly ? '<span class="plugin-badge">仅桌面版</span>' : ''}
            ${err ? '<span class="plugin-badge err">加载失败</span>' : entry.enabled ? '<span class="plugin-badge ok">已启用</span>' : ''}</div>
          <div class="plugin-desc">${esc(entry.description || '')}</div>
          <div class="plugin-meta">${esc(entry.author || '未知作者')} · ${esc(entry.dir)}</div>
          ${err ? `<div class="plugin-err">${esc(err)}</div>` : ''}
        </div>
        <div class="plugin-actions"></div>`;
      const actions = row.querySelector('.plugin-actions');
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = !!entry.enabled;
      toggle.addEventListener('change', async () => {
        try { await setEnabled(entry.id, toggle.checked); }
        catch (e) { toggle.checked = !toggle.checked; }
        renderCommunityTab(container);
      });
      actions.appendChild(toggle);

      const reloadBtn = document.createElement('button');
      reloadBtn.textContent = '重载';
      reloadBtn.addEventListener('click', async () => { await reload(entry.id); renderCommunityTab(container); });
      actions.appendChild(reloadBtn);

      const settingsTab = state.settingTabs.get(entry.id);
      if (settingsTab) {
        const optBtn = document.createElement('button');
        optBtn.textContent = '选项';
        optBtn.addEventListener('click', () => renderPluginTab(container, entry, settingsTab));
        actions.appendChild(optBtn);
      }
      list.appendChild(row);
    }
  }

  function renderPluginTab(container, entry, tab) {
    container.innerHTML = '';
    const back = document.createElement('button');
    back.textContent = '← 返回插件列表';
    back.className = 'settings-back';
    back.addEventListener('click', () => renderCommunityTab(container));
    container.appendChild(back);
    const host = document.createElement('div');
    host.className = 'plugin-settings';
    container.appendChild(host);
    tab.containerEl = host;
    try { tab.display(); } catch (e) { host.textContent = '设置面板渲染失败: ' + e.message; }
  }

  function renderErrors(container) {
    container.innerHTML = '<h3 class="settings-h">插件状态</h3>';
    if (!state.errors.size) { container.innerHTML += '<div class="side-empty">所有已启用的插件加载正常</div>'; return; }
    for (const [id, msg] of state.errors) {
      const row = document.createElement('div');
      row.className = 'plugin-row';
      row.innerHTML = `<div class="plugin-info"><div class="plugin-name">${esc(id)}</div><div class="plugin-err">${esc(msg)}</div></div>`;
      container.appendChild(row);
    }
  }

  // ---- init --------------------------------------------------------------
  async function init(deps) {
    state.deps = deps;
    const built = window.MiniPluginsApi.build({
      api: deps.api,
      cache: deps.cache,
      files: deps.files,
      activePath: deps.activePath,
      openFile: deps.openFile,
      refresh: deps.refresh,
      touch: deps.touch,
      getEditorValue: deps.getEditorValue,
      setEditorValue: deps.setEditorValue,
      vaultName: deps.vaultName,
      vaultBasePath: () => state.vaultPath,
      isDesktop: deps.isDesktop,
      nodeRequire: deps.nodeRequire,
      renderMarkdown: deps.renderMarkdown,
      wireLinks: deps.wireLinks,
      openSettings: deps.openSettings,
      addCommand: c => { state.commands.set(c.id, c); deps.refreshCommands && deps.refreshCommands(); },
      removeCommand: id => { state.commands.delete(id); deps.refreshCommands && deps.refreshCommands(); },
      executeCommand: id => invokeCommand(state.commands.get(id)),
      findCommand: id => state.commands.get(id),
      addPostProcessor: (pluginId, fn, sortOrder) => {
        const handle = { pluginId, fn, sortOrder: sortOrder || 0, unregister() { state.postProcessors = state.postProcessors.filter(p => p !== rec); } };
        const rec = { pluginId, fn, handle };
        state.postProcessors.push(rec);
        return handle;
      },
      addCodeBlockProcessor: (pluginId, lang, fn) => {
        if (!state.codeBlocks.has(lang)) state.codeBlocks.set(lang, []);
        const rec = { pluginId, fn };
        state.codeBlocks.get(lang).push(rec);
        return { pluginId, lang, unregister() { state.codeBlocks.set(lang, (state.codeBlocks.get(lang) || []).filter(x => x !== rec)); } };
      },
      addSettingTab: (pluginId, tab) => state.settingTabs.set(pluginId, tab),
      pluginData: async id => {
        const r = await fetch('/api/plugin-data?id=' + encodeURIComponent(id));
        return r.ok ? r.json() : {};
      },
      pluginSaveData: async (id, data) => {
        await fetch('/api/plugin-data?id=' + encodeURIComponent(id), {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        return data;
      },
    });
    state.api = built;
    window.app = built.app;                          // Obsidian exposes a global `app`
    window.moment = window.moment || window.MiniPluginsApi.moment;
    await loadAll();
    if (built.app.workspace._markLayoutReady) built.app.workspace._markLayoutReady();
    return built;
  }

  return {
    init, loadAll, reload, setEnabled,
    commandList,
    runCommand: id => invokeCommand(state.commands.get(id)),
    searchCommands: q => {
      const ql = String(q || '').toLowerCase();
      return commandList().filter(c => {
        if (ql && !c.name.toLowerCase().includes(ql) && !c.id.toLowerCase().includes(ql)) return false;
        return invokeCommand(c, true);
      });
    },
    applyPostProcessors, renderCodeBlock,
    renderTab: (name, container) => {
      if (name === 'community-plugins') renderCommunityTab(container);
      else if (name === 'plugin-status') renderErrors(container);
    },
    get errors() { return state.errors; },
    get entries() { return state.entries; },
    get app() { return state.api && state.api.app; },
  };
})();
