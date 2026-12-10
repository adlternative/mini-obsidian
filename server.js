#!/usr/bin/env node
// Mini Obsidian server — zero dependencies.
// Vault = plain folder of .md files (mirrors Obsidian's storage model).
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const plugins = require('./lib/plugins');
const migrate = require('./lib/migrate');

const PORT = process.env.PORT || 4321;
let VAULT = path.resolve(process.argv[2] || path.join(__dirname, 'vault'));
const CONFIG_DIR = '.mini-obsidian'; // keep separate from real .obsidian
fs.mkdirSync(VAULT, { recursive: true });

// ---- seed a demo vault on first run -------------------------------------
if (fs.readdirSync(VAULT).filter(f => !f.startsWith('.')).length === 0) {
  const seed = {
    '从这里开始.md': `---\ntags: [欢迎]\n---\n# 欢迎使用 Mini Obsidian\n\n这是一个**仓库**：一个存放 Markdown 文件的普通文件夹。\n\n- 用 [[双向链接]] 连接笔记 —— 试着点击它。\n- 未创建的链接如 [[一个新想法]]，点击即可创建笔记。\n- 嵌入笔记：![[双向链接]]\n- 标签：#欢迎 #演示\n\n语法见 [[Markdown 演示]]，按 Ctrl/Cmd+G 打开**关系图谱**。\n`,
    '双向链接.md': `# 双向链接\n\n双向链接按名称指向另一篇笔记：[[从这里开始]]。\n别名链接：[[Markdown 演示|查看演示]]。\n链接到小标题：[[Markdown 演示#列表]]。\n\n反向链接由 resolvedLinks 表计算得出 —— 查看右侧边栏。\n\n相关：[[关系图谱]]\n`,
    'Markdown 演示.md': `# Markdown 演示\n\n## 文本\n**粗体**、*斜体*、~~删除线~~、\`行内代码\`、[外部链接](https://obsidian.md)。\n\n## 列表\n- 第一项\n- 第二项\n  - 嵌套项\n1. 首先\n2. 其次\n\n- [ ] 待办任务\n- [x] 已完成任务\n\n## 代码\n\`\`\`js\nconst vault = "只是一个文件夹";\nconsole.log(vault);\n\`\`\`\n\n## 引用与表格\n> 文件高于应用。\n\n| 功能 | 状态 |\n|---|---|\n| 双向链接 | 支持 |\n| 关系图谱 | 支持 |\n\n#演示\n`,
    '关系图谱.md': `# 关系图谱\n\n每篇笔记是一个节点；每个已解析的[[双向链接]]是一条边。\n未创建的链接显示为暗色节点，与 Obsidian 一致。\n\n按 Ctrl/Cmd+G 打开。可拖动节点、滚轮缩放、点击打开笔记。#演示\n`,
  };
  for (const [name, content] of Object.entries(seed)) fs.writeFileSync(path.join(VAULT, name), content);
}

// ---- helpers -------------------------------------------------------------
function safePath(p) {
  if (typeof p !== 'string') return null;
  const abs = path.resolve(VAULT, p);
  if (abs !== VAULT && !abs.startsWith(VAULT + path.sep)) return null;
  return abs;
}
function listFiles(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...listFiles(path.join(dir, e.name), rel));
    else if (/\.(md|markdown|txt)$/i.test(e.name)) {
      const st = fs.statSync(path.join(dir, e.name));
      out.push({ path: rel, mtime: st.mtimeMs, size: st.size });
    }
  }
  return out;
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 20e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// ---- SSE file watching ----------------------------------------------------
const clients = new Set();
let watchTimer = null;
let watcher = null;
function startWatch() {
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
  try {
    watcher = fs.watch(VAULT, { recursive: true }, (ev, filename) => {
      if (!filename || filename.split(path.sep).some(s => s.startsWith('.'))) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        for (const c of clients) c.write(`data: ${JSON.stringify({ event: ev, filename })}\n\n`);
      }, 150);
    });
  } catch (e) { console.error('watch unavailable:', e.message); }
}
function setVault(dir) {
  const next = path.resolve(dir);
  if (!fs.existsSync(next) || !fs.statSync(next).isDirectory()) throw new Error('vault folder does not exist: ' + dir);
  VAULT = next;
  startWatch();
  for (const c of clients) c.write(`data: ${JSON.stringify({ event: 'vault-switch', vault: VAULT })}\n\n`);
}
startWatch();

