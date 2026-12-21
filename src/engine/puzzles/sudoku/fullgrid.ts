import { advance, type PRNG } from '../../core/prng';

export function generateFullGrid(prng: PRNG): number[] {
  return advance(prng, 'sudokuFull', prng.words);
}
