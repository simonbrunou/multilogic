import { call } from '#game';
import type { GrecoLatinInstance } from '../../engine/puzzles/grecolatin/types';
import type { WireValidation } from '../../engine/puzzles/grecolatin/rules';

export type GrecoAction =
  | { kind: 'start' | 'undo' | 'hint' }
  | { kind: 'restore'; digits: number[]; letters: number[] }
  | { kind: 'clear'; index: number }
  | { kind: 'digit' | 'letter'; index: number; value: number };

export interface GrecoView {
  history: { cells: [number | null, number | null][] };
  cells: number[];
  result: WireValidation;
  canUndo: boolean;
  hint: number | null;
}

export function grecoStep(board: GrecoLatinInstance, prior: GrecoView | null, action: GrecoAction): GrecoView {
  const history = action.kind === 'start' ? null : prior?.history;
  return call('grecoPlay', [board, history, action]);
}
