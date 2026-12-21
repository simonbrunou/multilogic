import type { DeductionPuzzle, RenderModel } from '../../core/types';
import { deduction } from '../../core/generate';
import type { KakuroInstance, KakuroState, KakuroMove, KakuroSolution } from './types';
import { serializeInstance, deserializeInstance, serializeSolution, deserializeSolution } from './rules';

function render(inst: KakuroInstance, state: KakuroState): RenderModel {
  return { kind: 'kakuro', width: inst.width, height: inst.height, black: inst.black, clues: inst.clues, cells: state.cells };
}

export const kakuro = {
  ...deduction<KakuroInstance>('kakuro'),
  render,
  serializeInstance,
  deserializeInstance,
  serializeSolution,
  deserializeSolution
} satisfies DeductionPuzzle<KakuroInstance, KakuroState, KakuroMove, KakuroSolution>;
