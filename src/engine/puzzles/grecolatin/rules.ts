import { call } from '#game';
import type { GrecoLatinInstance, GrecoLatinSolution } from './types';

export const VALID_ORDERS = [3, 4, 5, 7, 8, 9];

export function encodePair(a: number, b: number, n: number): number {
  return a * n + b + 1;
}
export function decodePair(v: number, n: number): { a: number; b: number } | null {
  if (v === 0) return null;
  const c = v - 1;
  return { a: Math.floor(c / n), b: c % n };
}

export interface ValidationResult {
  complete: boolean;
  valid: boolean;
  score: number;
  conflicts: Set<number>;
}

export type WireValidation = Omit<ValidationResult, 'conflicts'> & { conflicts: number[] };

export function toValidation(result: WireValidation): ValidationResult {
  return { ...result, conflicts: new Set(result.conflicts) };
}

/** Validate a (possibly partial) grid: rows & cols Latin in both projections + globally distinct pairs. */
export function validateGrid(n: number, cells: number[]): ValidationResult {
  return toValidation(call('grecoValidate', [n, cells]));
}

export function serializeInstance(inst: GrecoLatinInstance): string { return JSON.stringify(inst); }
export function deserializeInstance(s: string): GrecoLatinInstance { return JSON.parse(s) as GrecoLatinInstance; }
export function serializeSolution(): string { return ''; }      // construction: no solution payload
export function deserializeSolution(): GrecoLatinSolution { return null; }
