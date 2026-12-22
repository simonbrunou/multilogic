import { createPuzzleService, pickFromBundle, type Bundle, type PuzzleResult } from './puzzle-service';
import { createWorkerTransport } from './worker-transport';
import type { Difficulty, PuzzleType } from '../engine/core/types';

/** One worker per board. A failed worker may still have a cached bundle. */
export async function generateInstance(
  type: PuzzleType,
  difficulty: Difficulty,
  seed: string,
  timeoutMs: number,
  signal: AbortSignal
): Promise<PuzzleResult> {
  signal.throwIfAborted();
  try {
    const transport = createWorkerTransport();
    try {
      return await createPuzzleService(transport, { timeoutMs }).request(type, difficulty, seed, signal);
    } finally {
      transport.dispose?.();
    }
  } catch (error) {
    signal.throwIfAborted();
    const response = await fetch('/puzzles.bundle.json', { signal });
    if (!response.ok) throw error;
    const bundle: Bundle = await response.json();
    const baked = pickFromBundle(bundle, type, difficulty, seed);
    if (!baked) throw error;
    return baked;
  }
}
