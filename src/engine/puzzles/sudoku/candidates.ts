import { call } from '#game';

const layout = call<{ units: number[][]; peers: number[][] }>('sudokuLayout', undefined);
export const UNITS: readonly number[][] = layout.units;
export const ROWS = UNITS.slice(0, 9);
export const COLS = UNITS.slice(9, 18);
export const BOXES = UNITS.slice(18);
export const PEERS: readonly number[][] = layout.peers;

export type Candidates = Set<number>[];

export function computeCandidates(grid: number[]): Candidates {
  return call<number[][]>('sudokuCandidates', grid).map((digits) => new Set(digits));
}
