import { expect, it } from 'vitest';
import { createPrng } from '../../../../src/engine/core/prng';
import { generateForDifficulty } from '../../../../src/engine/puzzles/grecolatin/generator';

// The next random word comes from this same call on TypeScript 93ba9d0.
it('keeps the Greco-Latin square order and stops before drawing for an unsupported order', () => {
  const valid = createPrng('grecolatin|check-dimensions|4|easy');
  expect(generateForDifficulty(valid, 'easy', 4).instance.n).toBe(4);
  expect(valid.next() * 2 ** 32).toBe(568945095);
  const invalid = createPrng('grecolatin|check-dimensions|6|easy');
  expect(() => generateForDifficulty(invalid, 'easy', 6)).toThrow('failed to build a square of order 6');
  expect(invalid.next()).toBe(createPrng('grecolatin|check-dimensions|6|easy').next());
});
