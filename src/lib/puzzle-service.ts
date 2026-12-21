import { call } from '#game';
import { seedUnits } from '../engine/core/seed';
import type { Difficulty, PuzzleType } from '../engine/core/types';
import type { CancelRequest, WorkerRequest, WorkerResponse } from '../worker/protocol';

export interface Transport {
  post(req: WorkerRequest): void;
  onMessage(handler: (res: WorkerResponse) => void): void;
  /** Fatal transport failure (e.g. the worker script can't load — offline before it was cached). */
  onError?(handler: () => void): void;
  dispose?(): void;
}

interface BakedPuzzle {
  type: string;
  requested: Difficulty;
  achieved: Difficulty;
  instance: string;
  solution: string;
}
export interface Bundle {
  engineVersion: number;
  puzzles: BakedPuzzle[];
}

export interface PuzzleResult {
  instance: string;
  solution: string;
  achievedDifficulty: Difficulty;
  source: 'live' | 'baked';
}

interface ServiceOpts {
  timeoutMs?: number;
  bundle?: Bundle | null;
}

export function pickFromBundle(
  bundle: Bundle | null | undefined,
  puzzle: PuzzleType,
  difficulty: Difficulty,
  seed: string
): PuzzleResult | null {
  if (!bundle) return null;
  const entries = bundle.puzzles.map(p => [p.type, p.achieved]);
  const index = call<number | null>('fallback', [entries, puzzle, difficulty, seedUnits(seed)]);
  if (index === null) return null;
  const pick = bundle.puzzles[index];
  return { instance: pick.instance, solution: pick.solution, achievedDifficulty: pick.achieved, source: 'baked' };
}

export function createPuzzleService(transport: Transport, opts: ServiceOpts = {}) {
  let nextId = 1;
  const pending = new Map<number, (res: WorkerResponse) => void>();
  transport.onMessage((res) => {
    const h = pending.get(res.id);
    if (h) h(res);
  });
  // If the worker itself fails (notably: an offline cold start where its chunk was never cached),
  // fail every in-flight request now so they fall back to the baked bundle immediately instead of
  // hanging until the per-request timeout.
  transport.onError?.(() => {
    for (const [id, h] of [...pending]) h({ kind: 'error', id, message: 'puzzle worker unavailable' });
  });

  function request(puzzle: PuzzleType, difficulty: Difficulty, seed: string, signal?: AbortSignal): Promise<PuzzleResult> {
    const id = nextId++;
    return new Promise<PuzzleResult>((resolve, reject) => {
      signal?.throwIfAborted();

      function finish() {
        pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }

      function cancel() {
        finish();
        const message: CancelRequest = { kind: 'cancel', id };
        try { transport.post(message); } catch { /* worker already gone */ }
      }

      function abort() {
        cancel();
        reject(signal?.reason);
      }

      function fallback(error: unknown) {
        try {
          const fb = pickFromBundle(opts.bundle, puzzle, difficulty, seed);
          if (fb) resolve(fb); else reject(error);
        } catch (e) {
          reject(e);
        }
      }

      const timer = setTimeout(() => {
        cancel();
        fallback(new Error('generation timed out and no fallback bundle is available'));
      }, opts.timeoutMs ?? 5000);
      signal?.addEventListener('abort', abort, { once: true });
      pending.set(id, (res) => {
        if (res.kind === 'progress') return;
        finish();
        if (res.kind === 'result') {
          resolve({ instance: res.instance, solution: res.solution, achievedDifficulty: res.achievedDifficulty, source: 'live' });
        } else {
          fallback(new Error(res.message));
        }
      });
      try {
        transport.post({ kind: 'generate', id, puzzle, difficulty, seed });
      } catch (error) {
        finish();
        fallback(error);
      }
    });
  }

  return { request };
}
