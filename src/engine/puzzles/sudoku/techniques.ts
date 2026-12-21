import { call } from '#game';
import type { Candidates } from './candidates';

type TechniqueName = 'nakedSingle' | 'hiddenSingle' | 'lockedCandidates' | 'nakedPair'
  | 'hiddenPair' | 'nakedTriple' | 'hiddenTriple' | 'xWing';

interface Step {
  technique: TechniqueName;
  placements: { index: number; digit: number }[];
  eliminations: { index: number; digit: number }[];
}

function technique(name: TechniqueName) {
  return (grid: number[], candidates: Candidates): Step | null => {
    const cand = candidates.map((digits) => [...digits]);
    return call('sudokuStep', [{ grid, cand }, name]);
  };
}

export const nakedSingle = technique('nakedSingle');
export const hiddenSingle = technique('hiddenSingle');
export const lockedCandidates = technique('lockedCandidates');
export const nakedPair = technique('nakedPair');
export const hiddenPair = technique('hiddenPair');
export const nakedTriple = technique('nakedTriple');
export const hiddenTriple = technique('hiddenTriple');
export const xWing = technique('xWing');
