import type { SudokuInstance } from '../engine/puzzles/sudoku/types';
import { UndoableGame } from './play/base-game';

export class SudokuGame extends UndoableGame<SudokuInstance> {
  get givens(): number[] { return this.instance.givens; }

  constructor(givens: number[], solution: number[], initialCells?: number[], initialNotes?: [number, number[]][]) {
    super('sudoku', { givens }, solution);
    if (initialCells || initialNotes) this.restore(initialCells ?? givens, initialNotes ?? []);
  }
}
