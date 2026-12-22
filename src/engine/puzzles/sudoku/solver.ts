import { sudoku } from './index';
import type { SudokuInstance, SudokuSolution } from './types';

export const { solveComplete } = sudoku;

export function solveOne(instance: SudokuInstance): SudokuSolution | null {
  return solveComplete(instance, 1).solution;
}
