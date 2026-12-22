import { call } from '#game';
import { context, technique } from '../../core/position';
import type { KakuroInstance } from './types';

interface RunConstraint { cells: number[]; target: number | null }

export function runPossibleDigits(run: RunConstraint, grid: number[]): Set<number> {
  const [possible] = call<number[][]>('kakuroChoices', [run, grid]);
  return new Set(possible);
}

export function runForcedDigits(run: RunConstraint, grid: number[]): Set<number> {
  const [, forced] = call<number[][]>('kakuroChoices', [run, grid]);
  return new Set(forced);
}

export const makeCtx = (inst: KakuroInstance) => context('kakuroPosition', inst);
export const forcedCell = technique<KakuroInstance>('kakuroStep', 1);
export const forcedDigit = technique<KakuroInstance>('kakuroStep', 2);
export const comboElimination = technique<KakuroInstance>('kakuroStep', 3);

export function isSolved({ inst, grid, cand }: ReturnType<typeof makeCtx>): boolean {
  return call('kakuroSolved', [inst, { grid, cand: cand.map((digits) => [...digits]) }]);
}
