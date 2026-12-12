/* PoE2 passive tree route planner.

   Mark the nodes you want (left click), forbid nodes (right click, or the
   "Avoid" tap mode on touch screens), and a pool
   of WORKERS solvers searches in parallel for the smallest connected tree from
   your class start that takes all of them. Same Steiner solver as the Atlas
   Selector (../atlas/steiner.ts); each worker gets its own seed, worker 0 also
   runs the exact Dreyfus-Wagner pass when the target count allows it. */
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  NgZone,
  signal,
  viewChild,
} from '@angular/core';
import type { SteinerResult } from '../atlas/steiner';
import { buildP2Tree, planConstraints, stripMarkup, type P2Tree, type RawP2Tree } from './poe2-data';
import { P2Renderer } from './poe2-renderer';
import type { P2SolverRequest, P2SolverResponse } from './poe2.worker';

const BASE = 'assets/poe2tree/';
const STORE = 'poe2tree.plan.v1';
const WORKERS = 5;

interface Saved {
  classIndex: number;
  ascendancy: string;
  targets: string[];
  excluded: string[];
}

interface Tip {
  x: number;
  y: number;
  name: string;
  stats: string[];
  note: string;
}

@Component({
  selector: 'poe-poe2-tree',
  template: `
    <div class="p2-shell">
      <canvas
        #canvas
        class="p2-canvas"
        (pointerdown)="onDown($event)"
        (pointermove)="onMove($event)"
        (pointerup)="onUp($event)"
        (pointerleave)="hover(-1)"
        (wheel)="onWheel($event)"
        (contextmenu)="$event.preventDefault()"
      ></canvas>

      @if (tip(); as t) {
        <div class="p2-tip" [style.left.px]="t.x" [style.top.px]="t.y">
          <div class="p2-tip-name">{{ t.name }}</div>
          @for (s of t.stats; track $index) {
            <div class="p2-tip-stat">{{ s }}</div>
          }
          @if (t.note) {
            <div class="p2-tip-note">{{ t.note }}</div>
          }
        </div>
      }

      <aside class="p2-panel">
        <h3>PoE2 Tree · route</h3>
        @if (error()) {
          <div class="p2-error">{{ error() }}</div>
        }
        <label>
          Class
          <select [value]="classIndex()" (change)="setClass(+$any($event.target).value)">
            @for (c of classes(); track c.index) {
              <option [value]="c.index">{{ c.name }}</option>
            }
          </select>
        </label>
        <label>
          Ascendancy
          <select [value]="ascendancy()" (change)="setAscendancy($any($event.target).value)">
            <option value="">— none —</option>
            @for (a of ascendancies(); track a.id) {
              <option [value]="a.id">{{ a.name }}</option>
            }
          </select>
        </label>

        <div class="p2-stats">
          <div>
            <span class="p2-big">{{ points() }}</span> points
            @if (status(); as st) {
              <span class="p2-badge" [class.ok]="st === 'optimal'">{{ st }}</span>
            }
          </div>
          <div class="p2-dim">
            {{ targetList().length }} targets · {{ excludedCount() }} excluded
          </div>
          @if (running()) {
            <div class="p2-progress">
              @for (p of progress(); track $index) {
                <div class="p2-bar"><div [style.width.%]="p * 100"></div></div>
              }
            </div>
          }
          @if (lastNote()) {
            <div class="p2-dim">{{ lastNote() }}</div>
          }
        </div>

        <div class="p2-row p2-mode" role="group" aria-label="What a click does">
          <button [class.on]="tapMode() === 'want'" (click)="tapMode.set('want')">Click: want</button>
          <button [class.on]="tapMode() === 'avoid'" (click)="tapMode.set('avoid')">Click: avoid</button>
        </div>

        <div class="p2-row">
          <button (click)="searchMore()" [disabled]="running() || targetList().length === 0">
            Search more
          </button>
          <button (click)="clearAll()">Clear</button>
          <button (click)="fitView()">Fit</button>
          <button (click)="zoom(1.5)" aria-label="Zoom in">+</button>
          <button (click)="zoom(1 / 1.5)" aria-label="Zoom out">−</button>
        </div>

        <input
          class="p2-search"
          placeholder="Search nodes…"
          [value]="query()"
          (input)="setQuery($any($event.target).value)"
        />
        @if (query() && matchedCount()) {
          <div class="p2-dim">{{ matchedCount() }} matches</div>
        }

        <div class="p2-help">
          Left click: want this node · Right click (or “Click: avoid”): never route through it ·
          Drag: pan · Wheel: zoom. The route is recomputed after every change by {{ workers }} parallel
          workers; <b>optimal</b> means proven minimal, <b>≈</b> means best found.
        </div>

        <div class="p2-list">
          @for (t of targetList(); track t.idx) {
            <div class="p2-chip" (click)="focus(t.idx)">
              <span>{{ t.name }}</span>
              <button (click)="toggleTarget(t.idx); $event.stopPropagation()">×</button>
            </div>
          }
        </div>
      </aside>
    </div>
  `,
  styles: `
    .p2-shell { position: relative; height: calc(100vh - var(--bar-h, 62px)); overflow: hidden; }
    .p2-canvas { position: absolute; inset: 0; width: calc(100% - 320px); height: 100%; cursor: grab; touch-action: none; }
    .p2-panel { position: absolute; top: 0; right: 0; bottom: 0; width: 320px; overflow-y: auto;
      padding: 14px; background: var(--bg-dark, #0b0f20); border-left: 1px solid var(--border, #26305c);
      display: flex; flex-direction: column; gap: 10px; color: var(--text, #e8ecf9); font-size: 13px; }
    h3 { margin: 0; font-size: 15px; }
    label { display: flex; flex-direction: column; gap: 4px; color: var(--text-dim, #98a1c8); }
    select, input, button { background: var(--bg-input, #161c3d); color: var(--text, #e8ecf9);
      border: 1px solid var(--border, #26305c); border-radius: 6px; padding: 6px 8px; font: inherit; }
    button { cursor: pointer; }
    button:disabled { opacity: 0.5; cursor: default; }
    .p2-row { display: flex; gap: 6px; }
    .p2-row button { flex: 1; }
    .p2-mode button.on { border-color: var(--accent, #8aa0ff); color: var(--accent-bright, #cdd6ff); }
    @media (max-width: 760px) {
      .p2-shell { display: flex; flex-direction: column; height: calc(100vh - 53px); }
      .p2-canvas { position: relative; inset: auto; width: 100%; height: auto; flex: 1 1 58%; min-height: 0; }
      .p2-panel { position: relative; width: auto; flex: 1 1 42%; border-left: none;
        border-top: 1px solid var(--border, #26305c); }
    }
    .p2-big { font-size: 26px; font-weight: 700; color: #e8c66a; }
    .p2-badge { margin-left: 8px; padding: 2px 6px; border-radius: 4px; background: #3a3320; color: #ffc978; font-size: 11px; }
    .p2-badge.ok { background: #143a2e; color: #3fd8a4; }
    .p2-dim { color: var(--text-dim, #98a1c8); font-size: 12px; }
    .p2-progress { display: flex; flex-direction: column; gap: 3px; margin-top: 6px; }
    .p2-bar { height: 4px; background: #1b2142; border-radius: 2px; overflow: hidden; }
    .p2-bar div { height: 100%; background: var(--accent, #8aa0ff); }
    .p2-help { color: var(--text-muted, #5d668f); font-size: 12px; line-height: 1.4; }
    .p2-list { display: flex; flex-direction: column; gap: 4px; }
    .p2-chip { display: flex; justify-content: space-between; align-items: center; gap: 6px;
      padding: 4px 8px; border-radius: 6px; background: #121734; cursor: pointer; }
    .p2-chip button { padding: 0 6px; }
    .p2-error { color: #ff6b81; }
    .p2-tip { position: absolute; pointer-events: none; max-width: 340px; padding: 8px 10px;
      background: rgba(8, 11, 24, 0.95); border: 1px solid var(--border, #26305c); border-radius: 6px;
      color: var(--text, #e8ecf9); font-size: 12px; z-index: 5; }
    .p2-tip-name { font-weight: 700; margin-bottom: 4px; color: #e8c66a; }
    .p2-tip-stat { color: #7ab6ff; white-space: pre-line; }
    .p2-tip-note { margin-top: 4px; color: #ff6b81; }
  `,
})
export class Poe2Tree {
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  readonly workers = WORKERS;
  private tree: P2Tree | null = null;
  private renderer: P2Renderer | null = null;
  private pool: Worker[] = [];
  private frame = 0;
  private dirty = true;

