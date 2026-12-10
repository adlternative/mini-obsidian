#!/usr/bin/env node
// mo — Mini Obsidian CLI. Operates on the vault directly (no server needed),
// using the same parsing + link-resolution rules as the app (lib/core.js).
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { Vault, discoverVault, core } = require('../lib/vault');
const pluginLib = require('../lib/plugins');
const migrate = require('../lib/migrate');
const pkg = require('../package.json');

const VERSION = pkg.version;
const DEFAULT_PORT = Number(process.env.PORT) || 4321;

const BOOLEAN = new Set(['json', 'help', 'version', 'long', 'meta', 'append', 'prepend', 'create', 'dryRun',
  'force', 'regex', 'open', 'tree', 'count', 'orphansOnly', 'noLinkUpdate', 'quiet', 'raw', 'index',
  'list', 'all', 'inPlace', 'noPlugins', 'noConfig', 'noGit', 'noOverwrite']);

const SHORT = { v: 'vault', h: 'help', V: 'version', l: 'long', n: 'limit', j: 'json', f: 'force', p: 'port' };

const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const out = s => process.stdout.write(s + '\n');
const fail = (msg, code = 1) => { process.stderr.write('mo: ' + msg + '\n'); process.exit(code); };

function parseArgs(argv) {
  const flags = {}, positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--') && a.includes('=')) {
      const idx = a.indexOf('=');
      flags[camel(a.slice(2, idx))] = a.slice(idx + 1);
    } else if (a.startsWith('--')) {
      const key = camel(a.slice(2));
      if (BOOLEAN.has(key)) flags[key] = true;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('-')) flags[key] = argv[++i];
      else flags[key] = true;
    } else if (/^-[A-Za-z]$/.test(a)) {
      const key = SHORT[a.slice(1)] || a.slice(1);
      if (BOOLEAN.has(key)) flags[key] = true;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('-')) flags[key] = argv[++i];
      else flags[key] = true;
    } else positional.push(a);
  }
  return { flags, positional };
}

