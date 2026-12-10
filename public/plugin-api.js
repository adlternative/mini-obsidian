// plugin-api.js — a hand-written subset of Obsidian's `obsidian` module.
// Community plugins are plain JS bundles that `require("obsidian")`; plugins.js
// hands them this object instead. Everything here delegates to the app's own
// vault/cache/workspace state, so plugins see the same vault the UI shows.
'use strict';

(function () {
  const div = (cls, parent) => {
    const el = document.createElement('div');
    if (cls) el.className = cls;
    if (parent) parent.appendChild(el);
    return el;
  };


  // ---- Obsidian's DOM helpers -------------------------------------------
  // Obsidian extends the DOM prototypes (`el.empty()`, `el.createDiv()`, …) and
  // plugins use them everywhere, so they have to exist for anything to render.
  function createEl(tag, o, cb) {
    const el = document.createElement(tag);
    if (typeof o === 'string') o = { cls: o };
    o = o || {};
    if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(' ') : o.cls;
    if (o.text != null) el.textContent = String(o.text);
    if (o.attr) for (const [k, v] of Object.entries(o.attr)) if (v != null) el.setAttribute(k, v);
    for (const k of ['href', 'type', 'value', 'title', 'placeholder', 'src', 'id']) if (o[k] != null && k in el) el[k] = o[k];
    if (o.parent) o.parent.appendChild(el);
    if (cb) cb(el);
    return el;
  }
  function createFragment(cb) {
    const frag = document.createDocumentFragment();
    if (cb) cb(frag);
    return frag;
  }
  function createSvg(tag, o, cb) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (o && o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, v);
    if (o && o.cls) el.setAttribute('class', o.cls);
    if (o && o.parent) o.parent.appendChild(el);
    if (cb) cb(el);
    return el;
  }

  const nodeInsertedHandlers = new Map();

  function extendDom() {
    const E = Element.prototype;
    if (E.hasClass) return;                       // idempotent
    E.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); return this; };
    E.detach = function () { this.remove(); return this; };
    E.setText = function (t) { this.textContent = t == null ? '' : String(t); return this; };
    E.getText = function () { return this.textContent || ''; };
    E.appendText = function (t) { this.appendChild(document.createTextNode(String(t))); return this; };
    E.addClass = function (...c) { this.classList.add(...c.flat()); return this; };
    E.addClasses = E.addClass;
    E.removeClass = function (...c) { this.classList.remove(...c.flat()); return this; };
    E.removeClasses = E.removeClass;
    E.toggleClass = function (c, v) { this.classList.toggle(c, v); return this; };
    E.hasClass = function (c) { return this.classList.contains(c); };
    E.setAttr = function (k, v) { if (v === null || v === undefined) this.removeAttribute(k); else this.setAttribute(k, String(v)); return this; };
    E.setAttrs = function (o) { for (const [k, v] of Object.entries(o)) this.setAttr(k, v); return this; };
    E.getAttr = function (k) { return this.getAttribute(k); };
    E.setCssStyles = function (o) { Object.assign(this.style, o); return this; };
    E.setCssProps = function (o) { for (const [k, v] of Object.entries(o)) this.style.setProperty(k, v); return this; };
    E.show = function () { this.style.display = ''; return this; };
    E.hide = function () { this.style.display = 'none'; return this; };
    E.toggle = function (v) { this.style.display = v ? '' : 'none'; return this; };
    E.createEl = function (tag, o, cb) {
      return createEl(tag, Object.assign({ parent: this }, typeof o === 'string' ? { cls: o } : o), cb);
    };
    E.createDiv = function (o, cb) { return this.createEl('div', o, cb); };
    E.createSpan = function (o, cb) { return this.createEl('span', o, cb); };
    E.insertAfter = function (node) { this.parentNode.insertBefore(node, this.nextSibling); return this; };
    E.find = function (sel) { return this.querySelector(sel); };
    E.findAll = function (sel) { return [...this.querySelectorAll(sel)]; };
    E.isActiveElement = function () { return document.activeElement === this; };
    E.isShown = function () { return this.isConnected && (this.offsetParent !== null || this.getClientRects().length > 0); };
    // Obsidian's node-inserted hook (used by views that refresh when they become visible)
    E.onNodeInserted = function (cb) {
      const id = Symbol('nodeInserted');
      const check = () => { if (this.isConnected) { observer.disconnect(); setTimeout(cb, 0); } };
      const observer = new MutationObserver(check);
      observer.observe(document.body, { childList: true, subtree: true });
      check();
      nodeInsertedHandlers.set(id, { observer, cb });
      return id;
    };
    E.offNodeInserted = function (id) {
      const rec = nodeInsertedHandlers.get(id);
      if (rec) { rec.observer.disconnect(); nodeInsertedHandlers.delete(id); }
      return this;
    };
    E.onClickEvent = function (fn, opts) {
      this.addEventListener('click', fn, opts);
      return { off: () => this.removeEventListener('click', fn, opts), unload: () => this.removeEventListener('click', fn, opts) };
    };
  }

  function installGlobals() {
    extendDom();
    const def = (proto, name, value) => {
      if (!(name in proto)) Object.defineProperty(proto, name, { value, configurable: true, writable: true });
    };
    def(Array.prototype, 'first', function () { return this[0]; });
    def(Array.prototype, 'last', function () { return this[this.length - 1]; });
    def(Array.prototype, 'contains', function (x) { return this.includes(x); });
    def(Array.prototype, 'remove', function (x) { const i = this.indexOf(x); if (i !== -1) this.splice(i, 1); });
    def(Array.prototype, 'unique', function () { return [...new Set(this)]; });
    def(String.prototype, 'contains', function (x) { return this.includes(x); });
    if (!Math.clamp) Math.clamp = (v, min, max) => Math.min(Math.max(v, min), max);
    window.createEl = window.createEl || createEl;
    window.createDiv = window.createDiv || (o => createEl('div', o));
    window.createSpan = window.createSpan || (o => createEl('span', o));
    window.createFragment = window.createFragment || createFragment;
    window.createSvg = window.createSvg || createSvg;
    window.activeDocument = window.activeDocument || document;
    window.activeWindow = window.activeWindow || window;
    // legacy CodeMirror 5 / Prism globals Obsidian ships and plugins poke at
    window.CodeMirror = window.CodeMirror || {
      defineMode() {}, defineMIME() {}, getMode: () => ({ token: () => null }),
      modes: {}, registerHelper() {}, runMode: () => '',
    };
    window.Prism = window.Prism || {
      highlightElement() {}, highlight() { return ''; }, languages: { extend() {}, insertBefore() {} },
      hooks: { add() {} },
    };
  }


  // ---- CodeMirror / lezer module shims -----------------------------------
  // Obsidian resolves `@codemirror/*` for plugins; our editor is a textarea, so
  // these only need to exist (widgets/decorations render nothing). Unknown names
  // fall through to a proxy that hands back constructible stubs, so a plugin can
  // still load and use the parts of the API we do implement.
  function anyStub() {
    const base = function () { return {}; };
    base.prototype = {};
    base.fromClass = () => function () {};
    base.define = x => x;
    base.of = () => [];
    base.range = () => ({});
    base.none = [];
    return new Proxy(base, {
      get(t, k) {
        if (k in t) return t[k];
        if (k === Symbol.toPrimitive) return () => '';
        if (k === 'prototype') return t.prototype;
        return anyStub();
      },
      construct() { return {}; },
      apply() { return {}; },
    });
  }

  class CMWidgetType {
    eq() { return false; }
    toDOM() { return div('cm-widget'); }
    destroy() {}
    updateDOM() { return false; }
    ignoreEvent() { return true; }
  }

  class CMGutterMarker {
    eq() { return false; }
    toDOM() { return document.createTextNode(''); }
    destroy() {}
  }

  const CM_MODULES = {
    '@codemirror/view': {
      WidgetType: CMWidgetType,
      GutterMarker: CMGutterMarker,
      Decoration: Object.assign(anyStub(), {
        mark: () => ({ range: () => ({}) }), widget: () => ({ range: () => ({}) }),
        replace: () => ({ range: () => ({}) }), line: () => ({ range: () => ({}) }),
        none: [], set: of => of,
      }),
      ViewPlugin: Object.assign(function () {}, { fromClass: () => function () {}, define: x => x }),
      MatchDecorator: class { constructor() {} createDeco() { return []; } },
      EditorView: anyStub(),
      ViewUpdate: class {},
      showPanel: { compute: () => [] },
      gutter: () => [],
      hoverTooltip: () => [],
      keymap: { of: () => [] },
      drawSelection: () => [], highlightActiveLine: () => [], highlightSpecialChars: () => [],
      placeholder: () => [], lineNumbers: () => [],
    },
    '@codemirror/state': {
      EditorState: Object.assign(anyStub(), { create: () => ({ doc: { toString: () => '' }, field: () => null, update: () => ({}) }) }),
      StateField: Object.assign(function (spec) { return spec; }, { define: spec => spec }),
      StateEffect: Object.assign(function (v) { return { value: v }; }, { define: () => ({ of: v => ({ value: v }) }), appendConfig: { of: v => ({ value: v }) } }),
      RangeSet: { of: () => [], empty: [] },
      RangeSetBuilder: class { add() {} finish() { return []; } },
      Text: { of: () => ({ toString: () => '' }) },
      ChangeSet: { of: () => ({}) },
      Facet: Object.assign(function () { return { of: () => [] }; }, { define: () => ({ of: () => [] }) }),
      Compartment: class { of(v) { return v; } reconfigure() { return {}; } },
      Prec: { highest: x => x || 0, high: x => x || 0, default: x => x || 0, low: x => x || 0, lowest: x => x || 0 },
      RangeValue: Object.assign(class RangeValue {
        eq() { return false; }
        range(from, to) { return { from, to, value: this }; }
        lineAt() { return null; }
      }, { startSide: 1, endSide: 1 }),
      Range: class { constructor(from, to, value) { this.from = from; this.to = to; this.value = value; } },
      SelectionRange: class { constructor(from, to) { this.from = from; this.to = to; this.anchor = from; this.head = to; } },
    },
    '@codemirror/language': {
      syntaxTree: () => ({ iterate: () => {}, resolve: () => null, cursor: () => ({}) }),
      HighlightStyle: { define: x => x },
      LanguageSupport: class {}, StreamLanguage: { define: x => x }, Language: class {},
      indentUnit: { of: () => [] }, bracketMatching: () => [], foldGutter: () => [],
    },
    '@codemirror/commands': { defaultKeymap: [], history: () => [], historyKeymap: [] },
    '@codemirror/search': { search: () => [], highlightSelectionMatches: () => [] },
    '@codemirror/autocomplete': { autocompletion: () => [], completionKeymap: [] },
    '@codemirror/lint': { lintGutter: () => [], linter: () => [] },
    '@lezer/highlight': { tags: anyStub(), styleTags: x => x, Tag: class {} },
    '@lezer/common': { NodeProp: anyStub(), Tree: class {} },
    '@lezer/lr': { LRParser: class {} },
  };

  function cmModule(id) {
    if (!/^(@codemirror|@lezer)\//.test(id)) return undefined;
    if (!CM_MODULES[id]) CM_MODULES[id] = new Proxy({}, { get(t, k) { if (!(k in t)) t[k] = anyStub(); return t[k]; } });
    return CM_MODULES[id];
  }

  // ---- Events (Obsidian's on/off/trigger) ---------------------------------
  class Events {
    constructor() { this._evts = {}; }
    on(name, cb, ctx) {
      (this._evts[name] = this._evts[name] || []).push({ cb, ctx });
      return { name, cb, ctx };
    }
    off(name, cb) { this._evts[name] = (this._evts[name] || []).filter(e => e.cb !== cb); }
    offref(ref) { if (ref) this.off(ref.name, ref.cb); }
    trigger(name, ...args) {
      for (const e of (this._evts[name] || []).slice()) {
        try { e.cb.apply(e.ctx, args); } catch (err) { console.error('[plugin] handler for ' + name, err); }
      }
    }
    tryTrigger(name, ...args) { this.trigger(name, ...args); }
  }

  // ---- Component ---------------------------------------------------------
  class Component {
    constructor() { this._children = []; this._events = []; this._intervals = []; this._loaded = false; }
    load() {
      if (this._loaded) return;
      this._loaded = true;
      this.onload();
      for (const c of this._children) c.load();
    }
    onload() {}
    unload() {
      if (!this._loaded) return;
      this._loaded = false;
      for (const c of this._children) c.unload();
      for (const ref of this._events) ref.target && ref.target.offref && ref.target.offref(ref.event);
      for (const id of this._intervals) clearInterval(id);
      this._children = []; this._events = []; this._intervals = [];
      this.onunload();
    }
    onunload() {}
    addChild(c) { this._children.push(c); if (this._loaded) c.load(); return c; }
    removeChild(c) { c.unload(); this._children = this._children.filter(x => x !== c); return c; }
    registerEvent(event) { if (event) this._events.push({ target: event.target, event }); }
    registerDomEvent(el, type, cb, opts) {
      el.addEventListener(type, cb, opts);
      this._events.push({ target: { offref: () => el.removeEventListener(type, cb, opts) } });
    }
    registerInterval(id) { this._intervals.push(id); return id; }
    register(cb) { this._events.push({ target: { offref: () => cb() } }); }
  }

  // ---- files -------------------------------------------------------------
  class TAbstractFile {
    constructor(path) { this.path = path; this.name = path.split('/').pop(); this.parent = null; }
  }
  class TFile extends TAbstractFile {
    constructor(path, stat) {
      super(path);
      this.extension = (path.match(/\.([^./]+)$/) || [, ''])[1];
      this.basename = path.split('/').pop().replace(/\.[^.]+$/, '');
      this.stat = stat || { ctime: 0, mtime: 0, size: 0 };
      this.vault = null;
    }
  }
  class TFolder extends TAbstractFile {
    constructor(path) { super(path); this.children = []; }
  }
  const pathOf = f => (typeof f === 'string' ? f : f && f.path);

  const normalizePath = p => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '').replace(/\/$/, '');

  // ---- tiny icon set (plugins call setIcon with lucide names) -------------
  const ICONS = {
    'file-text': 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
    'pencil': 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z',
    'search': 'M21 21l-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
    'calendar': 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'settings': 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.18V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 7.26 19.7l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3 14.6H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6V4a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.82 1.18l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    'git-branch': 'M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
    'git-pull-request': 'M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM13 6h3a2 2 0 0 1 2 2v7M6 9v12',
    'git-commit': 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 12h6M15 12h6',
    'git-commit-horizontal': 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 12h6M15 12h6',
    'git-merge': 'M18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21V9a9 9 0 0 0 9 9',
    'refresh-cw': 'M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5',
    'rotate-ccw': 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5',
    'reset': 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5',
    'plus': 'M12 5v14M5 12h14',
    'plus-circle': 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 12h8M12 8v8',
    'minus': 'M5 12h14',
    'minus-circle': 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 12h8',
    'check': 'M20 6 9 17l-5-5',
    'x': 'M18 6 6 18M6 6l12 12',
    'undo': 'M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13',
    'trash': 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
    'upload': 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
    'download': 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
    'history': 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2',
    'chevron-down': 'm6 9 6 6 6-6',
    'chevron-right': 'm9 18 6-6-6-6',
    'right-triangle': 'm9 18 6-6-6-6',
    'copy': 'M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M16 4h2a2 2 0 0 1 2 2v4M21 14H11M14 11l-3 3 3 3',
    'arrow-up-right': 'M7 17 17 7M7 7h10v10',
    'sliders': 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
    'file': 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
    'file-x': 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9.5 12.5l5 5M14.5 12.5l-5 5',
    'folder': 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    'zap': 'M13 2 3 14h9l-1 8 10-12h-9l1-8z',
    'list': 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    'database': 'M12 8c4.97 0 9-1.34 9-3s-4.03-3-9-3-9 1.34-9 3 4.03 3 9 3zM21 12c0 1.66-4 3-9 3s-9-1.34-9-3M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5',
    'star': 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z',
    'circle': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  };
  const CUSTOM_ICONS = {};
  function setIcon(el, name) {
    const d = CUSTOM_ICONS[name] || ICONS[name] || ICONS.circle;
    el.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
    return el;
  }
  function addIcon(name, svg) { CUSTOM_ICONS[name] = svg; }

  // ---- moment (partial) ---------------------------------------------------
  // Enough for date-formatting plugins; not a full moment.js.
  function moment(input) {
    const d = input === undefined ? new Date() : input instanceof Date ? new Date(input) : new Date(input);
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const api = {
      _d: d,
      format(fmt = 'YYYY-MM-DD') {
        const map = {
          YYYY: d.getFullYear(), MM: pad(d.getMonth() + 1), M: d.getMonth() + 1, DD: pad(d.getDate()), D: d.getDate(),
          HH: pad(d.getHours()), H: d.getHours(), mm: pad(d.getMinutes()), m: d.getMinutes(),
          ss: pad(d.getSeconds()), s: d.getSeconds(), dddd: ['日', '一', '二', '三', '四', '五', '六'][d.getDay()],
        };
        return fmt.replace(/YYYY|MMMM|MMM|MM|M|DD|D|dddd|HH|H|mm|m|ss|s/g, k => map[k] !== undefined ? map[k] : k);
      },
      valueOf: () => d.getTime(), unix: () => Math.floor(d.getTime() / 1000),
      toDate: () => new Date(d), toISOString: () => d.toISOString(),
      add(n, unit) { const x = new Date(d); if (/day|d/i.test(unit)) x.setDate(x.getDate() + n); else if (/month|M/i.test(unit)) x.setMonth(x.getMonth() + n); else if (/year/i.test(unit)) x.setFullYear(x.getFullYear() + n); else if (/hour/i.test(unit)) x.setHours(x.getHours() + n); else x.setMinutes(x.getMinutes() + n); return moment(x); },
      subtract(n, unit) { return api.add(-n, unit); },
      startOf(unit) { const x = new Date(d); if (/day/i.test(unit)) x.setHours(0, 0, 0, 0); else if (/month/i.test(unit)) { x.setDate(1); x.setHours(0, 0, 0, 0); } else if (/year/i.test(unit)) { x.setMonth(0, 1); x.setHours(0, 0, 0, 0); } return moment(x); },
      isSame(other, unit) { return moment(other).startOf(unit).valueOf() === api.startOf(unit).valueOf(); },
      isBefore: other => d.getTime() < new Date(other).getTime(),
      isAfter: other => d.getTime() > new Date(other).getTime(),
      isValid: () => !Number.isNaN(d.getTime()),
      utc: () => api,
      local: () => api,
      locale: () => api,
      diff(other, unit = 'milliseconds') {
        const ms = d.getTime() - moment(other).valueOf();
        const div = { seconds: 1e3, second: 1e3, s: 1e3, minutes: 6e4, minute: 6e4, m: 6e4, hours: 36e5, hour: 36e5, h: 36e5, days: 864e5, day: 864e5, d: 864e5 }[unit] || 1;
        return Math.trunc(ms / div);
      },
      fromNow(noSuffix) {
        const sec = Math.round((Date.now() - d.getTime()) / 1000);
        const abs = Math.abs(sec);
        let text;
        if (abs < 45) text = '几秒';
        else if (abs < 2700) text = Math.round(abs / 60) + ' 分钟';
        else if (abs < 79200) text = Math.round(abs / 3600) + ' 小时';
        else if (abs < 2160000) text = Math.round(abs / 86400) + ' 天';
        else text = Math.round(abs / 2592000) + ' 个月';
        if (noSuffix) return text;
        return sec >= 0 ? text + '前' : text + '后';
      },
      get: unit => ({ date: d.getDate(), month: d.getMonth(), year: d.getFullYear() }[unit]),
    };
    return api;
  }
  moment.duration = function (spec) {
    const m = String(spec || '').match(/^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?$/i);
    const days = m ? (+(m[1] || 0) * 365 + +(m[2] || 0) * 30 + +(m[3] || 0) * 7 + +(m[4] || 0)) : NaN;
    return { isValid: () => !Number.isNaN(days) && days > 0, asDays: () => days };
  };

  // ---- the module --------------------------------------------------------
  // ctx: { api, cache, files, openFile, vaultName, saveConfig, isDesktop, nodeRequire }
  function build(ctx) {
    const app = {
      vault: null, workspace: null, metadataCache: null, commands: null, setting: null, plugins: null, lastEvent: null,
    };

    // ---- Vault ----
    class Vault extends Events {
      constructor() { super(); this.adapter = new FileSystemAdapter(); this.configDir = '.mini-obsidian'; }
      getName() { return ctx.vaultName ? ctx.vaultName() : 'vault'; }
      getRoot() { return new TFolder('/'); }
      getFiles() { return ctx.files().map(f => this._tfile(f.path, f.mtime, f.size)); }
      getAllLoadedFiles() { return this.getFiles(); }
      getMarkdownFiles() { return this.getFiles().filter(f => /\.md$/i.test(f.path)); }
      _tfile(path, mtime, size) { const f = new TFile(path, { ctime: mtime || 0, mtime: mtime || 0, size: size || 0 }); f.vault = this; return f; }
      getFileByPath(p) { const f = this.getAbstractFileByPath(p); return f instanceof TFile ? f : null; }
      getFolderByPath(p) { const f = this.getAbstractFileByPath(p); return f instanceof TFolder ? f : null; }
      getAbstractFileByPath(p) {
        const rel = normalizePath(p);
        if (ctx.files().some(f => f.path === rel)) return this._tfile(rel);
        const prefix = rel ? rel + '/' : '';
        if (ctx.files().some(f => f.path.startsWith(prefix))) return new TFolder(rel);
        return null;
      }
      async read(f) { const r = await ctx.api.read(pathOf(f)); if (!r) throw new Error('file not found: ' + pathOf(f)); return r.content; }
      async cachedRead(f) { const c = ctx.cache.getCache(pathOf(f)); return c ? c.content : this.read(f); }
      async readBinary(f) { return new TextEncoder().encode(await this.read(f)).buffer; }
      async create(p, data) { const rel = normalizePath(p); await ctx.api.write(rel, data); ctx.refresh && ctx.refresh(); this.trigger('create', this._tfile(rel)); return this._tfile(rel); }
      async createBinary(p, data) { return this.create(p, new TextDecoder().decode(data)); }
      async createFolder(p) { const rel = normalizePath(p); await ctx.api.write(rel + '/.gitkeep', ''); ctx.refresh && ctx.refresh(); return new TFolder(rel); }
      async modify(f, data) { const rel = pathOf(f); await ctx.api.write(rel, data); ctx.touch && ctx.touch(rel); this.trigger('modify', this._tfile(rel)); }
      async modifyBinary(f, data) { return this.modify(f, new TextDecoder().decode(data)); }
      async append(f, data) { const before = await this.read(f); await this.modify(f, before + data); }
      async process(f, fn) { await this.modify(f, fn(await this.read(f))); }
      async delete(f) { const rel = pathOf(f); await ctx.api.del(rel); this.trigger('delete', this._tfile(rel)); }
      async trash(f) { return this.delete(f); }
      async rename(f, newPath) {
        const from = pathOf(f), to = normalizePath(newPath);
        const res = await ctx.api.rename(from, to);
        if (res && res.error) throw new Error(res.error);
        this.trigger('rename', this._tfile(to), from);
        return this._tfile(to);
      }
      getResourcePath(f) { return '/api/file?path=' + encodeURIComponent(pathOf(f)); }
    }

    class FileSystemAdapter {
      constructor() { this.basePath = ctx.vaultBasePath ? ctx.vaultBasePath() : ''; }
      async exists(p) { return ctx.files().some(f => f.path === normalizePath(p)); }
      async read(p) { const r = await ctx.api.read(normalizePath(p)); return r ? r.content : null; }
      async readBinary(p) { const t = await this.read(p); return t == null ? null : new TextEncoder().encode(t).buffer; }
      async write(p, data) { await ctx.api.write(normalizePath(p), data); }
      async writeBinary(p, data) { await this.write(p, new TextDecoder().decode(data)); }
      async append(p, data) { const cur = (await this.read(p)) || ''; await this.write(p, cur + data); }
      async remove(p) { await ctx.api.del(normalizePath(p)); }
      async rmdir() {}
      async mkdir() {}
      async list(p) {
        const rel = normalizePath(p);
        const prefix = rel ? rel + '/' : '';
        const out = { files: [], folders: [] };
        for (const f of ctx.files()) {
          if (!f.path.startsWith(prefix)) continue;
          const rest = f.path.slice(prefix.length);
          if (rest.includes('/')) { const folder = rest.split('/')[0]; if (!out.folders.includes(folder)) out.folders.push(folder); }
          else out.files.push(rest);
        }
        return out;
      }
      async stat(p) { const f = ctx.files().find(x => x.path === normalizePath(p)); return f ? { mtime: f.mtime, size: f.size, type: 'file' } : null; }
      getBasePath() { return ctx.vaultBasePath ? ctx.vaultBasePath() : ''; }
      getName() { return ctx.vaultName ? ctx.vaultName() : 'vault'; }
      on() {}
    }

    // ---- MetadataCache ----
    class MetadataCache extends Events {
      getFileCache(f) { const c = ctx.cache.getCache(pathOf(f)); return c ? c.meta : null; }
      getCache(p) { return this.getFileCache(p); }
      getFirstLinkpathDest(linkpath, sourcePath) { return ctx.cache.getFirstLinkpathDest(linkpath, sourcePath || ''); }
      get resolvedLinks() { return ctx.cache.resolvedLinks; }
      get unresolvedLinks() { return ctx.cache.unresolvedLinks; }
      isUserIgnored() { return false; }
    }

    // ---- Workspace / views ----
    const registeredViews = new Map();   // type -> factory
    const leaves = new Map();            // type -> WorkspaceLeaf

    class WorkspaceLeaf extends Component {
      constructor(workspace, type = 'tab') {
        super();
        this.app = app;
        this.workspace = workspace;
        this.view = null;
        this.type = type;
        this._state = null;
        this.containerEl = div('workspace-leaf plugin-leaf');
        this.containerEl.style.cssText = 'display:flex;flex-direction:column;min-height:120px;border-top:1px solid var(--background-modifier-border);';
        this.viewContainerEl = div('view-content', this.containerEl);
      }
      async setViewState(state) {
        const prev = this.view;
        this._state = state;
        const factory = registeredViews.get(state.type);
        if (!factory) throw new Error('未注册的视图类型: ' + state.type + '（插件可能没有调用 registerView）');
        if (prev) prev.onunload && prev.onunload();
        const view = factory(this);
        this.view = view;
        // mount the view's own containerEl (it holds contentEl) instead of replacing it
        this.viewContainerEl.innerHTML = '';
        this.viewContainerEl.appendChild(view.containerEl);
        if (view.onOpen) await view.onOpen();
        if (view.onload) view.load();
        this.containerEl.style.display = '';
        return view;
      }
      getViewState() { return this._state; }
      async setEphemeralState(s) { this._eph = s; }
      getEphemeralState() { return this._eph || {}; }
      detach() { this.containerEl.remove(); this.view = null; }
      open() { return this.setViewState(this._state); }
      getRoot() { return this.containerEl; }
      getDisplayText() { return this.view && this.view.getDisplayText ? this.view.getDisplayText() : 'plugin'; }
      async revealLeaf() { this.containerEl.scrollIntoView({ block: 'nearest' }); }
    }

    class View extends Component {
      constructor(leaf) {
        super();
        this.leaf = leaf;
        this.app = app;
        this.containerEl = div('view-content');
        this.contentEl = div('', this.containerEl);
      }
      getViewType() { return 'empty'; }
      getDisplayText() { return ''; }
      getIcon() { return 'circle'; }
      onOpen() {}
      onClose() {}
    }
    class ItemView extends View {}
    class FileView extends View {
      constructor(leaf) { super(leaf); this.file = null; }
      async onLoadFile() {}
      async onUnloadFile() {}
    }
    class MarkdownView extends FileView {
      constructor(leaf) {
        super(leaf);
        this.editor = { getValue: () => (ctx.getEditorValue ? ctx.getEditorValue() : ''), setValue: v => ctx.setEditorValue && ctx.setEditorValue(v), focus() {}, getCursor: () => ({ line: 0, ch: 0 }) };
      }
      getMode() { return 'source'; }
      getViewType() { return 'markdown'; }
    }
    class TextFileView extends FileView {
      constructor(leaf) { super(leaf); this.data = ''; this.requestSave = () => {}; }
      getViewType() { return 'text'; }
      setViewData(d) { this.data = d; }
      getViewData() { return this.data; }
    }

    class Workspace extends Events {
      constructor() {
        super();
        this.activeLeaf = null;
        this.leftSplit = { collapse() {}, expand() {}, collapsed: false };
        this.rightSplit = { collapse() {}, expand() {}, collapsed: false };
        this.layoutReady = false;
        this._layoutCallbacks = [];
      }
      _markLayoutReady() {
        this.layoutReady = true;
        for (const cb of this._layoutCallbacks.splice(0)) { try { cb(); } catch (e) { console.error('[plugin] onLayoutReady', e); } }
      }
      getActiveFile() {
        const p = ctx.activePath();
        return p ? new TFile(p) : null;
      }
      getActiveViewOfType(cls) {
        if (!cls) return null;
        const p = ctx.activePath();
        return cls === MarkdownView && p ? new MarkdownView(this.activeLeaf) : null;
      }
      getLeavesOfType(type) {
        if (!leaves.has(type)) return [];
        return [leaves.get(type)];
      }
      getLeaf(type) {
        const leaf = new WorkspaceLeaf(this, type === 'split' || type === 'window' ? 'tab' : type);
        const host = document.getElementById('right-sidebar');
        if (host) host.appendChild(leaf.containerEl);
        return leaf;
      }
      getRightLeaf() {
        document.getElementById('right-sidebar').classList.remove('hidden');
        return this.getLeaf('tab');
      }
      getLeftLeaf() { return this.getLeaf('tab'); }
      iterateAllLeaves(cb) { for (const leaf of leaves.values()) cb(leaf); }
      onLayoutReady(cb) { if (this.layoutReady) cb(); else this._layoutCallbacks.push(cb); }
      revealLeaf() {}
      setActiveLeaf() {}
      triggerLayoutChange() {}
      updateOptions() {}
      requestSaveLayout() {}
      getActiveLeaf() { return this.activeLeaf; }
      createLeafBySplit() { return this.getLeaf('tab'); }
      getUnpinnedLeaf() { return this.getLeaf('tab'); }
      async openLinkText(linktext, sourcePath, newLeaf) {
        const dest = app.metadataCache.getFirstLinkpathDest(parseLinktext(linktext).path, sourcePath || '');
        if (dest) await ctx.openFile(dest, parseLinktext(linktext).subpath);
        else if (!newLeaf) await ctx.openFile(normalizePath(parseLinktext(linktext).path) + '.md');
      }
      registerHoverLinkSource() {}
      unregisterHoverLinkSource() {}
      get containerEl() { return document.getElementById('main'); }
    }

    class Plugin extends Component {
      constructor(pluginApp, manifest) {
        super();
        this.app = pluginApp || app;
        this.manifest = manifest;
        this._commands = [];
        this._ribbon = [];
        this._status = [];
        this._settingsTabs = [];
      }
      async loadData() { return ctx.pluginData(this.manifest.id); }
      async saveData(data) { return ctx.pluginSaveData(this.manifest.id, data); }
      addCommand(command) {
        this._commands.push(command);
        ctx.addCommand(Object.assign({ pluginId: this.manifest.id }, command));
        return command;
      }
      removeCommand(id) { ctx.removeCommand(id); }
      addRibbonIcon(icon, title, callback) {
        const btn = document.createElement('button');
        btn.title = title;
        setIcon(btn, icon);
        btn.addEventListener('click', ev => { try { callback(ev); } catch (e) { console.error('[plugin] ribbon', e); } });
        document.getElementById('ribbon').insertBefore(btn, document.getElementById('ribbon').querySelector('.spacer'));
        this._ribbon.push(btn);
        return btn;
      }
      addStatusBarItem() {
        const el = document.createElement('span');
        el.className = 'plugin-status';
        document.getElementById('note-status').appendChild(el);
        this._status.push(el);
        return el;
      }
      registerView(type, factory) {
        registeredViews.set(type, viewLeaf => {
          const view = factory(viewLeaf);
          leaves.set(type, viewLeaf);
          view.addChild(new Component());
          return view;
        });
      }
      registerExtensions() {}
      registerMarkdownPostProcessor(fn, sortOrder) {
        return ctx.addPostProcessor(this.manifest.id, fn, sortOrder);
      }
      registerMarkdownCodeBlockProcessor(lang, fn) {
        return ctx.addCodeBlockProcessor(this.manifest.id, lang, fn);
      }
      registerEditorExtension() {}
      registerHoverLinkSource() {}
      async load() {
        await this.onload();
      }
      unload() {
        for (const btn of this._ribbon) btn.remove();
        for (const el of this._status) el.remove();
        for (const cmd of this._commands) ctx.removeCommand(cmd.id);
        try { this.onunload(); } catch (e) { console.error('[plugin] onunload', e); }
        super.unload();
      }
      addSettingTab(tab) { this._settingsTabs.push(tab); ctx.addSettingTab(this.manifest.id, tab); }
    }

    class PluginSettingTab {
      constructor(pluginApp, plugin) {
        this.app = pluginApp;
        this.plugin = plugin;
        this.containerEl = div('plugin-settings');
      }
      update() { this.display(); }
      display() {
        if (typeof this.getSettingDefinitions !== 'function') return;
        const defs = this.getSettingDefinitions();
        this.containerEl.empty();
        const renderItems = (items, host) => {
          for (const item of items || []) {
            if (item.visible && !item.visible()) continue;
            if (item.type === 'page') {
              const sec = div('setting-page-section', host);
              new Setting(sec).setName(item.name || '').setDesc(item.desc || '').setHeading();
              renderItems(item.items, sec);
              continue;
            }
            if (item.type === 'group') {
              if (item.heading) new Setting(host).setName(item.heading).setHeading();
              renderItems(item.items, host);
              continue;
            }
            const s = new Setting(host);
            if (item.name) s.setName(item.name);
            if (item.desc) s.setDesc(item.desc);
            if (item.render) { item.render(s); continue; }
            const ctrl = item.control;
            if (!ctrl) continue;
            const cur = this.getControlValue ? this.getControlValue(ctrl.key) : undefined;
            const setVal = v => this.setControlValue && this.setControlValue(ctrl.key, v);
            const dis = ctrl.disabled ? ctrl.disabled() : false;
            if (ctrl.type === 'toggle') s.addToggle(t => t.setValue(!!cur).setDisabled(dis).onChange(setVal));
            else if (ctrl.type === 'dropdown') s.addDropdown(d => d.addOptions(ctrl.options || {}).setValue(cur ?? '').onChange(setVal));
            else if (ctrl.type === 'textarea') s.addTextArea(t => t.setValue(cur ?? '').setPlaceholder(ctrl.placeholder || '').onChange(setVal));
            else if (ctrl.type === 'number') {
              s.addText(t => {
                t.inputEl.type = 'number';
                if (ctrl.min !== undefined) t.inputEl.min = String(ctrl.min);
                if (ctrl.step !== undefined) t.inputEl.step = String(ctrl.step);
                t.setValue(cur ?? '').setDisabled(dis).onChange(v => { const n = Number(v); if (!Number.isNaN(n)) setVal(n); });
              });
            } else s.addText(t => t.setValue(cur ?? '').setPlaceholder(ctrl.placeholder || '').setDisabled(dis).onChange(setVal));
          }
        };
        renderItems(defs, this.containerEl);
      }
      hide() {}
    }

    class SettingPage {
      constructor() { this.containerEl = div('setting-page'); this.title = ''; }
      display() {}
      hide() {}
    }

    class SecretComponent {
      constructor(pluginApp, containerEl) {
        this.app = pluginApp;
        this.inputEl = document.createElement('input');
        this.inputEl.type = 'password';
        this.inputEl.placeholder = 'Secret key…';
        (containerEl || document.body).appendChild(this.inputEl);
      }
      setValue(v) { this.inputEl.value = v || ''; return this; }
      onChange(fn) { this.inputEl.addEventListener('input', () => fn(this.inputEl.value)); return this; }
    }

    // ---- UI widgets --------------------------------------------------------
    let noticeHost = null;
    class Notice {
      constructor(message, timeout) {
        noticeHost = noticeHost || div('notice-container');
        if (!noticeHost.isConnected) document.body.appendChild(noticeHost);
        this.el = div('notice', noticeHost);
        this.el.textContent = String(message);
        this.hideTimer = setTimeout(() => this.hide(), timeout || 4000);
      }
      setMessage(m) { this.el.textContent = String(m); return this; }
      hide() { clearTimeout(this.hideTimer); this.el.classList.add('notice-hide'); setTimeout(() => this.el.remove(), 300); }
    }

    class Modal {
      constructor(pluginApp) {
        this.app = pluginApp || app;
        this.scope = { register() {}, unregister() {} };
        this.modalEl = div('modal plugin-modal');
        this.contentEl = div('modal-content', this.modalEl);
        this.titleEl = div('modal-title', this.modalEl);
        this.overlay = div('modal-overlay-host');
        this.overlay.appendChild(this.modalEl);
        this.overlay.addEventListener('mousedown', e => { if (e.target === this.overlay) this.close(); });
      }
      open() {
        document.body.appendChild(this.overlay);
        this.onOpen && this.onOpen();
      }
      close() {
        this.onClose && this.onClose();
        this.overlay.remove();
      }
      onOpen() {}
      onClose() {}
    }

    class SuggestModal extends Modal {
      constructor(pluginApp) {
        super(pluginApp);
        this.containerEl = this.overlay;
        this.modalEl.classList.add('prompt');
        this.modalEl.style.padding = '0';
        const inputWrap = div('prompt-input-container', this.modalEl);
        this.inputEl = document.createElement('input');
        this.inputEl.type = 'text';
        this.inputEl.className = 'prompt-input';
        this.inputEl.style.cssText = 'width:100%;height:40px;padding:0 16px;border:none;border-bottom:1px solid var(--background-modifier-border);background:transparent;color:var(--text-normal);font-size:var(--font-ui-medium);outline:none;box-sizing:border-box;';
        inputWrap.appendChild(this.inputEl);
        this.resultContainerEl = div('prompt-results', this.modalEl);
        this.resultContainerEl.style.cssText = 'max-height:50vh;overflow-y:auto;padding:6px;';
        this._items = [];
        this._sel = 0;
        this.inputEl.addEventListener('input', () => this._refresh());
        this.inputEl.addEventListener('keydown', e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); this._sel = (this._sel + 1) % Math.max(1, this._items.length); this._highlight(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); this._sel = (this._sel - 1 + this._items.length) % Math.max(1, this._items.length); this._highlight(); }
          else if (e.key === 'Enter') { e.preventDefault(); this._pick(this._sel, e); }
          else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
        });
      }
      setPlaceholder(p) { this.inputEl.placeholder = p || ''; return this; }
      setInstructions() { return this; }
      getSuggestions() { return []; }
      renderSuggestion(item, el) { el.setText(String(item)); }
      onChooseSuggestion() {}
      open() {
        super.open();
        this._refresh();
        setTimeout(() => this.inputEl.focus(), 0);
      }
      async _refresh() {
        const res = await this.getSuggestions(this.inputEl.value);
        this._items = Array.isArray(res) ? res : [];
        this._sel = 0;
        this.resultContainerEl.empty();
        this._items.forEach((item, i) => {
          const el = div('suggestion-item' + (i === 0 ? ' is-selected' : ''), this.resultContainerEl);
          el.style.cssText = 'padding:6px 10px;border-radius:var(--radius-s);cursor:pointer;font-size:var(--font-ui-small);color:var(--text-normal);';
          this.renderSuggestion(item, el);
          el.addEventListener('mouseenter', () => { this._sel = i; this._highlight(); });
          el.addEventListener('mousedown', e => { e.preventDefault(); this._pick(i, e); });
        });
        this._highlight();
      }
      _highlight() {
        [...this.resultContainerEl.children].forEach((el, i) => {
          el.classList.toggle('is-selected', i === this._sel);
          el.style.background = i === this._sel ? 'var(--background-modifier-hover)' : '';
        });
      }
      _pick(i, evt) {
        const item = this._items[i];
        if (item === undefined) return;
        this.close();
        this.onChooseSuggestion(item, evt);
      }
    }

    class FuzzySuggestModal extends SuggestModal {
      getItems() { return []; }
      getItemText(item) { return String(item); }
      onChooseItem() {}
      getSuggestions(query) {
        const q = String(query || '').toLowerCase();
        const items = this.getItems();
        const matched = q ? items.filter(it => this.getItemText(it).toLowerCase().includes(q)) : items;
        return matched.slice(0, 50).map(item => ({ item, match: { score: 0, matches: [] } }));
      }
      renderSuggestion(match, el) { el.setText(this.getItemText(match.item)); }
      onChooseSuggestion(match, evt) { this.onChooseItem(match.item, evt); }
    }

    class Setting {
      constructor(containerEl) {
        this.settingEl = div('setting-item', containerEl || document.body);
        this.infoEl = div('setting-item-info', this.settingEl);
        this.nameEl = div('setting-item-name', this.infoEl);
        this.descEl = div('setting-item-description', this.infoEl);
        this.controlEl = div('setting-item-control', this.settingEl);
      }
      setName(n) { this.nameEl.textContent = n; return this; }
      setDesc(d) { this.descEl.textContent = d; return this; }
      setHeading() { this.settingEl.classList.add('setting-item-heading'); return this; }
      setClass(c) { this.settingEl.classList.add(...String(c).split(' ')); return this; }
      setDisabled(v) { this.settingEl.toggleAttribute('disabled', !!v); return this; }
      addText(cb) {
        const input = document.createElement('input');
        input.type = 'text';
        this.controlEl.appendChild(input);
        let handler = () => {};
        const c = {
          inputEl: input,
          setValue(v) { input.value = v == null ? '' : v; return c; },
          getValue() { return input.value; },
          setPlaceholder(p) { input.placeholder = p; return c; },
          setDisabled(v) { input.disabled = !!v; return c; },
          onChange(fn) { handler = fn; input.addEventListener('input', () => fn(input.value)); return c; },
          onChanged() { handler(input.value); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addTextArea(cb) {
        const input = document.createElement('textarea');
        this.controlEl.appendChild(input);
        let handler = () => {};
        const c = {
          inputEl: input,
          setValue(v) { input.value = v == null ? '' : v; return c; },
          getValue() { return input.value; },
          setPlaceholder(p) { input.placeholder = p; return c; },
          onChange(fn) { handler = fn; input.addEventListener('input', () => fn(input.value)); return c; },
          onChanged() { handler(input.value); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addToggle(cb) {
        const input = document.createElement('input');
        input.type = 'checkbox';
        this.controlEl.appendChild(input);
        const c = {
          toggleEl: input,
          setValue(v) { input.checked = !!v; return c; },
          getValue() { return input.checked; },
          setDisabled(v) { input.disabled = !!v; return c; },
          onChange(fn) { input.addEventListener('change', () => fn(input.checked)); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addDropdown(cb) {
        const sel = document.createElement('select');
        this.controlEl.appendChild(sel);
        const c = {
          selectEl: sel,
          addOption(v, label) { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); return c; },
          addOptions(obj) { for (const [v, label] of Object.entries(obj)) c.addOption(v, label); return c; },
          setValue(v) { sel.value = v; return c; },
          getValue() { return sel.value; },
          onChange(fn) { sel.addEventListener('change', () => fn(sel.value)); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addSlider(cb) {
        const input = document.createElement('input');
        input.type = 'range';
        this.controlEl.appendChild(input);
        const c = {
          sliderEl: input,
          setLimits(min, max, step) { input.min = min; input.max = max; input.step = step || 1; return c; },
          setValue(v) { input.value = v; return c; },
          getValue() { return Number(input.value); },
          setDynamicTooltip() { return c; },
          onChange(fn) { input.addEventListener('input', () => fn(Number(input.value))); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addButton(cb) {
        const btn = document.createElement('button');
        btn.className = 'mod-cta';
        this.controlEl.appendChild(btn);
        const c = {
          buttonEl: btn,
          setButtonText(t) { btn.textContent = t; return c; },
          setIcon(n) { setIcon(btn, n); return c; },
          setTooltip(t) { btn.title = t; return c; },
          setCta() { return c; },
          setWarning() { return c; },
          setDisabled(v) { btn.disabled = !!v; return c; },
          onClick(fn) { btn.addEventListener('click', fn); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addExtraButton(cb) {
        const btn = document.createElement('button');
        this.controlEl.appendChild(btn);
        const c = {
          extraSettingsEl: btn,
          setIcon(n) { setIcon(btn, n); return c; },
          setTooltip(t) { btn.title = t; return c; },
          setDisabled(v) { btn.disabled = !!v; return c; },
          onClick(fn) { btn.addEventListener('click', fn); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addMomentFormat(cb) {
        const input = document.createElement('input');
        input.type = 'text';
        this.controlEl.appendChild(input);
        const c = {
          inputEl: input,
          setDefaultFormat() { return c; },
          setSampleEl() { return c; },
          setValue(v) { input.value = v == null ? '' : v; return c; },
          getValue() { return input.value; },
          setPlaceholder(p) { input.placeholder = p; return c; },
          onChange(fn) { input.addEventListener('input', () => fn(input.value)); return c; },
          then(fn) { fn(c); return c; },
        };
        if (cb) cb(c);
        return this;
      }
      addComponent(cb) {
        if (cb) cb(this.controlEl);
        return this;
      }
    }


    // ---- more UI pieces plugins construct directly -------------------------
    class MarkdownRenderChild extends Component {
      constructor(containerEl) { super(); this.containerEl = containerEl || div('markdown-render-child'); }
      onload() {}
      onunload() {}
    }

    class MenuItem {
      constructor() { this.callback = () => {}; this.title = ''; }
      setTitle(t) { this.title = t; return this; }
      setIcon() { return this; }
      setSection() { return this; }
      setChecked(v) { this.checked = v; return this; }
      setDisabled(v) { this.disabled = v; return this; }
      setIsLabel(v) { this.isLabel = v; return this; }
      onChange(cb) { this.callback = cb; return this; }
      onClick(cb) { this.callback = cb; return this; }
    }

    class Menu {
      constructor() { this.items = []; }
      addItem(cb) { const item = new MenuItem(); this.items.push(item); if (cb) cb(item); return this; }
      addSeparator() { this.items.push(null); return this; }
      showAtMouseEvent(ev) {
        this.close();
        const menu = div('plugin-menu');
        menu.style.cssText = 'position:fixed;z-index:95;background:var(--background-secondary);border:1px solid var(--background-modifier-border-hover);border-radius:var(--radius-m);padding:4px;min-width:160px;box-shadow:var(--shadow-s);';
        for (const item of this.items) {
          if (!item) { menu.appendChild(div('', { cls: 'plugin-menu-sep' })); continue; }
          const el = div('plugin-menu-item', menu);
          el.textContent = item.title;
          el.style.cssText = 'padding:5px 10px;border-radius:var(--radius-s);cursor:pointer;font-size:var(--font-ui-small);';
          if (item.disabled) { el.style.opacity = '.5'; el.style.pointerEvents = 'none'; }
          el.addEventListener('mouseenter', () => el.style.background = 'var(--background-modifier-hover)');
          el.addEventListener('mouseleave', () => el.style.background = '');
          el.addEventListener('click', () => { this.close(); item.callback(); });
        }
        const x = (ev && (ev.clientX || ev.pageX)) || 20;
        const y = (ev && (ev.clientY || ev.pageY)) || 20;
        menu.style.left = Math.min(x, window.innerWidth - 200) + 'px';
        menu.style.top = Math.min(y, window.innerHeight - 40) + 'px';
        document.body.appendChild(menu);
        this._el = menu;
        const closer = e => { if (!menu.contains(e.target)) { this.close(); document.removeEventListener('mousedown', closer); } };
        setTimeout(() => document.addEventListener('mousedown', closer), 0);
        return this;
      }
      showAtPosition(pos) { return this.showAtMouseEvent({ clientX: pos ? pos.x : 20, clientY: pos ? pos.y : 20 }); }
      close() { if (this._el) { this._el.remove(); this._el = null; } }
      onHide() { return this; }
    }

    class SearchComponent {
      constructor(containerEl) {
        this.inputEl = document.createElement('input');
        this.inputEl.type = 'search';
        this.inputEl.placeholder = '搜索…';
        (containerEl || document.body).appendChild(this.inputEl);
        this.extraSettingsEl = div('', containerEl);
      }
      setPlaceholder(p) { this.inputEl.placeholder = p; return this; }
      setValue(v) { this.inputEl.value = v; return this; }
      getValue() { return this.inputEl.value; }
      onChange(fn) { this.inputEl.addEventListener('input', () => fn(this.inputEl.value)); return this; }
      onFocus(fn) { this.inputEl.addEventListener('focus', fn); return this; }
      onKeyDown(fn) { this.inputEl.addEventListener('keydown', fn); return this; }
      setDisabled(v) { this.inputEl.disabled = !!v; return this; }
    }

    class AbstractTextComponent {
      constructor(el) { this.inputEl = el; }
      setValue(v) { this.inputEl.value = v; return this; }
      getValue() { return this.inputEl.value; }
      setPlaceholder(p) { this.inputEl.placeholder = p; return this; }
      setDisabled(v) { this.inputEl.disabled = !!v; return this; }
      onChange(fn) { this.inputEl.addEventListener('input', () => fn(this.inputEl.value)); return this; }
      then(fn) { fn(this); return this; }
    }
    class TextComponent extends AbstractTextComponent {
      constructor(containerEl) { const el = document.createElement('input'); el.type = 'text'; (containerEl || document.body).appendChild(el); super(el); }
    }
    class TextAreaComponent extends AbstractTextComponent {
      constructor(containerEl) { const el = document.createElement('textarea'); (containerEl || document.body).appendChild(el); super(el); }
    }
    class ButtonComponent {
      constructor(containerEl) { this.buttonEl = document.createElement('button'); (containerEl || document.body).appendChild(this.buttonEl); }
      setButtonText(t) { this.buttonEl.textContent = t; return this; }
      setIcon(n) { setIcon(this.buttonEl, n); return this; }
      setCta() { this.buttonEl.classList.add('mod-cta'); return this; }
      setWarning() { return this; }
      setTooltip(t) { this.buttonEl.title = t; return this; }
      setDisabled(v) { this.buttonEl.disabled = !!v; return this; }
      onClick(fn) { this.buttonEl.addEventListener('click', fn); return this; }
      then(fn) { fn(this); return this; }
    }
    class ToggleComponent {
      constructor(containerEl) { this.toggleEl = document.createElement('input'); this.toggleEl.type = 'checkbox'; (containerEl || document.body).appendChild(this.toggleEl); }
      setValue(v) { this.toggleEl.checked = !!v; return this; }
      getValue() { return this.toggleEl.checked; }
      setDisabled(v) { this.toggleEl.disabled = !!v; return this; }
      onChange(fn) { this.toggleEl.addEventListener('change', () => fn(this.toggleEl.checked)); return this; }
      then(fn) { fn(this); return this; }
    }
    class DropdownComponent {
      constructor(containerEl) { this.selectEl = document.createElement('select'); (containerEl || document.body).appendChild(this.selectEl); }
      addOption(v, label) { const o = document.createElement('option'); o.value = v; o.textContent = label; this.selectEl.appendChild(o); return this; }
      addOptions(obj) { for (const [v, label] of Object.entries(obj)) this.addOption(v, label); return this; }
      setValue(v) { this.selectEl.value = v; return this; }
      getValue() { return this.selectEl.value; }
      onChange(fn) { this.selectEl.addEventListener('change', () => fn(this.selectEl.value)); return this; }
      then(fn) { fn(this); return this; }
    }
    class SliderComponent {
      constructor(containerEl) { this.sliderEl = document.createElement('input'); this.sliderEl.type = 'range'; (containerEl || document.body).appendChild(this.sliderEl); }
      setLimits(min, max, step) { this.sliderEl.min = min; this.sliderEl.max = max; this.sliderEl.step = step || 1; return this; }
      setValue(v) { this.sliderEl.value = v; return this; }
      getValue() { return Number(this.sliderEl.value); }
      setDynamicTooltip() { return this; }
      onChange(fn) { this.sliderEl.addEventListener('input', () => fn(Number(this.sliderEl.value))); return this; }
      then(fn) { fn(this); return this; }
    }

    // ---- small utilities Obsidian exports ---------------------------------
    const debounce = (fn, ms = 0, resetTimer = true) => {
      let t;
      const wrapped = (...args) => {
        if (resetTimer) clearTimeout(t);
        else if (t !== undefined) return;
        t = setTimeout(() => { t = undefined; fn(...args); }, ms);
      };
      wrapped.cancel = () => { clearTimeout(t); t = undefined; };
      return wrapped;
    };
    class Debouncer {
      constructor() { this.timers = new Map(); }
      debounce(cb, ms = 0, key = 'default') {
        clearTimeout(this.timers.get(key));
        this.timers.set(key, setTimeout(cb, ms));
      }
    }
    function parseLinktext(linktext) {
      const i = String(linktext).indexOf('#');
      return i === -1 ? { path: linktext, subpath: '' } : { path: linktext.slice(0, i), subpath: linktext.slice(i + 1) };
    }
    function parseYaml(text) {
      const out = {};
      let lastKey = null;
      for (const line of String(text).split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const kv = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
        if (kv) {
          lastKey = kv[1];
          let v = kv[2].trim();
          if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1).split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
          else if (v === '') v = [];
          else v = v.replace(/^['"]|['"]$/g, '');
          out[lastKey] = v;
        } else if (/^\s*-\s+/.test(line) && lastKey) {
          if (!Array.isArray(out[lastKey])) out[lastKey] = [];
          out[lastKey].push(line.replace(/^\s*-\s+/, '').replace(/^['"]|['"]$/g, ''));
        }
      }
      return out;
    }
    function stringifyYaml(obj) {
      const lines = [];
      for (const [k, v] of Object.entries(obj || {})) {
        if (Array.isArray(v)) lines.push(v.length ? `${k}:\n${v.map(x => '  - ' + x).join('\n')}` : `${k}: []`);
        else if (v && typeof v === 'object') lines.push(`${k}: ${JSON.stringify(v)}`);
        else lines.push(`${k}: ${v}`);
      }
      return lines.join('\n');
    }
    const getAllTags = fileCache => {
      if (!fileCache) return [];
      const tags = new Set((fileCache.tags || []).map(t => t.tag));
      const fm = fileCache.frontmatter && fileCache.frontmatter.tags;
      if (fm) for (const t of (Array.isArray(fm) ? fm : [fm])) tags.add('#' + String(t).replace(/^#/, ''));
      return [...tags];
    };
    const arrayBufferToBase64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const base64ToArrayBuffer = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
    const setTooltip = (el, text) => { el.title = text; el.setAttribute('aria-label', text); };
    class EditorSuggest {}

    // CodeMirror widget stub: plugins that register live-preview widgets need the class
    class WidgetType {
      eq() { return false; }
      toDOM() { return div('cm-widget'); }
      destroy() {}
      updateDOM() { return false; }
      ignoreEvent() { return true; }
    }
    class Editor {
      constructor(el) { this.el = el || document.createElement('textarea'); }
      getValue() { return this.el.value || ''; }
      setValue(v) { this.el.value = v; }
      getCursor() { return { line: 0, ch: 0 }; }
      setCursor() {}
      getSelection() { return ''; }
      replaceSelection() {}
      getLine() { return ''; }
      lineCount() { return 0; }
      focus() {}
      scrollIntoView() {}
    }

    // ---- misc API ----------------------------------------------------------
    const Platform = {
      isMacOS: /Mac/.test(navigator.platform), isMac: /Mac/.test(navigator.platform),
      isWin: /Win/.test(navigator.platform), isLinux: /Linux/.test(navigator.platform) && !/Android/.test(navigator.userAgent),
      isMobile: false, isDesktop: true, isDesktopApp: ctx.isDesktop(), isMobileApp: false,
      isIosApp: false, isAndroidApp: false, isSafari: /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent),
    };

    const MarkdownRenderer = {
      async renderMarkdown(markdown, el, sourcePath) {
        el.innerHTML = ctx.renderMarkdown(markdown, sourcePath || (ctx.activePath() || ''));
        ctx.wireLinks(el);
      },
      async render(app, markdown, el, sourcePath) { return MarkdownRenderer.renderMarkdown(markdown, el, sourcePath); },
      renderMarkdownSync(markdown) { return ctx.renderMarkdown(markdown, ctx.activePath() || ''); },
    };

    async function requestUrl(options) {
      const res = await fetch('/api/request-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
      const payload = await res.json();
      if (payload.error) {
        if (options.throw !== false) throw new Error(payload.error);
        return { status: 0, text: '' };
      }
      const out = {
        status: payload.status,
        headers: payload.headers,
        text: payload.text,
        get json() { return JSON.parse(payload.text); },
        arrayBuffer: () => new TextEncoder().encode(payload.text).buffer,
      };
      return out;
    }

    const Debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

    // ---- instantiate the singletons ---------------------------------------
    app.vault = new Vault();
    app.metadataCache = new MetadataCache();
    app.workspace = new Workspace();
    app.commands = {
      commands: {},
      addCommand: c => ctx.addCommand(c),
      removeCommand: id => ctx.removeCommand(id),
      executeCommandById: id => ctx.executeCommand(id),
      findCommand: id => ctx.findCommand(id),
    };
    app.setting = { open() { ctx.openSettings && ctx.openSettings('community-plugins'); }, openTabById(id) { ctx.openSettings && ctx.openSettings(id); } };
    app.plugins = { enabledPlugins: {}, manifests: {}, plugins: {} };
    app.fileManager = {
      trashFile: f => app.vault.trash(f),
      renameFile: (f, newPath) => app.vault.rename(f, newPath),
      processFrontMatter: async () => {},
    };
    app.loadLocalStorage = key => { try { return window.localStorage.getItem(key); } catch { return null; } };
    app.saveLocalStorage = (key, val) => {
      try {
        if (val === null || val === undefined) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, String(val));
      } catch {}
    };
    app.secretStorage = {
      getSecret: key => app.loadLocalStorage('mo-secret:' + key),
      setSecret: (key, val) => app.saveLocalStorage('mo-secret:' + key, val),
    };
    app.openWithDefaultApp = relPath => {
      const base = ctx.vaultBasePath && ctx.vaultBasePath();
      if (base && window.electron && window.electron.shell && ctx.nodeRequire) {
        const pathMod = ctx.nodeRequire('path');
        window.electron.shell.openPath(pathMod.join(base, relPath));
      }
    };
    app.internalPlugins = { plugins: {}, getPluginById: () => null };

    const obsidian = {
      App: class {},
      Plugin, Component, Events, Modal, FuzzySuggestModal, SuggestModal, Setting, PluginSettingTab, SettingPage, SecretComponent,
      Notice, ItemView, FileView, MarkdownView, TextFileView, View, WorkspaceLeaf, Workspace,
      Vault, MetadataCache, FileSystemAdapter, TAbstractFile, TFile, TFolder,
      MarkdownRenderer, Platform, requestUrl, normalizePath, setIcon, addIcon, moment, Debounce,
      MarkdownRenderChild, Menu, MenuItem, SearchComponent, ButtonComponent, TextComponent, TextAreaComponent,
      ToggleComponent, DropdownComponent, SliderComponent, AbstractTextComponent, EditorSuggest,
      WidgetType, Editor,
      debounce, Debouncer, parseLinktext, parseYaml, stringifyYaml, getAllTags,
      arrayBufferToBase64, base64ToArrayBuffer, setTooltip, CachedMetadata: class {},
      Scope: class { register() {} unregister() {} },
      Keymap: { isModEvent: e => e.metaKey || e.ctrlKey },
      getLanguage: () => 'zh',
      require: id => (ctx.nodeRequire ? ctx.nodeRequire(id) : undefined),
      prepareFuzzySearch: () => () => null,
      prepareSimpleSearch: q => text => (String(text).toLowerCase().includes(String(q).toLowerCase()) ? { score: 1 } : null),
      htmlToMarkdown: html => html.replace(/<[^>]+>/g, ''),
      sanitizeHTMLToDom: html => { const d = document.createElement('div'); d.innerHTML = html; return d; },
      apiVersion: '1.5.0',
    };

    return { obsidian, app, WorkspaceLeaf, setIcon, Notice, Modal };
  }

  installGlobals();

  window.MiniPluginsApi = { build, setIcon, moment, createEl, cmModule };
})();
