import type { KakuroInstance } from '../../engine/puzzles/kakuro/types';
import { UndoableGame } from './base-game';

export class KakuroGame extends UndoableGame<KakuroInstance> {
  constructor(instance: KakuroInstance, solution: number[]) {
    super('kakuro', instance, solution);
  }
}
