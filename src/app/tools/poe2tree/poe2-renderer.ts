import type { P2Node, P2Tree } from './poe2-data';

export interface P2RenderState {
  start: number;
  targets: Set<number>;
  excluded: Set<number>;
  route: Set<number>;
  blocked: Set<number>;
  matched: Set<number>;
  hovered: number;
}

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A TexturePacker-style sheet from the export: `{ frames: { key: { frame } } }`. */
class Sheet {
  img = new Image();
  ready = false;
  frames = new Map<string, Frame>();
  constructor(base: string, name: string, onLoad: () => void) {
    fetch(`${base}${name}.json`)
      .then((r) => r.json())
      .then((j: { frames: Record<string, { frame: Frame }> }) => {
        for (const [k, v] of Object.entries(j.frames)) this.frames.set(k, v.frame);
        this.img.onload = () => {
          this.ready = true;
          onLoad();
        };
        this.img.src = `${base}${name}.webp`;
      })
      .catch(() => {});
  }
}

const COLOURS = {
  edge: 'rgba(120,130,170,0.35)',
  edgeRoute: '#e8c66a',
  node: '#3a4170',
  nodeRoute: '#e8c66a',
  target: '#3fd8a4',
  excluded: '#ff6b81',
  start: '#8aa0ff',
  match: '#ffffff',
};