  readonly error = signal('');
  readonly classes = signal<{ index: number; name: string }[]>([]);
  readonly classIndex = signal(0);
  readonly ascendancy = signal('');
  readonly ascendancies = computed(() => {
    void this.classes();
    return this.tree?.classes[this.classIndex()]?.ascendancies ?? [];
  });
  readonly query = signal('');
  readonly matchedCount = signal(0);
  readonly points = signal(0);
  readonly status = signal('');
  readonly lastNote = signal('');
  readonly running = signal(false);
  readonly progress = signal<number[]>([]);
  readonly tip = signal<Tip | null>(null);
  readonly tapMode = signal<'want' | 'avoid'>('want');
  readonly targetList = signal<{ idx: number; name: string }[]>([]);
  readonly excludedCount = signal(0);

  private targets = new Set<number>();
  private excluded = new Set<number>();
  private route = new Set<number>();
  private blocked = new Set<number>();
  private matched = new Set<number>();
  private hovered = -1;

  private solveId = 0;
  private seedBase = 1;
  private pending = 0;
  private best: SteinerResult | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;

  private drag: { x: number; y: number; ox: number; oy: number; moved: boolean; button: number } | null =
    null;

  constructor() {
    afterNextRender(() => {
      void this.load();
    });
    this.destroyRef.onDestroy(() => {
      cancelAnimationFrame(this.frame);
      for (const w of this.pool) w.terminate();
      if (this.debounce) clearTimeout(this.debounce);
    });
  }

