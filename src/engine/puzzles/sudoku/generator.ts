import { candidate } from '../../core/generate';
import type { Difficulty } from '../../core/types';
import type { PRNG } from '../../core/prng';
import type { SudokuInstance } from './types';

export function generateForDifficulty(prng: PRNG, target: Difficulty) {
  const { instance, solution, difficulty } = candidate<SudokuInstance>('sudoku', prng, target);
  return { givens: instance.givens, solution, difficulty };
}
