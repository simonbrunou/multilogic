/// <reference lib="webworker" />
import { seedUnits } from '../engine/core/seed';
import type { ErrorResponse, ResultResponse, WorkerRequest } from './protocol';

// Install the listener synchronously. A top-level await for Wasm can lose
// the first message posted immediately after the worker is constructed.
const controllers = new Map<number, AbortController>();

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.kind === 'cancel') { controllers.get(req.id)?.abort(); controllers.delete(req.id); return; }
  const ctrl = new AbortController();
  controllers.set(req.id, ctrl);
  try {
    const { call } = await import('#game');
    if (ctrl.signal.aborted) return;
    const board = call<Omit<ResultResponse, 'kind' | 'id'>>('generate', [
      req.puzzle, req.difficulty, seedUnits(req.seed)
    ]);
    const msg: ResultResponse = { kind: 'result', id: req.id, ...board };
    self.postMessage(msg);
  } catch (err) {
    if (ctrl.signal.aborted) return;
    const message = err instanceof Error ? err.message : 'generation failed';
    self.postMessage({ kind: 'error', id: req.id, message } satisfies ErrorResponse);
  } finally {
    controllers.delete(req.id);
  }
};