function stdinText() {
  if (process.stdin.isTTY) return '';
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
function fmtAge(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}

function emit(flags, data, human) {
  if (flags.json) out(JSON.stringify(data, null, 2));
  else human();
}

// ---- commands -------------------------------------------------------------

function cmdList(v, flags) {
  let files = v.list();
  if (flags.sort === 'mtime' || flags.sort === 'modified') files.sort((a, b) => b.mtime - a.mtime);
  if (flags.tag) {
    const idx = v.index();
    const want = flags.tag.startsWith('#') ? flags.tag : '#' + flags.tag;
    const keep = new Set((idx.tags()[want] || []));
    files = files.filter(f => keep.has(f.path));
  }
  if (flags.limit) files = files.slice(0, Number(flags.limit));
  if (flags.json) return out(JSON.stringify(files.map(f => ({ ...f, age: fmtAge(f.mtime) })), null, 2));
  if (flags.tree) return out(treeOf(files.map(f => f.path)));
  for (const f of files) out(flags.long ? `${f.path}\t${fmtSize(f.size)}\t${fmtAge(f.mtime)}` : f.path);
  if (!files.length) process.stderr.write('（空仓库）\n');
}

function treeOf(paths) {
  const tree = {};
  for (const p of paths) {
    const parts = p.split('/');
    let node = tree;
    parts.forEach((part, i) => {
      const leaf = i === parts.length - 1;
      node[part] = leaf ? null : (node[part] || {});
      if (!leaf) node = node[part];
    });
  }
  const lines = [];
  const walkNode = (node, depth) => {
    for (const key of Object.keys(node).sort((a, b) => (node[a] === null) - (node[b] === null) || a.localeCompare(b))) {
      lines.push('  '.repeat(depth) + key);
      if (node[key]) walkNode(node[key], depth + 1);
    }
  };
  walkNode(tree, 0);
  return lines.join('\n');
}

function cmdRead(v, flags, positional) {
  const ref = positional[0] || fail('read: 需要笔记名');
  const rel = v.require(ref);
  let content = v.read(rel);
  if (flags.lines) {
    const [a, b] = String(flags.lines).split(':').map(Number);
    const all = content.split('\n');
    content = all.slice(Math.max(0, (a || 1) - 1), b || all.length).join('\n');
  }
  if (flags.meta || flags.json) {
    const meta = core.extractMeta(content);
    const idx = v.index();
    const data = { path: rel, content, meta, backlinks: idx.backlinks(rel), outgoing: idx.outgoing(rel) };
    return emit(flags, data, () => {
      out(`path: ${rel}`);
      const fm = meta.frontmatter;
      if (fm) for (const [k, val] of Object.entries(fm)) if (k !== 'tags') out(`${k}: ${Array.isArray(val) ? val.join(', ') : val}`);
      if (meta.headings.length) out('headings: ' + meta.headings.map(h => '#'.repeat(h.level) + ' ' + h.heading).join(' | '));
      if (meta.tags.length) out('tags: ' + [...new Set(meta.tags.map(t => t.tag))].join(' '));
      if (data.outgoing.resolved.length) out('links: ' + data.outgoing.resolved.map(l => l.path).join(' '));
      if (data.outgoing.unresolved.length) out('unresolved: ' + [...new Set(data.outgoing.unresolved)].join(' '));
      if (data.backlinks.length) out('backlinks: ' + data.backlinks.map(l => l.path).join(' '));
    });
  }
  if (flags.path) { out(rel); return; }
  out(content);
}

function cmdWrite(v, flags, positional) {
  const ref = positional[0] || fail('write: 需要笔记名');
  let body = flags.text !== undefined ? String(flags.text)
    : flags.content !== undefined ? String(flags.content) : stdinText();
  if (!body) fail('write: 没有内容（用 --text、--content 或标准输入）');
  const existing = v.resolve(ref);
  const rel = existing || v.uniquePath(core.stripMd(ref));
  if (flags.append) v.append(rel, body);
  else if (flags.prepend) v.prepend(rel, body);
  else v.write(rel, body);
  emit(flags, { ok: true, path: rel, created: !existing }, () => out(rel));
}

function cmdNew(v, flags, positional) {
  const title = positional.join(' ').trim() || fail('new: 需要标题');
  const dir = flags.dir ? String(flags.dir).replace(/\/$/, '') + '/' : '';
  const rel = v.resolve(dir + title) || v.uniquePath(dir + core.stripMd(title));
  if (v.exists(rel)) fail('已存在: ' + rel);
  const body = flags.text !== undefined ? String(flags.text)
    : flags.content !== undefined ? String(flags.content)
    : stdinText() || `# ${core.baseName(rel)}\n\n`;
  v.write(rel, body);
  emit(flags, { ok: true, path: rel }, () => out(rel));
}

function cmdRm(v, flags, positional) {
  if (!positional.length) fail('rm: 需要笔记名');
  const targets = positional.map(r => v.require(r));
  if (!flags.force) {
    for (const t of targets) out('would delete: ' + t);
    process.stderr.write('mo: 删除需加 --force\n');
    return;
  }
  for (const t of targets) v.remove(t);
  emit(flags, { ok: true, deleted: targets }, () => targets.forEach(t => out('deleted ' + t)));
}

function cmdMv(v, flags, positional) {
  const [fromRef, toRef] = positional;
  if (!fromRef || !toRef) fail('mv: 用法 mo mv <from> <to>');
  const from = v.require(fromRef);
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const to = v.resolve(toRef) || v.uniquePath(dir + core.stripMd(toRef));
  if (to === from) fail('源和目标相同');
  const sources = flags.noLinkUpdate ? [] : v.linkSources(from);
  v.rename(from, to);
  const changed = v.updateLinks(from, to, sources);
  emit(flags, { ok: true, from, to, relinked: changed },
    () => { out(`${from} → ${to}`); if (changed.length) out('链接已更新: ' + changed.join(' ')); });
}

function cmdSearch(v, flags, positional) {
  const q = positional.join(' ').trim();
  if (!q) fail('search: 需要关键词');
  const re = flags.regex ? new RegExp(q, 'g') : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const limit = Number(flags.limit) || Infinity;
  const hits = [];
  for (const f of v.list()) {
    const lines = v.read(f.path).split('\n');
    let count = 0;
    lines.forEach((line, i) => {
      re.lastIndex = 0;
      if (!re.test(line)) return;
      count++;
      if (hits.length < limit) hits.push({ path: f.path, line: i + 1, text: line.trim().slice(0, 400) });
    });
    if (count && hits.length <= limit) hits[hits.length - 1].matchesInFile = count;
    if (hits.length >= limit) break;
  }
  if (flags.json) return out(JSON.stringify({ query: q, hits }, null, 2));
  if (flags.count) return out(String(hits.length));
  if (!hits.length) { process.stderr.write('无结果\n'); return; }
  for (const h of hits) out(`${h.path}:${h.line}: ${h.text}`);
}

function cmdLinks(v, flags, positional) {
  const rel = v.require(positional[0] || fail('links: 需要笔记名'));
  const idx = v.index();
  const { resolved, unresolved } = idx.outgoing(rel);
  if (flags.json) return out(JSON.stringify({ path: rel, resolved, unresolved }, null, 2));
  for (const r of resolved) out(`→ ${r.path}${r.count > 1 ? ` (×${r.count})` : ''}`);
  for (const u of unresolved) out(`→ ?${u}  (未创建)`);
  if (!resolved.length && !unresolved.length) out('（无出链）');
}

function cmdBacklinks(v, flags, positional) {
  const rel = v.require(positional[0] || fail('backlinks: 需要笔记名'));
  const links = v.index().backlinks(rel);
  if (flags.json) return out(JSON.stringify({ path: rel, backlinks: links }, null, 2));
  for (const l of links) out(`${l.path}${l.count > 1 ? ` (×${l.count})` : ''}`);
  if (!links.length) out('（无反链）');
}

function cmdUnresolved(v, flags) {
  const idx = v.index();
  const rows = [];
  for (const [src, targets] of Object.entries(idx.unresolvedLinks))
    for (const link of Object.keys(targets)) rows.push({ link, from: src });
  if (flags.json) return out(JSON.stringify(rows, null, 2));
  for (const r of rows) out(`${r.link}  ← ${r.from}`);
  if (!rows.length) out('（没有未创建的链接）');
}

function cmdTags(v, flags, positional) {
  const idx = v.index();
  const tags = idx.tags();
  if (positional.length) {
    const want = positional[0].startsWith('#') ? positional[0] : '#' + positional[0];
    const notes = tags[want] || [];
    if (flags.json) return out(JSON.stringify({ tag: want, notes }, null, 2));
    for (const n of notes) out(n);
    if (!notes.length) process.stderr.write('无此标签的笔记\n');
    return;
  }
  if (flags.json) return out(JSON.stringify(tags, null, 2));
  const names = Object.keys(tags).sort((a, b) => tags[b].length - tags[a].length || a.localeCompare(b));
  if (!names.length) return out('（无标签）');
  for (const n of names) out(`${n}\t${tags[n].length}`);
}

function cmdGraph(v, flags) {
  const g = v.index().graph();
  const format = flags.format || 'mermaid';
  if (flags.json || format === 'json') return out(JSON.stringify(g, null, 2));
  if (format === 'dot') {
    const id = s => '"' + s.replace(/"/g, '\\"') + '"';
    return out(['digraph vault {', '  node [shape=note];', ...g.nodes.map(n => `  ${id(n.id)}${n.resolved ? '' : ' [style=dashed]'};`),
      ...g.edges.map(e => `  ${id(e.source)} -> ${id(e.target)};`), '}'].join('\n'));
  }
  const nodeById = new Map(g.nodes.map(n => [n.id, n]));
  const label = n => '"' + (n.resolved ? n.label : '?' + n.label).replace(/"/g, '') + '"';
  return out(['graph LR',
    ...g.nodes.map(n => `  ${mermaidId(n.id)}[${label(n)}]`),
    ...g.edges.map(e => `  ${mermaidId(e.source)} ${nodeById.get(e.target).resolved ? '-->' : '-.->'} ${mermaidId(e.target)}`),
  ].join('\n'));
}
function mermaidId(p) { return 'n_' + Buffer.from(p).toString('hex').slice(0, 16); }

function cmdOrphans(v, flags) {
  const orphans = v.index().orphans();
  if (flags.json) return out(JSON.stringify(orphans, null, 2));
  for (const p of orphans) out(p);
  if (!orphans.length) process.stderr.write('（没有孤立笔记）\n');
}

function cmdDaily(v, flags) {
  const date = flags.date ? new Date(String(flags.date) + 'T00:00:00') : new Date();
  if (Number.isNaN(date.getTime())) fail('daily: 日期格式应为 YYYY-MM-DD');
  const rel = flags.date ? v.dailyPath(String(flags.date)) : v.daily(date);
  const created = !v.exists(rel);
  if (created) v.write(rel, `# ${core.baseName(rel)}\n\n`);
  emit(flags, { path: rel, created }, () => out(rel));
}

function cmdInfo(v, flags) {
  const idx = v.index();
  const files = v.list();
  const edges = Object.values(idx.resolvedLinks).reduce((n, t) => n + Object.keys(t).length, 0);
  const unresolved = Object.values(idx.unresolvedLinks).reduce((n, t) => n + Object.keys(t).length, 0);
  const data = {
    vault: v.root, name: v.name, notes: files.length,
    words: files.reduce((n, f) => n + (idx.get(f.path).content.match(/\S+/g) || []).length, 0),
    tags: Object.keys(idx.tags()).length, links: edges, unresolved,
    orphans: idx.orphans().length, config: v.config(),
  };
  emit(flags, data, () => {
    out(`vault   ${data.vault}`);
    out(`notes   ${data.notes}   words ${data.words}`);
    out(`tags    ${data.tags}   links ${data.links}   unresolved ${data.unresolved}   orphans ${data.orphans}`);
  });
}

function cmdInit(flags, positional) {
  const root = path.resolve(positional[0] || '.');
  const v = new Vault(root);
  if (!v.list().length) {
    v.write('从这里开始.md', '# 欢迎\n\n用 [[双向链接]] 和 #标签 组织笔记。运行 `mo help` 看命令行用法。\n');
  }
  v.saveConfig({ theme: 'light' });
  emit(flags, { ok: true, vault: v.root }, () => out('初始化完成: ' + v.root));
}

function serverUp(port) {
  return new Promise(resolve => {
    const req = require('http').get({ host: '127.0.0.1', port, path: '/api/files', timeout: 400 }, res => {
      res.resume(); resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function ensureServer(v, port) {
  if (await serverUp(port)) return false;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), v.root], {
    env: { ...process.env, PORT: String(port) },
    detached: true, stdio: 'ignore',
  });
  child.unref();
  for (let i = 0; i < 50; i++) {
    if (await serverUp(port)) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server 启动超时（端口 ' + port + '）');
}

async function cmdServe(v, flags) {
  const port = Number(flags.port) || DEFAULT_PORT;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), v.root], {
    env: { ...process.env, PORT: String(port) }, stdio: 'inherit',
  });
  child.on('exit', code => process.exit(code ?? 0));
}

async function cmdOpen(v, flags, positional) {
  const port = Number(flags.port) || DEFAULT_PORT;
  const rel = positional.length ? v.require(positional[0]) : null;
  await ensureServer(v, port);
  const url = `http://localhost:${port}/${rel ? '?file=' + encodeURIComponent(rel) : ''}`;
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  spawn(opener, [url], { stdio: 'ignore', detached: true }).unref();
  emit(flags, { ok: true, url, vault: v.root }, () => out(url));
}

// ---- skill ----------------------------------------------------------------
const SKILL_SRC = path.join(__dirname, '..', 'skill', 'SKILL.md');

function skillTargets() {
  const home = os.homedir();
  return {
    pi: path.join(home, '.pi', 'agent', 'skills', 'mini-obsidian'),
    claude: path.join(home, '.claude', 'skills', 'mini-obsidian'),
    agents: path.join(home, '.agents', 'skills', 'mini-obsidian'),
  };
}

function cmdSkill(flags, positional) {
  const sub = positional[0] || 'install';
  const body = fs.readFileSync(SKILL_SRC, 'utf8');
  if (sub === 'print' || sub === 'show') return out(body);
  const targets = skillTargets();
  const which = flags.dir ? { custom: path.resolve(String(flags.dir)) }
    : flags.target && flags.target !== 'all' ? { [flags.target]: targets[flags.target] } : targets;
  for (const [name, dir] of Object.entries(which)) {
    if (!dir) fail('未知目标: ' + name + '（可选 pi / claude / agents / all）');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), body);
    out(`installed → ${dir}/SKILL.md`);
  }
}

// ---- plugins --------------------------------------------------------------
function cmdPlugin(v, flags, positional) {
  const sub = positional.shift() || 'ls';
  const root = v.root;
  if (sub === 'ls' || sub === 'list') {
    const list = pluginLib.listPlugins(root);
    if (flags.json) return out(JSON.stringify(list, null, 2));
    if (!list.length) return out('（还没有安装插件）\n用 mo plugin add <插件目录> 安装，插件会被复制到 .mini-obsidian/plugins/');
    for (const p of list) {
      out(`${p.enabled ? '●' : '○'} ${p.id}  v${p.version}  ${p.isDesktopOnly ? '[仅桌面版] ' : ''}${p.name}`);
      if (flags.long) out(`    ${p.dir}  ${p.description}`);
    }
    return;
  }
  if (sub === 'add' || sub === 'install') {
    const src = positional[0] || fail('plugin add: 需要插件目录（含 manifest.json + main.js）');
    const installed = pluginLib.installPlugin(root, src);
    for (const p of installed) {
      if (flags.enable) pluginLib.setEnabled(root, p.id, true);
      out(`${p.id}  v${p.version}  → ${p.dir}${flags.enable ? ' (已启用)' : ''}`);
    }
    if (!flags.enable) out('启用: mo plugin enable <id>');
    return;
  }
  if (sub === 'rm' || sub === 'remove') {
    const id = positional[0] || fail('plugin rm: 需要插件 id');
    const removed = pluginLib.removePlugin(root, id);
    out('已删除 ' + removed.id);
    return;
  }
  if (sub === 'enable' || sub === 'disable') {
    const id = positional[0] || fail(`plugin ${sub}: 需要插件 id`);
    pluginLib.setEnabled(root, id, sub === 'enable');
    out(`${id} ${sub === 'enable' ? '已启用' : '已停用'}（重开界面生效）`);
    return;
  }
  if (sub === 'data') {
    const id = positional[0] || fail('plugin data: 需要插件 id');
    if (flags.text !== undefined) {
      const raw = String(flags.text);
      let parsed;
      try { parsed = JSON.parse(raw); } catch { fail('plugin data: 内容不是合法 JSON'); }
      pluginLib.writePluginData(root, id, parsed);
      return out('已写入 ' + id + '/data.json');
    }
    return out(JSON.stringify(pluginLib.readPluginData(root, id), null, 2));
  }
  fail('plugin: 未知子命令（ls | add | rm | enable | disable | data）');
}

// ---- migrate --------------------------------------------------------------
async function cmdMigrate(flags, positional) {
  if (flags.list || (!positional.length && !flags.all)) {
    const vaults = migrate.findObsidianVaults();
    if (flags.json) return out(JSON.stringify(vaults, null, 2));
    if (!vaults.length) {
      out('未在 Obsidian 配置中找到本地仓库');
      out('用法: mo migrate <obsidian仓库路径> [--to <目标路径>] [--dry-run] [--open]');
      return;
    }
    for (const v of vaults) {
      const tag = [
        `${v.notes} 笔记`,
        v.plugins.length ? `${v.plugins.length} 插件(${v.enabledPlugins.length}启用)` : '无插件',
        v.hasGit ? 'git' : '',
        v.alreadyMigrated ? '已迁移' : '',
      ].filter(Boolean).join(' · ');
      out(`${v.name}\t${v.path}\t[${tag}]`);
    }
    out('\n一键迁移: mo migrate <路径>（原地写 .mini-obsidian，不动 .obsidian）或加 --to <新目录>');
    return;
  }

  const targets = flags.all ? migrate.findObsidianVaults().map(v => v.path) : [positional[0]];
  if (!targets.length) fail('migrate: 没有找到可迁移的仓库');
  if (flags.all && flags.to) fail('migrate: --all 不能和 --to 同时使用');

  const results = [];
  for (const src of targets) {
    const r = migrate.migrateFromObsidian(src, {
      to: flags.to,
      inPlace: flags.inPlace,
      plugins: !flags.noPlugins,
      config: !flags.noConfig,
      copyGit: !flags.noGit,
      overwrite: !flags.noOverwrite,
      dryRun: flags.dryRun,
    });
    results.push(r);
  }
  if (flags.json) return out(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  for (const r of results) {
    const prefix = r.dryRun ? '[预演] ' : '';
    out(`${prefix}${r.mode === 'in-place' ? '原地迁移' : '复制迁移'}: ${r.src} → ${r.dest}`);
    if (r.mode === 'copy') out(`  笔记 ${r.notesCopied} 篇, 其他文件 ${r.attachmentsCopied} 个`);
    if (r.configMigrated) out(`  配置: theme=${r.config.theme || '默认'}${r.config.dailyFolder ? ', dailyFolder=' + r.config.dailyFolder : ''}`);
    out(`  插件: 复制 ${r.pluginsCopied.length} 个, 启用 ${r.pluginsEnabled.length} 个${r.skippedPlugins.length ? `, 跳过 ${r.skippedPlugins.length} 个` : ''}`);
  }
  if (flags.open && !flags.dryRun && results.length === 1) {
    await cmdOpen(new Vault(results[0].dest), flags, []);
  }
}

// ---- help -----------------------------------------------------------------
const HELP = `mo — Mini Obsidian CLI ${VERSION}

用法: mo <命令> [参数] [--vault=路径] [--json]

读取
  ls [-l] [--tree] [--sort=mtime] [--tag=名字] [--limit=n]   列出笔记
  read <笔记> [--lines=3:9] [--meta] [--path]                输出笔记正文
  search <关键词> [--regex] [--limit=n] [--count]            全文搜索（path:line: 文本）
  info                                                       仓库统计

写入
  new <标题> [--dir=子目录] [--text=内容]                     新建笔记（stdin 也可）
  write <笔记> [--text=内容] [--append] [--prepend]           覆盖/追加写入
  rm <笔记>... [--force]                                     删除（默认只预演）
  mv <原> <新> [--no-link-update]                             重命名并改写 [[链接]]
  daily [--date=YYYY-MM-DD]                                  今日笔记（不存在则创建）

关系
  links <笔记>              出链（含未创建的）
  backlinks <笔记>          反链
  unresolved                全仓库未创建的链接
  tags [标签名]             标签列表 / 某标签下的笔记
  graph [--format=mermaid|dot|json]   关系图谱
  orphans                   孤立笔记（无出链也无反链）

插件
  plugin ls [-l]                          已安装插件与启用状态
  plugin add <目录> [--enable]            安装（复制到 .mini-obsidian/plugins）
  plugin enable|disable <id>              启用 / 停用
  plugin rm <id>                          删除
  plugin data <id> [--text=JSON]          读 / 写插件数据（data.json）

迁移
  migrate [--list]                          扫描本机 Obsidian 仓库
  migrate <源目录> [--to=新目录] [--open]   一键迁移配置/插件（加 --to 复制全量笔记与 .git）
  migrate --all                             原地迁移所有已发现的 Obsidian 仓库

界面 / 其他
  serve [--port=4321]       启动 Web 界面
  open [笔记] [--port=4321] 启动服务并打开浏览器（支持 ?file= 定位）
  init [目录]               初始化一个 vault
  skill [install|print] [--target=pi|claude|agents|all] [--dir=路径]
                            安装/查看 agent skill
  help | version

全局: --vault/-v 指定仓库；环境变量 MINI_OBSIDIAN_VAULT；未指定时向上查找 .obsidian/.mini-obsidian。
笔记名可写 相对路径、带/不带 .md、或唯一 basename。`;

// ---- dispatch -------------------------------------------------------------
(async () => {
  const argv = process.argv.slice(2);
  const { flags, positional } = parseArgs(argv);
  if (flags.version) return out(VERSION);
  const cmd = positional.shift() || (flags.help ? 'help' : 'help');
  if (flags.help || cmd === 'help') return out(HELP);
  if (cmd === 'skill') return cmdSkill(flags, positional);
  if (cmd === 'init') return cmdInit(flags, positional);
  if (cmd === 'migrate') return cmdMigrate(flags, positional).catch(e => fail(e.message));

  let vaultRoot;
  try { vaultRoot = discoverVault(flags.vault); } catch (e) { fail(e.message); }
  const v = new Vault(vaultRoot);

  try {
    switch (cmd) {
      case 'ls': case 'list': return cmdList(v, flags);
      case 'read': case 'cat': return cmdRead(v, flags, positional);
      case 'write': case 'put': return cmdWrite(v, flags, positional);
      case 'new': case 'create': return cmdNew(v, flags, positional);
      case 'rm': case 'delete': return cmdRm(v, flags, positional);
      case 'mv': case 'rename': return cmdMv(v, flags, positional);
      case 'search': case 'grep': case 'find': return cmdSearch(v, flags, positional);
      case 'links': return cmdLinks(v, flags, positional);
      case 'backlinks': case 'refs': return cmdBacklinks(v, flags, positional);
      case 'unresolved': return cmdUnresolved(v, flags);
      case 'tags': case 'tag': return cmdTags(v, flags, positional);
      case 'graph': return cmdGraph(v, flags);
      case 'orphans': return cmdOrphans(v, flags);
      case 'plugin': case 'plugins': case 'ext': return cmdPlugin(v, flags, positional);
      case 'daily': return cmdDaily(v, flags);
      case 'info': case 'stats': return cmdInfo(v, flags);
      case 'serve': return cmdServe(v, flags);
      case 'open': return cmdOpen(v, flags, positional);
      default: fail(`未知命令: ${cmd}（mo help 查看用法）`);
    }
  } catch (e) {
    fail(e.message);
  }
})();
