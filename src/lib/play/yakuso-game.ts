import type { YakusoInstance } from '../../engine/puzzles/yakuso/types';
import { UndoableGame } from './base-game';

// Version 3 stores a blank as 0 and distinguishes both kinds of cross.
export const MARKED_ZERO = -1;
export const AUTO_ZERO = -2;

export class YakusoGame extends UndoableGame<YakusoInstance> {
  constructor(instance: YakusoInstance, solution: number[]) {
    super('yakuso', instance, solution);
  }

  isLocked(index: number): boolean { return this.cells[index] === AUTO_ZERO; }
}
