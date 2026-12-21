import { expect, it } from 'vitest';
import { createPrng } from '../../../../src/engine/core/prng';
import { generateForDifficulty } from '../../../../src/engine/puzzles/kakuro/generator';

// The next random word comes from this same call on TypeScript 93ba9d0.
it('preserves the dimensions and draw order for a rectangular Kakuro candidate', () => {
  const rng = createPrng('kakuro|check-dimensions|6x5|easy');
  const board = generateForDifficulty(rng, 'easy', 6, 5);
  expect(board.instance).toMatchObject({ width: 6, height: 5 });
  expect(rng.next() * 2 ** 32).toBe(3228334689);
});
