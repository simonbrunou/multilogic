import type { Difficulty } from '../../core/types';
import { candidate } from '../../core/generate';
import { advance, type PRNG } from '../../core/prng';
import type { GrecoLatinInstance } from './types';

export function buildSquare(n: number, prng: PRNG): number[] | null {
  return advance(prng, 'grecoSquare', [n, prng.words]);
}

export function generateForDifficulty(prng: PRNG, target: Difficulty, n = 5) {
  const { instance, difficulty } = candidate<GrecoLatinInstance, null>('grecolatin', prng, target, [n, n]);
  return { instance, difficulty };
}
