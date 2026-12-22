import type { YakusoInstance, YakusoSolution } from './types';
import { call } from '#game';

export function columnSums(grid: number[], rows: number, cols: number): number[] {
  return call('columnSums', [grid.slice(0, rows * cols), cols]);
}

export function totalCaps(inst: YakusoInstance): number[] {
  return call('yakusoCaps', inst);
}

export function totalsSatisfied(inst: YakusoInstance, sums: number[]): boolean {
  return call('yakusoSatisfied', [inst, sums]);
}

export function combinations<T>(arr: T[], k: number): T[][] {
  const indices = call<number[][]>('combinations', [arr.length, k]);
  return indices.map((set) => set.map((i) => arr[i]));
}

export function isCompleteSolution(inst: YakusoInstance, grid: number[]): boolean {
  return call('yakusoComplete', [inst, grid]);
}

export function serializeInstance(inst: YakusoInstance): string { return JSON.stringify(inst); }
export function deserializeInstance(s: string): YakusoInstance { return JSON.parse(s) as YakusoInstance; }
export function serializeSolution(sol: YakusoSolution): string { return sol.join(','); }
export function deserializeSolution(s: string): YakusoSolution { return s.split(',').map(Number); }
