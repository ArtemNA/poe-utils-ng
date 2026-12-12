/**
 * Gate for the local PoE2 tree route planner.
 *
 * For random target sets on the real PoE2 graph it checks that every returned
 * tree (1) contains every terminal, (2) is connected, (3) avoids blocked nodes,
 * (4) carries the prerequisites of constrained targets, and (5) for small
 * target counts, matches the exact Dreyfus-Wagner optimum. For larger counts it
 * reports how the 5-seed pool compares with a single seed.
 *
 * Run: node scripts/poe2tree-check.mjs [--break]
 *   --break  corrupts one result on purpose, to prove the gate can fail.
 */
import { build } from 'esbuild';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'node_modules', '.poe2tree-check');
const BREAK = process.argv.includes('--break');

await mkdir(tmp, { recursive: true });
for (const [entry, out] of [
  ['src/app/tools/atlas/steiner.ts', 'steiner.mjs'],
  ['src/app/tools/atlas/graph.ts', 'graph.mjs'],
  ['src/app/tools/poe2tree/poe2-data.ts', 'poe2-data.mjs'],
]) {
  await build({
    entryPoints: [path.join(root, entry)],
    outfile: path.join(tmp, out),
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    logLevel: 'error',
  });
}
const { solveSteiner } = await import(pathToFileURL(path.join(tmp, 'steiner.mjs')).href);
const { withoutBlocked } = await import(pathToFileURL(path.join(tmp, 'graph.mjs')).href);
const { buildP2Tree, planConstraints } = await import(
  pathToFileURL(path.join(tmp, 'poe2-data.mjs')).href
);

const raw = JSON.parse(await readFile(path.join(root, 'public/assets/poe2tree/data.json'), 'utf8'));
const tree = buildP2Tree(raw);
const graph = { n: tree.nodes.length, offsets: tree.offsets, adjacency: tree.adjacency };
console.log(`nodes ${tree.nodes.length}, edges ${tree.edges.length}, starts ${tree.startIdx.length}`);

let s = 987654321;
const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 0x100000000);

const notables = tree.nodes.filter((n) => n.kind === 'notable' || n.kind === 'keystone');
const constrained = tree.nodes.filter((n) => n.needsNodes.length && !n.needsAscendancy);

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log('FAIL', msg);
};

function check(label, rules, targets, result, cons) {
  const set = new Set(result.nodes);
  if (BREAK && label === 'small#0') set.delete(cons.terminals[1]);
  for (const t of cons.terminals) if (!set.has(t)) fail(`${label}: terminal ${t} missing`);
  for (const b of cons.blocked) if (set.has(b)) fail(`${label}: blocked ${b} used`);
  for (const v of set) {
    for (const d of tree.nodes[v].needsNodes) {
      if (!set.has(d)) fail(`${label}: ${tree.nodes[v].name} without prerequisite`);
    }
  }
  const start = tree.classes[rules.classIndex].startIdx;
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const v = stack.pop();
    for (let e = tree.offsets[v]; e < tree.offsets[v + 1]; e++) {
      const u = tree.adjacency[e];
      if (set.has(u) && !seen.has(u)) {
        seen.add(u);
        stack.push(u);
      }
    }
  }
  if (seen.size !== set.size) fail(`${label}: not connected (${seen.size}/${set.size})`);
}

function solvePool(cons, heuristicMs, exactMs) {
  const mask = new Uint8Array(graph.n);
  for (const b of cons.blocked) mask[b] = 1;
  const g = withoutBlocked(graph, mask);
  const results = [];
  for (let w = 0; w < 5; w++) {
    results.push(
      solveSteiner(g, cons.terminals, {
        seed: 1000 + w * 7919,
        heuristicMs,
        exactMs: w === 0 ? exactMs : 0,
      }),
    );
  }
  return results;
}

function pick(n, rules) {
  const out = [];
  while (out.length < n) {
    const c = notables[(rnd() * notables.length) | 0];
    if (c.needsAscendancy && c.needsAscendancy !== rules.ascendancy) continue;
    if (!out.includes(c.idx)) out.push(c.idx);
  }
  return out;
}

// --- small instances: the pool must hit the proven optimum ----------------
let exactHits = 0;
let exactRuns = 0;
for (let i = 0; i < 12; i++) {
  const rules = { classIndex: (rnd() * 12) | 0, ascendancy: '' };
  const targets = pick(4 + (i % 5), rules);
  const cons = planConstraints(tree, rules, targets, []);
  const results = solvePool(cons, 150, 20000);
  const best = results.reduce((a, b) => (b.nodes.length < a.nodes.length ? b : a));
  for (const r of results) check(`small#${i}`, rules, targets, r, cons);
  if (results[0].optimal) {
    exactRuns++;
    if (best.cost === results[0].cost) exactHits++;
    else fail(`small#${i}: pool ${best.cost} vs exact ${results[0].cost}`);
    if (Math.min(...results.slice(1).map((r) => r.cost)) !== results[0].cost) {
      console.log(
        `  note small#${i}: heuristic workers ${results.slice(1).map((r) => r.cost)} vs optimum ${results[0].cost}`,
      );
    }
  }
}
console.log(`exact checks: ${exactHits}/${exactRuns} pool == optimum`);

// --- constrained targets pull in prerequisites --------------------------------
for (const [i, n] of constrained.slice(0, 6).entries()) {
  const rules = { classIndex: i * 2, ascendancy: '' };
  const cons = planConstraints(tree, rules, [n.idx], []);
  const results = solvePool(cons, 100, 0);
  for (const r of results) check(`constrained#${i} ${n.name}`, rules, [n.idx], r, cons);
}

// --- exclusions are respected ------------------------------------------------
{
  const rules = { classIndex: 1, ascendancy: '' };
  const targets = pick(6, rules);
  const free = planConstraints(tree, rules, targets, []);
  const first = solvePool(free, 150, 0)[0];
  const excluded = first.nodes.filter((v) => !free.terminals.includes(v)).slice(0, 3);
  const cons = planConstraints(tree, rules, targets, excluded);
  for (const r of solvePool(cons, 150, 0)) check('excluded', rules, targets, r, cons);
}

// --- large instances: pool vs single seed -------------------------------------
for (let i = 0; i < 3; i++) {
  const rules = { classIndex: (rnd() * 12) | 0, ascendancy: '' };
  const targets = pick(25, rules);
  const cons = planConstraints(tree, rules, targets, []);
  const t0 = performance.now();
  const results = solvePool(cons, 1500, 0);
  for (const r of results) check(`large#${i}`, rules, targets, r, cons);
  const costs = results.map((r) => r.cost);
  console.log(
    `large#${i}: ${cons.terminals.length} terminals, worker costs ${costs.join(' ')}, best ${Math.min(...costs)}, ${Math.round(performance.now() - t0)} ms sequential`,
  );
}

console.log(failures ? `RED: ${failures} failure(s)` : 'GREEN');
process.exit(failures ? 1 : 0);
