import { call } from '#game';
import type { GrecoLatinInstance } from './types';
import { grecolatin } from './index';

export const { getHint } = grecolatin;

export function hintCell(inst: GrecoLatinInstance, cells: number[]): { index: number; a: number | null; b: number | null } | null {
  return call('grecoHint', [inst, cells]);
}
