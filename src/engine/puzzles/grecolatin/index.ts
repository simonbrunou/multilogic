import { call } from '#game';
import { puzzle } from '../../core/generate';
import type { ConstructionPuzzle, RenderModel, ConstructionResult } from '../../core/types';
import type { GrecoLatinInstance, GrecoLatinSolution, GrecoLatinState, GrecoLatinMove } from './types';
import { validateGrid, serializeInstance, deserializeInstance, serializeSolution, deserializeSolution } from './rules';

function validate(inst: GrecoLatinInstance, state: GrecoLatinState): ConstructionResult {
  const cells = call<number[]>('grecoMerge', [inst, state.cells]);
  const { complete, valid, score } = validateGrid(inst.n, cells);
  return { complete, valid, score };
}

function render(inst: GrecoLatinInstance, state: GrecoLatinState): RenderModel {
  return { kind: 'grecolatin', n: inst.n, digitClues: inst.digitClues, letterClues: inst.letterClues, cells: state.cells };
}

export const grecolatin = {
  ...puzzle<GrecoLatinInstance, GrecoLatinSolution>('grecolatin'),
  kind: 'construction',
  validate,
  render,
  serializeInstance,
  deserializeInstance,
  serializeSolution,
  deserializeSolution
} satisfies ConstructionPuzzle<GrecoLatinInstance, GrecoLatinState, GrecoLatinMove>;
