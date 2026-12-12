/* One of several identical solver workers for the PoE2 tree. Each run gets its
   own seed, so the pool explores different random restarts in parallel; the
   page keeps whichever tree is smallest. One of them is also given time for
   the exact Dreyfus-Wagner pass, which can prove a result optimal.
   No `/// <reference lib="webworker" />` on purpose — see atlas/solver.worker.ts. */
import { withoutBlocked, type Graph } from '../atlas/graph';
import { solveSteiner, type SteinerResult } from '../atlas/steiner';

export type P2SolverRequest =
  | { type: 'init'; n: number; offsets: ArrayBuffer; adjacency: ArrayBuffer }
  | {
      type: 'solve';
      id: number;
      terminals: number[];
      blocked: number[];
      seed: number;
      heuristicMs: number;
      exactMs: number;
    };

export type P2SolverResponse =
  | { type: 'progress'; id: number; phase: string; fraction: number }
  | { type: 'result'; id: number; result: SteinerResult };

let graph: Graph | null = null;

addEventListener('message', (ev: MessageEvent<P2SolverRequest>) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    graph = {
      n: msg.n,
      offsets: new Int32Array(msg.offsets),
      adjacency: new Int32Array(msg.adjacency),
    };
    return;
  }
  if (!graph) return;
  const mask = new Uint8Array(graph.n);
  for (const v of msg.blocked) mask[v] = 1;
  for (const t of msg.terminals) mask[t] = 0;
  const search = msg.blocked.length ? withoutBlocked(graph, mask) : graph;
  let lastPost = 0;
  const result = solveSteiner(search, msg.terminals, {
    heuristicMs: msg.heuristicMs,
    exactMs: msg.exactMs,
    seed: msg.seed,
    onProgress: (phase, fraction) => {
      const t = performance.now();
      if (t - lastPost < 100 && fraction < 1) return;
      lastPost = t;
      post({ type: 'progress', id: msg.id, phase, fraction });
    },
  });
  post({ type: 'result', id: msg.id, result });
});

function post(m: P2SolverResponse): void {
  (self as unknown as Worker).postMessage(m);
}
