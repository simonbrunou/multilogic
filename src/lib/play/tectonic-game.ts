import type { TectonicInstance } from '../../engine/puzzles/tectonic/types';
import { UndoableGame } from './base-game';

export class TectonicGame extends UndoableGame<TectonicInstance> {
  constructor(instance: TectonicInstance, solution: number[]) {
    super('tectonic', instance, solution);
  }
}