  private async load(): Promise<void> {
    try {
      const res = await fetch(`${BASE}data.json`);
      if (!res.ok) throw new Error(`data.json: ${res.status}`);
      this.tree = buildP2Tree((await res.json()) as RawP2Tree);
    } catch (e) {
      this.error.set(`Could not load the PoE2 tree: ${(e as Error).message}`);
      return;
    }
    const tree = this.tree;
    const canvas = this.canvasRef().nativeElement;
    this.renderer = new P2Renderer(canvas, tree, BASE, () => (this.dirty = true));
    this.renderer.resize();
    this.classes.set(tree.classes.filter((c) => c.startIdx >= 0).map((c) => ({ index: c.index, name: c.name })));
    this.restore();
    this.renderer.centreOn(tree.nodes[tree.classes[this.classIndex()].startIdx], 0.06);

    const ro = new ResizeObserver(() => {
      this.renderer?.resize();
      this.dirty = true;
    });
    ro.observe(canvas);
    this.destroyRef.onDestroy(() => ro.disconnect());

    this.zone.runOutsideAngular(() => {
      const loop = () => {
        if (this.dirty && this.renderer) {
          this.dirty = false;
          this.renderer.draw({
            start: tree.classes[this.classIndex()].startIdx,
            targets: this.targets,
            excluded: this.excluded,
            route: this.route,
            blocked: this.blocked,
            matched: this.matched,
            hovered: this.hovered,
          });
        }
        this.frame = requestAnimationFrame(loop);
      };
      this.frame = requestAnimationFrame(loop);
    });
    this.solve();
  }

  // --- state ---------------------------------------------------------------

