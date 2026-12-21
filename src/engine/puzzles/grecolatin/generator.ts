import type { Difficulty } from '../../core/types';
import { build } from '../../core/generate';
import { advance, type PRNG } from '../../core/prng';
import type { GrecoLatinInstance, GrecoLatinSolution } from './types';

export function buildSquare(n: number, prng: PRNG): number[] | null {
  return advance(prng, 'grecoSquare', [n, prng.words]);
}

export function generateForDifficulty(prng: PRNG, target: Difficulty, n = 5) {
  const { instance, difficulty } = build<GrecoLatinInstance, GrecoLatinSolution>({ kind: 'grecolatin', order: n }, prng, target);
  return { instance, difficulty };
}
