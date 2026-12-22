import type { DeductionPuzzle, RenderModel } from '../../core/types';
import { deduction } from '../../core/generate';
import type { SudokuInstance, SudokuState, SudokuMove, SudokuSolution } from './types';
import { gridFromString, gridToString } from './rules';

function render(instance: SudokuInstance, state: SudokuState): RenderModel {
  return { kind: 'grid9', givens: instance.givens, cells: state.cells };
}

export const sudoku = {
  ...deduction<SudokuInstance>('sudoku'),
  render,
  serializeInstance: (i: SudokuInstance) => gridToString(i.givens),
  deserializeInstance: (s: string): SudokuInstance => ({ givens: gridFromString(s) }),
  serializeSolution: gridToString,
  deserializeSolution: gridFromString
} satisfies DeductionPuzzle<SudokuInstance, SudokuState, SudokuMove, SudokuSolution>;
