import { tectonic } from './index';
import type { TectonicInstance } from './types';
import { advance, type PRNG } from '../../core/prng';

export const { solveComplete } = tectonic;

export function fill(inst: TectonicInstance, prng: PRNG): number[] | null {
  return advance(prng, 'tectonicFill', [inst, prng.words]);
}