export class P2Renderer {
  scale = 0.05;
  ox = 0;
  oy = 0;
  private ctx: CanvasRenderingContext2D;
  private skills: Sheet;
  private skillsOff: Sheet;
  private dpr = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    private tree: P2Tree,
    base: string,
    onAssets: () => void,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.skills = new Sheet(base, 'skills', onAssets);
    this.skillsOff = new Sheet(base, 'skills-disabled', onAssets);
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
  }

  fit(): void {
    const rect = this.canvas.getBoundingClientRect();
    const b = this.tree.bounds;
    this.scale = Math.min(rect.width / (b.maxX - b.minX), rect.height / (b.maxY - b.minY));
    this.ox = rect.width / 2 - ((b.minX + b.maxX) / 2) * this.scale;
    this.oy = rect.height / 2 - ((b.minY + b.maxY) / 2) * this.scale;
  }

  centreOn(n: P2Node, scale = 0.25): void {
    const rect = this.canvas.getBoundingClientRect();
    this.scale = scale;
    this.ox = rect.width / 2 - n.x * scale;
    this.oy = rect.height / 2 - n.y * scale;
  }

  zoomAt(px: number, py: number, factor: number): void {
    const next = Math.min(2, Math.max(0.01, this.scale * factor));
    const k = next / this.scale;
    this.ox = px - (px - this.ox) * k;
    this.oy = py - (py - this.oy) * k;
    this.scale = next;
  }

  /** Node under a CSS-pixel point, or -1. */
  hit(px: number, py: number): number {
    const x = (px - this.ox) / this.scale;
    const y = (py - this.oy) / this.scale;
    let best = -1;
    let bestD = Infinity;
    const minR = 8 / this.scale; // keep tiny nodes clickable when zoomed out
    for (const n of this.tree.nodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < Math.max(n.r, minR) && d < bestD) {
        bestD = d;
        best = n.idx;
      }
    }
    return best;
  }

  draw(s: P2RenderState): void {
    const { ctx, tree } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#070912';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(
      this.scale * this.dpr,
      0,
      0,
      this.scale * this.dpr,
      this.ox * this.dpr,
      this.oy * this.dpr,
    );
    const px = 1 / this.scale; // one CSS pixel in tree units

    // visible window in tree units, for culling
    const x0 = -this.ox / this.scale - 300;
    const y0 = -this.oy / this.scale - 300;
    const x1 = x0 + W / this.dpr / this.scale + 600;
    const y1 = y0 + H / this.dpr / this.scale + 600;
    const visible = (n: P2Node) => n.x > x0 && n.x < x1 && n.y > y0 && n.y < y1;

    // edges: normal first, route on top
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass ? COLOURS.edgeRoute : COLOURS.edge;
      ctx.lineWidth = pass ? Math.max(14, 3 * px) : Math.max(6, 1 * px);
      ctx.beginPath();
      for (const e of tree.edges) {
        const onRoute = s.route.has(e.a) && s.route.has(e.b);
        if (onRoute !== !!pass) continue;
        const a = tree.nodes[e.a];
        const b = tree.nodes[e.b];
        if (!visible(a) && !visible(b)) continue;
        if (e.arc) {
          ctx.moveTo(a.x, a.y);
          ctx.arc(e.arc.cx, e.arc.cy, e.arc.r, e.arc.a0, e.arc.a1, e.arc.ccw);
        } else {
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
      }
      ctx.stroke();
    }

    const showIcons = this.scale > 0.12;
    for (const n of tree.nodes) {
      if (!visible(n)) continue;
      const inRoute = s.route.has(n.idx);
      const blocked = s.blocked.has(n.idx);
      if (showIcons && n.kind !== 'start' && n.kind !== 'jewel') {
        const sheet = inRoute ? this.skills : this.skillsOff;
        const prefix =
          (n.kind === 'keystone' ? 'keystone' : n.kind === 'notable' ? 'notable' : 'normal') +
          (inRoute ? 'Active' : 'Inactive');
        const f = sheet.ready ? sheet.frames.get(`${prefix}:${n.icon}`) : undefined;
        if (f) {
          const size = n.r * 1.5;
          ctx.globalAlpha = blocked ? 0.25 : 1;
          ctx.save();
          ctx.beginPath();
          ctx.arc(n.x, n.y, size / 2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(sheet.img, f.x, f.y, f.w, f.h, n.x - size / 2, n.y - size / 2, size, size);
          ctx.restore();
          ctx.globalAlpha = 1;
        }
      }
      // ring
      let colour = inRoute ? COLOURS.nodeRoute : COLOURS.node;
      if (n.kind === 'start') colour = n.idx === s.start ? COLOURS.start : '#2a2f50';
      ctx.lineWidth = Math.max(inRoute ? 10 : 6, (inRoute ? 2 : 1) * px);
      ctx.strokeStyle = colour;
      ctx.globalAlpha = blocked && n.idx !== s.start ? 0.35 : 1;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      if (!showIcons || n.kind === 'start' || n.kind === 'jewel') {
        ctx.fillStyle = inRoute ? colour : '#151a33';
        if (n.kind === 'start') ctx.fillStyle = '#10142a';
        ctx.fill();
      }
      ctx.stroke();
      ctx.globalAlpha = 1;

      const mark = s.targets.has(n.idx)
        ? COLOURS.target
        : s.excluded.has(n.idx)
          ? COLOURS.excluded
          : s.matched.has(n.idx)
            ? COLOURS.match
            : n.idx === s.hovered
              ? '#aab4ff'
              : '';
      if (mark) {
        ctx.strokeStyle = mark;
        ctx.lineWidth = Math.max(14, 3 * px);
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + Math.max(18, 4 * px), 0, Math.PI * 2);
        ctx.stroke();
        if (s.excluded.has(n.idx)) {
          const d = n.r * 0.7;
          ctx.beginPath();
          ctx.moveTo(n.x - d, n.y - d);
          ctx.lineTo(n.x + d, n.y + d);
          ctx.moveTo(n.x + d, n.y - d);
          ctx.lineTo(n.x - d, n.y + d);
          ctx.stroke();
        }
      }
      // Zoomed out, the six start labels overlap: keep only the chosen class's.
      if (n.kind === 'start' && (n.idx === s.start || this.scale > 0.08)) {
        ctx.fillStyle = n.idx === s.start ? '#cdd6ff' : '#5d668f';
        ctx.font = `${Math.max(60, 12 * px)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.startLabel(n), n.x, n.y);
      }
    }
  }

  private startLabel(n: P2Node): string {
    return n.classes.map((c) => this.tree.classes[c]?.name ?? '').join(' / ');
  }
}