// ---- server ---------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const u = url.parse(req.url, true);
  try {
    if (u.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(':ok\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (u.pathname === '/api/files' && req.method === 'GET') return send(res, 200, listFiles(VAULT));
    if (u.pathname === '/api/file') {
      const abs = safePath(u.query.path);
      if (!abs) return send(res, 400, { error: 'bad path' });
      if (req.method === 'GET') {
        if (!fs.existsSync(abs)) return send(res, 404, { error: 'not found' });
        return send(res, 200, { path: u.query.path, content: fs.readFileSync(abs, 'utf8'), mtime: fs.statSync(abs).mtimeMs });
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, body.content ?? '');
        return send(res, 200, { ok: true, mtime: fs.statSync(abs).mtimeMs });
      }
      if (req.method === 'DELETE') {
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
        return send(res, 200, { ok: true });
      }
    }
    if (u.pathname === '/api/rename' && req.method === 'POST') {
      const body = await readBody(req);
      const from = safePath(body.from), to = safePath(body.to);
      if (!from || !to) return send(res, 400, { error: 'bad path' });
      if (fs.existsSync(to)) return send(res, 409, { error: 'target exists' });
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      return send(res, 200, { ok: true });
    }
    if (u.pathname === '/api/config') {
      const abs = path.join(VAULT, CONFIG_DIR, 'app.json');
      if (req.method === 'GET') {
        return send(res, 200, fs.existsSync(abs) ? JSON.parse(fs.readFileSync(abs, 'utf8')) : {});
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, JSON.stringify(body, null, 2));
        return send(res, 200, { ok: true });
      }
    }
    // ---- community plugins -------------------------------------------------
    if (u.pathname === '/api/plugins' && req.method === 'GET') {
      return send(res, 200, { plugins: plugins.listPlugins(VAULT), vaultPath: VAULT, platform: process.platform, node: true });
    }
    if (u.pathname === '/api/plugin-file' && req.method === 'GET') {
      const abs = plugins.resolvePluginFile(VAULT, String(u.query.dir || ''), String(u.query.file || ''));
      if (!fs.existsSync(abs)) return send(res, 404, { error: 'not found' });
      const type = abs.endsWith('.js') ? 'application/javascript' : abs.endsWith('.css') ? 'text/css' : 'application/json';
      return send(res, 200, fs.readFileSync(abs), type);
    }
    if (u.pathname === '/api/plugin-enabled' && req.method === 'POST') {
      const body = await readBody(req);
      return send(res, 200, { ok: true, enabled: plugins.setEnabled(VAULT, String(body.id), !!body.enabled) });
    }
    if (u.pathname === '/api/plugin-data') {
      const id = String(u.query.id || '');
      if (req.method === 'GET') return send(res, 200, plugins.readPluginData(VAULT, id));
      if (req.method === 'PUT') {
        const body = await readBody(req);
        return send(res, 200, { ok: true, data: plugins.writePluginData(VAULT, id, body) });
      }
    }
    // CORS-free outbound HTTP for plugins (Obsidian's requestUrl equivalent)
    if (u.pathname === '/api/request-url' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const target = new URL(String(body.url));
        if (!/^https?:$/.test(target.protocol)) return send(res, 400, { error: 'only http(s) allowed' });
        const init = { method: body.method || 'GET', headers: body.headers || {} };
        if (body.body != null) init.body = typeof body.body === 'string' ? body.body : JSON.stringify(body.body);
        const r = await fetch(target, init);
        const text = await r.text();
        return send(res, 200, { status: r.status, headers: Object.fromEntries(r.headers), text });
      } catch (e) {
        return send(res, 502, { error: e.message });
      }
    }
    // ---- Obsidian migration & vault switching -------------------------------
    if (u.pathname === '/api/obsidian-vaults' && req.method === 'GET') {
      return send(res, 200, { vaults: migrate.findObsidianVaults(), currentVault: VAULT, vaultName: path.basename(VAULT) });
    }
    if (u.pathname === '/api/vault' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.path) return send(res, 400, { error: 'path required' });
      setVault(String(body.path));
      return send(res, 200, { ok: true, vault: VAULT, vaultName: path.basename(VAULT) });
    }
    if (u.pathname === '/api/migrate' && req.method === 'POST') {
      const body = await readBody(req);
      const src = String(body.src || '').trim();
      if (!src) return send(res, 400, { error: 'src required' });
      const mode = body.mode || 'in-place';
      const opts = mode === 'import'
        ? { to: VAULT, overwrite: false }
        : mode === 'copy'
          ? { to: body.to ? String(body.to) : path.join(path.dirname(src), path.basename(src) + '-mini-obsidian'), overwrite: true }
          : { inPlace: true };
      const result = migrate.migrateFromObsidian(src, opts);
      let switched = false;
      if (mode !== 'import' && body.open !== false) {
        setVault(result.dest);
        switched = true;
      }
      return send(res, 200, { ok: true, result, currentVault: VAULT, switched });
    }
    // static: shared lib (loaded by /index.html) and the UI bundle
    if (u.pathname.startsWith('/lib/')) {
      const libRoot = path.join(__dirname, 'lib');
      const abs = path.join(libRoot, path.normalize(u.pathname.slice(4)));
      if (!abs.startsWith(libRoot)) return send(res, 403, 'forbidden', 'text/plain');
      if (fs.existsSync(abs) && fs.statSync(abs).isFile())
        return send(res, 200, fs.readFileSync(abs), MIME[path.extname(abs)] || 'application/javascript');
      return send(res, 404, 'not found', 'text/plain');
    }
    let file = u.pathname === '/' ? '/index.html' : u.pathname;
    const abs = path.join(__dirname, 'public', path.normalize(file));
    if (!abs.startsWith(path.join(__dirname, 'public'))) return send(res, 403, 'forbidden', 'text/plain');
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      return send(res, 200, fs.readFileSync(abs), MIME[path.extname(abs)] || 'application/octet-stream');
    }
    send(res, 404, 'not found', 'text/plain');
  } catch (e) {
    console.error(e);
    send(res, 500, { error: e.message });
  }
});
// Loopback by default: the UI is a local app and plugins can run Node code in
// the desktop build. Set HOST=0.0.0.0 to expose it on the LAN deliberately.
const HOST = process.env.HOST || '127.0.0.1';
server.listen(PORT, HOST, () => console.log(`Mini Obsidian: http://localhost:${PORT}  vault=${VAULT}`));