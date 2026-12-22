import { yakuso } from './index';
import type { YakusoInstance } from './types';
import { call } from '#game';

export const { solveComplete } = yakuso;

export function effortToSolve(inst: YakusoInstance, cap = Infinity): number {
  return call<number | null>('yakusoEffort', [inst, cap]) ?? Infinity;
}
