import { expect, it } from 'vitest';
import { createPrng } from '../../../../src/engine/core/prng';
import { generateForDifficulty } from '../../../../src/engine/puzzles/tectonic/generator';

// The next random word comes from this same call on TypeScript 93ba9d0.
it('preserves the dimensions and draw order for a rectangular Tectonic candidate', () => {
  const rng = createPrng('tectonic|check-dimensions|4x5|easy');
  const board = generateForDifficulty(rng, 'easy', 4, 5);
  expect(board.instance).toMatchObject({ width: 4, height: 5 });
  expect(rng.next() * 2 ** 32).toBe(37908071);
});
