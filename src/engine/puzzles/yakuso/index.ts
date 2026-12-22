import type { DeductionPuzzle, RenderModel } from '../../core/types';
import { deduction } from '../../core/generate';
import type { YakusoInstance, YakusoState, YakusoMove, YakusoSolution } from './types';
import { serializeInstance, deserializeInstance, serializeSolution, deserializeSolution } from './rules';

function render(inst: YakusoInstance, state: YakusoState): RenderModel {
  return { kind: 'yakuso', rows: inst.rows, cols: inst.cols, totals: inst.totals, clues: inst.clues, cells: state.cells };
}

export const yakuso = {
  ...deduction<YakusoInstance>('yakuso'),
  render,
  serializeInstance,
  deserializeInstance,
  serializeSolution,
  deserializeSolution
} satisfies DeductionPuzzle<YakusoInstance, YakusoState, YakusoMove, YakusoSolution>;
