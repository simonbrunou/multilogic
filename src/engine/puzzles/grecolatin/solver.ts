import { call } from '#game';
import type { SolveResult } from '../../core/types';
import type { GrecoLatinInstance, GrecoLatinSolution } from './types';

export function solveComplete(instance: GrecoLatinInstance, limit = 2): SolveResult<GrecoLatinSolution> {
  return call('solve', [{ type: 'grecolatin', instance }, limit]);
}
