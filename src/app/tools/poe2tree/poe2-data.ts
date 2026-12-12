/* PoE2 passive tree model, built from GGG's export
   (https://github.com/grindinggear/poe2-skilltree-export, tag 1.0.0).

   Only the main tree is a graph here. Ascendancy trees, the decorative
   "mastery" group centres and the synthetic root are left out: routes never
   pass through them, and keeping them out of the adjacency is what stops the
   solver from walking class start -> ascendancy start -> somewhere else. */

export interface RawP2Node {
  skill?: number;
  name?: string;
  icon?: string;
  stats?: string[];
  isNotable?: boolean;
  isKeystone?: boolean;
  isMastery?: boolean;
  isJewelSocket?: boolean;
  isBlighted?: boolean;
  isGenericAttribute?: boolean;
  ascendancyId?: string;
  classStartIndex?: number[];
  unlockConstraint?: { nodes: number[]; ascendancy?: string };
  group?: number;
  orbit?: number;
  x?: number;
  y?: number;
  out?: string[];
  in?: string[];
  connections?: { to: string; orbit: number; orbitX?: number; orbitY?: number }[];
}

export interface RawP2Tree {
  classes: {
    name: string;
    overridePairs?: Record<string, number>;
    ascendancies?: { id: string; name: string }[];
  }[];
  groups: Record<string, { x: number; y: number }>;
  nodes: Record<string, RawP2Node>;
  skillOverrides: Record<string, { name?: string; icon?: string; stats?: string[] }>;
}

export type P2Kind = 'normal' | 'notable' | 'keystone' | 'jewel' | 'attribute' | 'start';

export interface P2Node {
  idx: number;
  id: string;
  name: string;
  icon: string;
  stats: string[];
  kind: P2Kind;
  x: number;
  y: number;
  /** draw / hit radius in tree units */
  r: number;
  /** class indices this start node belongs to (start nodes only) */
  classes: number[];
  /** ascendancy id that must be chosen for this node to be allocatable */
  needsAscendancy?: string;
  /** node indices that must be allocated before this one can be */
  needsNodes: number[];
  searchText: string;
}

export interface P2Edge {
  a: number;
  b: number;
  arc: null | { cx: number; cy: number; r: number; a0: number; a1: number; ccw: boolean };
}

export interface P2Class {
  index: number;
  name: string;
  startIdx: number;
  ascendancies: { id: string; name: string }[];
  /** node id -> override key in skillOverrides */
  overrides: Map<string, string>;
}

export interface P2Tree {
  raw: RawP2Tree;
  nodes: P2Node[];
  byId: Map<string, P2Node>;
  edges: P2Edge[];
  offsets: Int32Array;
  adjacency: Int32Array;
  classes: P2Class[];
  startIdx: number[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const RADIUS: Record<P2Kind, number> = {
  normal: 38,
  attribute: 38,
  notable: 58,
  keystone: 82,
  jewel: 58,
  start: 150,
};

function kindOf(r: RawP2Node): P2Kind {
  if (r.classStartIndex) return 'start';
  if (r.isKeystone) return 'keystone';
  if (r.isNotable) return 'notable';
  if (r.isJewelSocket) return 'jewel';
  if (r.isGenericAttribute) return 'attribute';
  return 'normal';
}

/** "[Hit|Hits] with [Minion|Minions]" -> "Hits with Minions" */
export function stripMarkup(s: string): string {
  return s.replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, '$1');
}

function isMain(id: string, r: RawP2Node | undefined): r is RawP2Node {
  if (!r || id === 'root') return false;
  if (r.ascendancyId || r.isMastery) return false;
  // Blighted ("Sinister") sockets exist only through a unique; they have no links.
  if (r.isBlighted && !(r.out?.length || r.in?.length)) return false;
  return r.x !== undefined && r.y !== undefined;
}

export function buildP2Tree(raw: RawP2Tree): P2Tree {
  const nodes: P2Node[] = [];
  const byId = new Map<string, P2Node>();
  for (const id of Object.keys(raw.nodes)) {
    const r = raw.nodes[id];
    if (!isMain(id, r)) continue;
    const kind = kindOf(r);
    const stats = (r.stats ?? []).map(stripMarkup);
    const name = stripMarkup(r.name ?? id);
    const node: P2Node = {
      idx: nodes.length,
      id,
      name,
      icon: r.icon ?? '',
      stats,
      kind,
      x: r.x!,
      y: r.y!,
      r: RADIUS[kind],
      classes: r.classStartIndex ?? [],
      needsAscendancy: r.unlockConstraint?.ascendancy,
      needsNodes: [],
      searchText: [name, ...stats].join('\n').toLowerCase(),
    };
    nodes.push(node);
    byId.set(id, node);
  }
  // Prerequisites that are ascendancy nodes are covered by needsAscendancy
  // (picking the ascendancy is taken to mean it is fully ascended); only
  // main-tree prerequisites become extra required nodes.
  for (const n of nodes) {
    for (const req of raw.nodes[n.id].unlockConstraint?.nodes ?? []) {
      const dep = byId.get(String(req));
      if (dep) n.needsNodes.push(dep.idx);
    }
  }

  const explicitArcs = new Map<string, { cx: number; cy: number }>();
  for (const n of nodes) {
    for (const c of raw.nodes[n.id].connections ?? []) {
      if (!c.orbit || c.orbitX === undefined || c.orbitY === undefined) continue;
      const centre = { cx: c.orbitX, cy: c.orbitY };
      explicitArcs.set(`${n.id}>${c.to}`, centre);
      explicitArcs.set(`${c.to}>${n.id}`, centre);
    }
  }

  const edges: P2Edge[] = [];
  const seen = new Set<string>();
  const neighbours: number[][] = nodes.map(() => []);
  for (const a of nodes) {
    const r = raw.nodes[a.id];
    for (const to of [...(r.out ?? []), ...(r.in ?? [])]) {
      const b = byId.get(to);
      if (!b || b === a) continue;
      const key = a.idx < b.idx ? `${a.idx}-${b.idx}` : `${b.idx}-${a.idx}`;
      if (seen.has(key)) continue;
      seen.add(key);
      neighbours[a.idx].push(b.idx);
      neighbours[b.idx].push(a.idx);
      edges.push({ a: a.idx, b: b.idx, arc: arcFor(a, b, explicitArcs.get(`${a.id}>${b.id}`)) });
    }
  }

  const offsets = new Int32Array(nodes.length + 1);
  for (let i = 0; i < nodes.length; i++) offsets[i + 1] = offsets[i] + neighbours[i].length;
  const adjacency = new Int32Array(offsets[nodes.length]);
  for (let i = 0; i < nodes.length; i++) adjacency.set(neighbours[i], offsets[i]);

  const startIdx: number[] = [];
  const classStart = new Map<number, number>();
  for (const n of nodes) {
    if (n.kind !== 'start') continue;
    startIdx.push(n.idx);
    for (const c of n.classes) classStart.set(c, n.idx);
  }
  const classes: P2Class[] = raw.classes.map((c, index) => ({
    index,
    name: c.name,
    startIdx: classStart.get(index) ?? -1,
    ascendancies: (c.ascendancies ?? []).map((a) => ({ id: a.id, name: a.name })),
    overrides: new Map(Object.entries(c.overridePairs ?? {}).map(([k, v]) => [k, String(v)])),
  }));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - 300);
    minY = Math.min(minY, n.y - 300);
    maxX = Math.max(maxX, n.x + 300);
    maxY = Math.max(maxY, n.y + 300);
  }

  return {
    raw,
    nodes,
    byId,
    edges,
    offsets,
    adjacency,
    classes,
    startIdx,
    bounds: { minX, minY, maxX, maxY },
  };
}

