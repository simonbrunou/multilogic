import type { TectonicInstance } from './types';
import { call } from '#game';

export function cellsByRegion(regions: number[]): Record<number, number[]> {
  return call('tectonicGroups', regions);
}

export function regionSizes(inst: TectonicInstance): Record<number, number> {
  const regions = cellsByRegion(inst.regions);
  return Object.fromEntries(Object.entries(regions).map(([id, cells]) => [id, cells.length]));
}

export function kingNeighbors(index: number, width: number, height: number): number[] {
  return call('kingNeighbors', [index, width, height]);
}

export function serializeInstance(inst: TectonicInstance): string { return JSON.stringify(inst); }
export function deserializeInstance(s: string): TectonicInstance { return JSON.parse(s) as TectonicInstance; }
export function serializeSolution(sol: number[]): string { return sol.join(','); }
export function deserializeSolution(s: string): number[] { return s.split(',').map(Number); }
