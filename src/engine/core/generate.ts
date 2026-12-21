import { call } from '#game';
import type { Difficulty, GenArgs, GenResult, Hint, MoveResult, PuzzleType, SolveResult } from './types';
import { advance, type PRNG } from './prng';

export interface Generated<I, S = number[]> {
  instance: I;
  solution: S;
  difficulty: Difficulty;
}

type Outcome<T> = { Ok: T } | { Err: string };

/** A failed search can also consume draws. Advance before propagating its error. */
function build<T>(type: PuzzleType, prng: PRNG, band: Difficulty, single: boolean, size?: [number, number]): T {
  const result = advance<Outcome<T>>(prng, 'build', [type, prng.words, band, single, size]);
  if ('Err' in result) throw new Error(result.Err);
  return result.Ok;
}

export function candidate<I, S = number[]>(type: PuzzleType, prng: PRNG, band: Difficulty, size?: [number, number]): Generated<I, S> {
  return build(type, prng, band, true, size);
}

interface State { cells: number[] }
interface Move { index: number; value: number }

export function puzzle<I, S>(type: PuzzleType) {
  return {
    type,
    async generate({ prng, difficulty, signal }: GenArgs): Promise<GenResult<I, S>> {
      if (signal.aborted) throw new Error('generation aborted');
      const g = build<Generated<I, S>>(type, prng, difficulty, false);
      return { instance: g.instance, solution: g.solution, achievedDifficulty: g.difficulty, source: 'live' };
    },
    getHint(instance: I, { cells }: State): Hint | null {
      return call('hint', [{ type, instance }, cells]);
    },
    validateMove(instance: I, _state: State, move: Move): MoveResult {
      const reason = call<string | null>('invalid', [{ type, instance }, move]);
      return reason ? { ok: false, reason } : { ok: true };
    }
  };
}

export function deduction<I>(type: PuzzleType) {
  return {
    ...puzzle<I, number[]>(type),
    kind: 'deduction' as const,
    solveComplete(instance: I, limit = 2): SolveResult<number[]> {
      return call('solve', [{ type, instance }, limit]);
    },
    rate(instance: I): Difficulty {
      return call('rate', { type, instance });
    }
  };
}
