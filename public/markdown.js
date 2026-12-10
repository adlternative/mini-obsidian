// markdown.js — block/inline Markdown renderer (no deps).
// Metadata extraction (Obsidian's worker-output shape) lives in lib/core.js.
'use strict';

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// parsing + metadata (shared with the CLI, see lib/core.js) -------------------
// Loaded before this file by index.html; also exposed as globals for metadata.js.
const { parseFrontmatter, extractMeta } = window.MiniCore;

// ---- inline rendering ------------------------------------------------------
function renderInline(text, ctx) {
  const tokens = [];
  const stash = html => { tokens.push(html); return '\u0000' + (tokens.length - 1) + '\u0000'; };
  let s = text;
  // code spans first (protect from everything else)
  s = s.replace(/`([^`]+)`/g, (_, c) => stash('<code>' + escapeHtml(c) + '</code>'));
  s = escapeHtml(s);
  // embeds then wikilinks
  s = s.replace(/!\[\[([^\[\]]+?)\]\]/g, (_, raw) => stash(ctx.embed(raw)));
  s = s.replace(/\[\[([^\[\]]+?)\]\]/g, (_, raw) => stash(ctx.wikilink(raw)));
  // images
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => stash(`<img alt="${alt}" src="${src}">`));
  // md links
  s = s.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (_, label, href) => {
    if (/^[a-z]+:\/\//i.test(href)) return stash(`<a href="${href}" target="_blank" rel="noopener">${label}</a>`);
    return stash(ctx.wikilink(decodeURIComponent(href) + '|' + label));
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  s = s.replace(/(^|\s)#([A-Za-z0-9_\/\-\u4e00-\u9fff]+)/g, '$1<a class="tag" data-tag="#$2">#$2</a>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[+i]);
  return s;
}

// ---- block rendering -------------------------------------------------------
function renderMarkdown(text, ctx, depth = 0) {
  const { frontmatter, body } = parseFrontmatter(text);
  const lines = body.split(/\r?\n/);
  const out = [];
  let i = 0;
  const inline = t => renderInline(t, { ...ctx, embed: raw => depth < 2 ? ctx.embed(raw, depth + 1) : '<em>…</em>' });

  if (frontmatter && depth === 0) {
    const rows = Object.entries(frontmatter).map(([k, v]) => {
      const vals = Array.isArray(v) ? v : [v];
      const pills = vals.map(x => `<span class="fm-pill">${escapeHtml(String(x))}</span>`).join(' ');
      return `<div class="fm-row"><svg class="fm-icon" viewBox="0 0 24 24"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5"/></svg><span class="fm-key">${escapeHtml(k)}</span><span class="fm-val">${pills}</span></div>`;
    }).join('');
    out.push('<div class="metadata"><div class="metadata-title">笔记属性</div>' + rows + '<div class="metadata-add">＋ 添加笔记属性</div></div>');
  }
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }
    // fenced code
    let m = line.match(/^```(\w*)/);
    if (m) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      const pluginCode = window.PluginHost && window.PluginHost.renderCodeBlock(m[1], buf.join('\n'), ctx.sourcePath);
      if (pluginCode) out.push(pluginCode.outerHTML);
      else out.push(`<pre><code class="lang-${m[1]}">${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }
    // heading
    m = line.match(/^(#{1,6})\s+(.+)$/);
    if (m) { const l = m[1].length; out.push(`<h${l} data-heading="${escapeHtml(m[2])}">${inline(m[2])}</h${l}>`); i++; continue; }
    // hr
    if (/^(\*\*\*|---|___)\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    // blockquote
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push('<blockquote>' + renderMarkdown(buf.join('\n'), ctx, depth + 1) + '</blockquote>');
      continue;
    }
    // table
    if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
      const cells = r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => inline(c.trim()));
      let html = '<table><thead><tr>' + cells(line).map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && /\|/.test(lines[i]) && !/^\s*$/.test(lines[i])) {
        html += '<tr>' + cells(lines[i]).map(c => `<td>${c}</td>`).join('') + '</tr>'; i++;
      }
      out.push(html + '</tbody></table>');
      continue;
    }
    // lists (with one nesting level via indent, tasks)
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i]) && /^\s*\d+\./.test(lines[i]) === ordered) {
        let content = lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, '');
        const indent = (lines[i].match(/^\s*/) || [''])[0].length;
        const task = content.match(/^\[([ xX])\]\s+(.*)$/);
        let html;
        if (task) html = `<li class="task"><input type="checkbox" disabled ${task[1] !== ' ' ? 'checked' : ''}> ${inline(task[2])}</li>`;
        else html = `<li${indent >= 2 ? ' class="nested"' : ''}>${inline(content)}</li>`;
        items.push(html); i++;
      }
      out.push((ordered ? '<ol>' : '<ul>') + items.join('') + (ordered ? '</ol>' : '</ul>'));
      continue;
    }
    // paragraph: merge consecutive plain lines
    const buf = [line]; i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+\.)\s|(\*\*\*|---|___)\s*$)/.test(lines[i])) buf.push(lines[i++]);
    const p = inline(buf.join('\n')).replace(/\n/g, '<br>');
    // standalone embed gets block treatment
    if (/^<div class="embed"/.test(p)) out.push(p); else out.push('<p>' + p + '</p>');
  }
  return out.join('\n');
}