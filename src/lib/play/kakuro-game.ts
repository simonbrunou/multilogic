import type { KakuroInstance } from '../../engine/puzzles/kakuro/types';
import { UndoableGame } from './base-game';

export class KakuroGame extends UndoableGame<KakuroInstance> {
  get width(): number { return this.instance.width; }
  get height(): number { return this.instance.height; }

  constructor(instance: KakuroInstance, solution: number[]) {
    super('kakuro', instance, solution);
  }
}
