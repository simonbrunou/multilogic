import { build } from '../../core/generate';
import type { Difficulty } from '../../core/types';
import type { PRNG } from '../../core/prng';
import type { SudokuInstance } from './types';

export function generateForDifficulty(prng: PRNG, target: Difficulty) {
  const { instance, solution, difficulty } = build<SudokuInstance>({ kind: 'sudokuCandidate' }, prng, target);
  return { givens: instance.givens, solution, difficulty };
}