  private restore(): void {
    const tree = this.tree!;
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null;
      if (!saved) return;
      if (tree.classes[saved.classIndex]?.startIdx >= 0) this.classIndex.set(saved.classIndex);
      this.ascendancy.set(saved.ascendancy ?? '');
      for (const id of saved.targets ?? []) {
        const n = tree.byId.get(id);
        if (n) this.targets.add(n.idx);
      }
      for (const id of saved.excluded ?? []) {
        const n = tree.byId.get(id);
        if (n && !this.targets.has(n.idx)) this.excluded.add(n.idx);
      }
    } catch {
      /* corrupt storage: start empty */
    }
    this.syncLists();
  }

  private persist(): void {
    const tree = this.tree!;
    const saved: Saved = {
      classIndex: this.classIndex(),
      ascendancy: this.ascendancy(),
      targets: [...this.targets].map((i) => tree.nodes[i].id),
      excluded: [...this.excluded].map((i) => tree.nodes[i].id),
    };
    localStorage.setItem(STORE, JSON.stringify(saved));
  }

  private syncLists(): void {
    const tree = this.tree!;
    this.targetList.set([...this.targets].map((idx) => ({ idx, name: tree.nodes[idx].name })));
    this.excludedCount.set(this.excluded.size);
  }

  private changed(): void {
    this.syncLists();
    this.persist();
    this.dirty = true;
    this.best = null;
    if (this.debounce) clearTimeout(this.debounce);
    // A short pause so a burst of clicks starts one search, not ten.
    this.debounce = setTimeout(() => this.solve(), 250);
  }

  setClass(i: number): void {
    this.classIndex.set(i);
    this.ascendancy.set('');
    const tree = this.tree;
    if (tree) this.renderer?.centreOn(tree.nodes[tree.classes[i].startIdx], this.renderer.scale);
    this.changed();
  }

  setAscendancy(id: string): void {
    this.ascendancy.set(id);
    this.changed();
  }

  toggleTarget(idx: number): void {
    const n = this.tree!.nodes[idx];
    if (n.kind === 'start') return;
    if (this.targets.has(idx)) this.targets.delete(idx);
    else {
      this.targets.add(idx);
      this.excluded.delete(idx);
    }
    this.changed();
  }

  toggleExcluded(idx: number): void {
    const n = this.tree!.nodes[idx];
    if (n.kind === 'start') return;
    if (this.excluded.has(idx)) this.excluded.delete(idx);
    else {
      this.excluded.add(idx);
      this.targets.delete(idx);
    }
    this.changed();
  }

  clearAll(): void {
    this.targets.clear();
    this.excluded.clear();
    this.changed();
  }

  fitView(): void {
    this.renderer?.fit();
    this.dirty = true;
  }

  zoom(factor: number): void {
    const r = this.renderer;
    if (!r) return;
    const rect = this.canvasRef().nativeElement.getBoundingClientRect();
    r.zoomAt(rect.width / 2, rect.height / 2, factor);
    this.dirty = true;
  }

  focus(idx: number): void {
    const n = this.tree!.nodes[idx];
    this.renderer?.centreOn(n, Math.max(0.2, this.renderer.scale));
    this.dirty = true;
  }

  setQuery(q: string): void {
    this.query.set(q);
    this.matched.clear();
    const needle = q.trim().toLowerCase();
    if (needle.length >= 2 && this.tree) {
      for (const n of this.tree.nodes) if (n.searchText.includes(needle)) this.matched.add(n.idx);
    }
    this.matchedCount.set(this.matched.size);
    this.dirty = true;
  }

  // --- solving -------------------------------------------------------------

  private ensurePool(): void {
    const tree = this.tree!;
    for (const w of this.pool) w.terminate();
    this.pool = [];
    for (let i = 0; i < WORKERS; i++) {
      const w = new Worker(new URL('./poe2.worker', import.meta.url));
      w.onmessage = (ev: MessageEvent<P2SolverResponse>) =>
        this.zone.run(() => this.onWorker(i, ev.data));
      const init: P2SolverRequest = {
        type: 'init',
        n: tree.nodes.length,
        offsets: tree.offsets.slice().buffer,
        adjacency: tree.adjacency.slice().buffer,
      };
      w.postMessage(init);
      this.pool.push(w);
    }
  }

  private solve(keepBest = false): void {
    const tree = this.tree;
    if (!tree) return;
    const rules = { classIndex: this.classIndex(), ascendancy: this.ascendancy() };
    const cons = planConstraints(tree, rules, [...this.targets], [...this.excluded]);
    this.blocked = new Set(cons.blocked);
    if (!keepBest) this.best = null;

    // A run in progress cannot be interrupted inside a worker, so restart the pool.
    if (this.running() || this.pool.length === 0) this.ensurePool();

    const id = ++this.solveId;
    if (cons.terminals.length <= 1) {
      this.running.set(false);
      this.route = new Set(cons.terminals);
      this.points.set(0);
      this.status.set('');
      this.lastNote.set(this.noteFor(cons.invalidTargets));
      this.dirty = true;
      return;
    }
    this.running.set(true);
    this.pending = WORKERS;
    this.progress.set(new Array(WORKERS).fill(0));
    const big = cons.terminals.length > 14;
    for (let i = 0; i < WORKERS; i++) {
      const req: P2SolverRequest = {
        type: 'solve',
        id,
        terminals: cons.terminals,
        blocked: cons.blocked,
        seed: this.seedBase * 1_000_003 + i * 7919,
        // Worker 0 owns the exact pass (or, past its reach, sliced restarts);
        // the rest spend their whole budget on independent random searches.
        heuristicMs: i === 0 ? (big ? 700 : 300) : big ? 2500 : 600,
        exactMs: i === 0 ? 20000 : 0,
      };
      this.pool[i].postMessage(req);
    }
    this.lastNote.set(this.noteFor(cons.invalidTargets));
  }

  searchMore(): void {
    this.seedBase++;
    this.solve(true);
  }

  private noteFor(invalid: number[]): string {
    if (!invalid.length) return '';
    const names = invalid.map((i) => this.tree!.nodes[i].name).join(', ');
    return `Skipped (needs another ascendancy): ${names}`;
  }

  private onWorker(i: number, msg: P2SolverResponse): void {
    if (msg.id !== this.solveId) return;
    if (msg.type === 'progress') {
      const p = [...this.progress()];
      p[i] = msg.fraction;
      this.progress.set(p);
      return;
    }
    const r = msg.result;
    const better =
      !this.best ||
      r.nodes.length < this.best.nodes.length ||
      (r.nodes.length === this.best.nodes.length && r.optimal && !this.best.optimal);
    if (better) {
      this.best = r;
      this.route = new Set(r.nodes);
      this.points.set(r.cost);
      this.dirty = true;
    } else if (r.optimal && this.best && r.nodes.length === this.best.nodes.length) {
      this.best = { ...this.best, optimal: true };
    }
    if (r.unreachable.length) {
      const names = r.unreachable.map((u) => this.tree!.nodes[u].name).join(', ');
      this.lastNote.set(`Unreachable with current exclusions: ${names}`);
    }
    this.status.set(this.best?.optimal ? 'optimal' : '≈');
    const p = [...this.progress()];
    p[i] = 1;
    this.progress.set(p);
    if (--this.pending === 0) this.running.set(false);
  }

  // --- pointer -------------------------------------------------------------

  onDown(ev: PointerEvent): void {
    if (!this.renderer) return;
    (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
    this.drag = {
      x: ev.clientX,
      y: ev.clientY,
      ox: this.renderer.ox,
      oy: this.renderer.oy,
      moved: false,
      button: ev.button,
    };
  }

  onMove(ev: PointerEvent): void {
    const r = this.renderer;
    if (!r) return;
    if (this.drag) {
      const dx = ev.clientX - this.drag.x;
      const dy = ev.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
      if (this.drag.moved) {
        r.ox = this.drag.ox + dx;
        r.oy = this.drag.oy + dy;
        this.tip.set(null);
        this.dirty = true;
        return;
      }
    }
    const rect = (ev.target as HTMLElement).getBoundingClientRect();
    this.hover(r.hit(ev.clientX - rect.left, ev.clientY - rect.top), ev.clientX - rect.left, ev.clientY - rect.top);
  }

  onUp(ev: PointerEvent): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.moved || !this.renderer) return;
    const rect = (ev.target as HTMLElement).getBoundingClientRect();
    const idx = this.renderer.hit(ev.clientX - rect.left, ev.clientY - rect.top);
    if (idx < 0) return;
    const avoid = drag.button === 2 || (drag.button === 0 && this.tapMode() === 'avoid');
    if (avoid) this.toggleExcluded(idx);
    else if (drag.button === 0) this.toggleTarget(idx);
  }

  onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (!this.renderer) return;
    const rect = (ev.target as HTMLElement).getBoundingClientRect();
    this.renderer.zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, ev.deltaY < 0 ? 1.2 : 1 / 1.2);
    this.dirty = true;
  }

  hover(idx: number, x = 0, y = 0): void {
    if (idx !== this.hovered) {
      this.hovered = idx;
      this.dirty = true;
    }
    const tree = this.tree;
    if (idx < 0 || !tree) {
      this.tip.set(null);
      return;
    }
    const n = tree.nodes[idx];
    // Some nodes near each start read differently per class.
    const cls = tree.classes[this.classIndex()];
    const overrideKey = cls.overrides.get(n.id);
    const override = overrideKey ? tree.raw.skillOverrides[overrideKey] : undefined;
    const name = override?.name ? stripMarkup(override.name) : n.name;
    const stats = override?.stats ? override.stats.map(stripMarkup) : n.stats;
    let note = '';
    if (n.needsAscendancy && n.needsAscendancy !== this.ascendancy()) {
      const asc = tree.classes.flatMap((c) => c.ascendancies).find((a) => a.id === n.needsAscendancy);
      note = `Requires ascendancy ${asc?.name ?? n.needsAscendancy}`;
    } else if (n.needsNodes.length) {
      note = `Requires: ${n.needsNodes.map((d) => tree.nodes[d].name).join(', ')}`;
    }
    this.tip.set({ x: x + 16, y: y + 16, name, stats, note });
  }
}
