import type { KakuroInstance, KakuroClue } from './types';
import { call } from '#game';

export interface Run { cells: number[]; clueIndex: number; dir: 'h' | 'v' }

export function horizontalRuns(width: number, height: number, black: boolean[]): Run[] {
  return call('kakuroRuns', [width, height, black, 'h']);
}

export function verticalRuns(width: number, height: number, black: boolean[]): Run[] {
  return call('kakuroRuns', [width, height, black, 'v']);
}

export function allRuns({ width, height, black }: KakuroInstance): Run[] {
  return [...horizontalRuns(width, height, black), ...verticalRuns(width, height, black)];
}

export function deriveClues(inst: KakuroInstance, sol: number[]): (KakuroClue | null)[] {
  return call('kakuroClues', [inst, sol]);
}

export function serializeInstance(inst: KakuroInstance): string { return JSON.stringify(inst); }
export function deserializeInstance(s: string): KakuroInstance { return JSON.parse(s) as KakuroInstance; }
export function serializeSolution(sol: number[]): string { return sol.join(','); }
export function deserializeSolution(s: string): number[] { return s.split(',').map(Number); }