function arcFor(
  a: P2Node,
  b: P2Node,
  centre: { cx: number; cy: number } | undefined,
): P2Edge['arc'] {
  if (!centre) return null;
  const ang0 = Math.atan2(a.y - centre.cy, a.x - centre.cx);
  const ang1 = Math.atan2(b.y - centre.cy, b.x - centre.cx);
  let delta = ang1 - ang0;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  return {
    cx: centre.cx,
    cy: centre.cy,
    r: Math.hypot(a.x - centre.cx, a.y - centre.cy),
    a0: ang0,
    a1: ang0 + delta,
    ccw: delta < 0,
  };
}

export interface PlanRules {
  /** class index; its start node is the root of the tree */
  classIndex: number;
  /** chosen ascendancy id, or '' */
  ascendancy: string;
}

/**
 * What the solver must avoid for this class/ascendancy, and the full terminal
 * list once every target's prerequisites are added.
 *
 * - Other classes' start nodes are never passable.
 * - Nodes locked to another (or no) ascendancy are blocked.
 * - A node with main-tree prerequisites is blocked as a pass-through unless all
 *   of them are already required — otherwise the route could "use" a node the
 *   game would refuse to allocate.
 */
export function planConstraints(
  tree: P2Tree,
  rules: PlanRules,
  targets: number[],
  excluded: number[],
): { terminals: number[]; blocked: number[]; invalidTargets: number[] } {
  const cls = tree.classes[rules.classIndex];
  const start = cls.startIdx;
  const required = new Set<number>([start]);
  const stack = [...targets];
  const invalidTargets: number[] = [];
  while (stack.length) {
    const v = stack.pop()!;
    if (required.has(v)) continue;
    const n = tree.nodes[v];
    if (n.needsAscendancy && n.needsAscendancy !== rules.ascendancy) {
      invalidTargets.push(v);
      continue;
    }
    if (n.kind === 'start') {
      invalidTargets.push(v);
      continue;
    }
    required.add(v);
    stack.push(...n.needsNodes);
  }
  const blocked = new Set<number>(excluded);
  for (const s of tree.startIdx) if (s !== start) blocked.add(s);
  for (const n of tree.nodes) {
    if (n.needsAscendancy && n.needsAscendancy !== rules.ascendancy) blocked.add(n.idx);
    if (n.needsNodes.length && !n.needsNodes.every((d) => required.has(d))) blocked.add(n.idx);
  }
  for (const t of required) blocked.delete(t);
  return { terminals: [...required], blocked: [...blocked], invalidTargets };
}
