/// <reference lib="webworker" />
import type { ResultResponse, WorkerRequest, WorkerResponse } from './protocol';

// Install the listener synchronously. A top-level await for Wasm can lose
// the first message posted immediately after the worker is constructed.
const controllers = new Map<number, AbortController>();

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.kind === 'cancel') { controllers.get(req.id)?.abort(); controllers.delete(req.id); return; }
  const ctrl = new AbortController();
  controllers.set(req.id, ctrl);
  try {
    if (req.puzzle === 'yakuso' || req.puzzle === 'tectonic' || req.puzzle === 'grecolatin') {
      const { call } = await import('#game');
      if (ctrl.signal.aborted) return;
      const board = call<Omit<ResultResponse, 'kind' | 'id'>>('generate', [req.puzzle, req.difficulty, req.seed]);
      const msg: ResultResponse = { kind: 'result', id: req.id, ...board };
      self.postMessage(msg);
      return;
    }
    const { getModule } = await import('../engine/puzzles/registry');
    const { createPrng } = await import('../engine/core/prng');
    const mod = getModule(req.puzzle);
    const res = await mod.generate({ difficulty: req.difficulty, prng: createPrng(req.seed), signal: ctrl.signal });
    const msg: WorkerResponse = {
      kind: 'result',
      id: req.id,
      instance: mod.serializeInstance(res.instance),
      solution: res.solution !== null && res.solution !== undefined ? mod.serializeSolution(res.solution) : '',
      achievedDifficulty: res.achievedDifficulty
    };
    if (!ctrl.signal.aborted) self.postMessage(msg);
  } catch (err) {
    if (!ctrl.signal.aborted) self.postMessage({ kind: 'error', id: req.id, message: err instanceof Error ? err.message : 'generation failed' } satisfies WorkerResponse);
  } finally {
    controllers.delete(req.id);
  }
};
