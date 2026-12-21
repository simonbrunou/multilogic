import { kakuro } from './index';
import type { KakuroInstance } from './types';
import { advance, type PRNG } from '../../core/prng';

export const { solveComplete } = kakuro;

export function fill(inst: KakuroInstance, prng: PRNG): number[] | null {
  return advance(prng, 'kakuroFill', [inst, prng.words]);
}
