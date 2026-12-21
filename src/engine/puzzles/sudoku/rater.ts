import { call } from '#game';
import type { TechniqueTrace } from '../../core/technique-rating';
import { sudoku } from './index';

export const { rate } = sudoku;

export function solveWithTechniques(givens: number[]): TechniqueTrace {
  return call('sudokuTrace', givens);
}
