// graph.js — force-directed graph on canvas (Obsidian uses PIXI/WebGL; we use 2D canvas).
'use strict';

class GraphView {
  constructor(canvas, onOpen) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onOpen = onOpen;
    this.nodes = []; this.edges = [];
    this.scale = 1; this.ox = 0; this.oy = 0;
    this.drag = null; this.pan = null; this.hover = null;
    this.running = false;
    this.alpha = 1;
    canvas.addEventListener('mousedown', e => this.mouseDown(e));
    window.addEventListener('mousemove', e => this.mouseMove(e));
    window.addEventListener('mouseup', e => this.mouseUp(e));
    canvas.addEventListener('wheel', e => { e.preventDefault(); const f = e.deltaY < 0 ? 1.1 : 0.9; this.scale *= f; this.draw(); }, { passive: false });
    canvas.addEventListener('dblclick', e => { const n = this.pick(e); if (n) this.onOpen(n); });
  }
  setData(data) {
    const prev = new Map(this.nodes.map(n => [n.id, n]));
    this.nodes = data.nodes.map((n, i) => prev.get(n.id) || {
      ...n,
      x: Math.cos(i * 2.4) * 120 + Math.random() * 40,
      y: Math.sin(i * 2.4) * 120 + Math.random() * 40,
      vx: 0, vy: 0,
    });
    const byId = new Map(this.nodes.map(n => [n.id, n]));
    this.edges = data.edges.filter(e => byId.has(e.source) && byId.has(e.target)).map(e => ({ ...e, s: byId.get(e.source), t: byId.get(e.target) }));
    const degree = {};
    for (const e of this.edges) { degree[e.source] = (degree[e.source] || 0) + 1; degree[e.target] = (degree[e.target] || 0) + 1; }
    for (const n of this.nodes) n.r = 4 + Math.sqrt(degree[n.id] || 0) * 2.5;
    this.alpha = 1;
    if (!this.running) { this.running = true; this.tick(); }
  }
  tick() {
    if (!this.running) return;
    if (this.alpha > 0.005) { this.simulate(); this.alpha *= 0.995; }
    this.draw();
    requestAnimationFrame(() => this.tick());
  }
  stop() { this.running = false; }
  simulate() {
    const N = this.nodes, k = this.alpha;
    // repulsion (O(n²), fine for small vaults)
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      let d2 = dx * dx + dy * dy || 1;
      if (d2 > 250000) continue;
      const f = 3000 / d2 * k;
      const d = Math.sqrt(d2);
      dx /= d; dy /= d;
      a.vx -= dx * f; a.vy -= dy * f;
      b.vx += dx * f; b.vy += dy * f;
    }
    // springs
    for (const e of this.edges) {
      const dx = e.t.x - e.s.x, dy = e.t.y - e.s.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - 90) * 0.02 * k;
      const fx = dx / d * f, fy = dy / d * f;
      e.s.vx += fx; e.s.vy += fy;
      e.t.vx -= fx; e.t.vy -= fy;
    }
    // centering + integrate
    for (const n of this.nodes) {
      n.vx -= n.x * 0.005 * k; n.vy -= n.y * 0.005 * k;
      if (this.drag !== n) { n.x += n.vx; n.y += n.vy; }
      n.vx *= 0.85; n.vy *= 0.85;
    }
  }
  toScreen(n) {
    const c = this.canvas;
    return { x: c.width / 2 + (n.x + this.ox) * this.scale, y: c.height / 2 + (n.y + this.oy) * this.scale };
  }
  draw() {
    const c = this.canvas, g = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.save();
    g.translate(w / 2 + this.ox * this.scale, h / 2 + this.oy * this.scale);
    g.scale(this.scale, this.scale);
    const css = getComputedStyle(document.body);
    const resolve = v => { const d = document.createElement('div'); d.style.color = `var(${v})`; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; };
    const edgeColor = resolve('--graph-line');
    const nodeColor = resolve('--graph-node');
    const unresolvedColor = resolve('--graph-node-unresolved');
    const hoverColor = resolve('--text-normal');
    const labelColor = resolve('--text-muted');
    g.strokeStyle = edgeColor; g.lineWidth = 1 / this.scale;
    for (const e of this.edges) {
      g.globalAlpha = e.t.resolved ? 0.6 : 0.25;
      g.beginPath(); g.moveTo(e.s.x, e.s.y); g.lineTo(e.t.x, e.t.y); g.stroke();
    }
    g.globalAlpha = 1;
    for (const n of this.nodes) {
      g.beginPath(); g.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      g.fillStyle = n.resolved ? (n === this.hover ? hoverColor : nodeColor) : unresolvedColor;
      g.fill();
      if (this.scale > 0.5 || n === this.hover) {
        g.fillStyle = labelColor;
        g.font = `${11 / Math.sqrt(this.scale)}px sans-serif`;
        g.textAlign = 'center';
        g.fillText((n.label || n.id.split('/').pop().replace(/\.md$/, '')), n.x, n.y + n.r + 12 / this.scale);
      }
    }
    g.restore();
  }
  pick(e) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = (e.clientX - rect.left - rect.width / 2) / this.scale - this.ox;
    const my = (e.clientY - rect.top - rect.height / 2) / this.scale - this.oy;
    let best = null, bd = 1e9;
    for (const n of this.nodes) {
      const d = (n.x - mx) ** 2 + (n.y - my) ** 2;
      if (d < (n.r + 5) ** 2 && d < bd) { bd = d; best = n; }
    }
    return best;
  }
  mouseDown(e) {
    const n = this.pick(e);
    if (n) { this.drag = n; this.alpha = Math.max(this.alpha, 0.3); }
    else this.pan = { x: e.clientX, y: e.clientY, ox: this.ox, oy: this.oy };
  }
  mouseMove(e) {
    if (this.drag) {
      const rect = this.canvas.getBoundingClientRect();
      this.drag.x = (e.clientX - rect.left - rect.width / 2) / this.scale - this.ox;
      this.drag.y = (e.clientY - rect.top - rect.height / 2) / this.scale - this.oy;
      this.drag.vx = this.drag.vy = 0;
    } else if (this.pan) {
      this.ox = this.pan.ox + (e.clientX - this.pan.x) / this.scale;
      this.oy = this.pan.oy + (e.clientY - this.pan.y) / this.scale;
    } else if (e.target === this.canvas) {
      this.hover = this.pick(e);
      this.canvas.style.cursor = this.hover ? 'pointer' : 'grab';
    }
  }
  mouseUp(e) {
    if (this.drag && Math.abs(this.drag.vx) < 0.01) {
      const n = this.drag;
      // treat as click if barely moved — open on single click like Obsidian
      if (this.pick(e) === n) this.onOpen(n);
    }
    this.drag = null; this.pan = null;
  }
}