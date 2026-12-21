import { advance, type PRNG } from '../../core/prng';

export function generateRegions(width: number, height: number, prng: PRNG): number[] {
  return advance(prng, 'tectonicRegions', [width, height, prng.words]);
}
