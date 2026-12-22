import type { DeductionPuzzle, RenderModel } from '../../core/types';
import { deduction } from '../../core/generate';
import type { TectonicInstance, TectonicState, TectonicMove, TectonicSolution } from './types';
import { serializeInstance, deserializeInstance, serializeSolution, deserializeSolution } from './rules';

function render(inst: TectonicInstance, state: TectonicState): RenderModel {
  return { kind: 'tectonic', width: inst.width, height: inst.height, regions: inst.regions, givens: inst.givens, cells: state.cells };
}

export const tectonic = {
  ...deduction<TectonicInstance>('tectonic'),
  render,
  serializeInstance,
  deserializeInstance,
  serializeSolution,
  deserializeSolution
} satisfies DeductionPuzzle<TectonicInstance, TectonicState, TectonicMove, TectonicSolution>;
