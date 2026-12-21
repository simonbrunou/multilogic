import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildBundle } from '../../scripts/pregen';
import { replay } from '../../scripts/replay';
import type { PuzzleType, Difficulty } from '../../src/engine/core/types';
import { pickFromBundle } from '../../src/lib/puzzle-service';

interface Fixture {
  type: PuzzleType;
  difficulty: Difficulty;
  date?: string;
  seed: string;
  fallback: number;
}

const examples: Fixture[] = JSON.parse(readFileSync('tests/compat/replays.json', 'utf8'));

it.each(examples)('replays $type $difficulty $seed', async ({ fallback: _index, ...expected }) => {
  const { type, difficulty, date, seed } = expected;
  const result = await replay(type, date ? 'daily' : difficulty, date ?? seed);
  expect(result).toMatchObject(expected);
});

it('matches the original version 4 bundle and selects the same fallback boards', async () => {
  const bundle = await buildBundle(4);
  expect(bundle.puzzles).toHaveLength(60);
  expect(createHash('sha256').update(JSON.stringify(bundle)).digest('hex')).toBe(
    '83b3fea91441f85b23e5ad88732b3414f536c03f3a03cc5fc2fdd80793d19049'
  );
  for (const { type, difficulty, seed, fallback } of examples) {
    const { instance, solution, achieved } = bundle.puzzles[fallback];
    expect(pickFromBundle(bundle, type, difficulty, seed)).toEqual({
      instance, solution, achievedDifficulty: achieved, source: 'baked'
    });
  }
}, 180_000);

it('replays numeric inputs with zero-based positions', async () => {
  const game = await replay('sudoku', 'daily', '2026-12-20', ['input:0:8', 'note:1:1']);
  expect(game.cells.slice(0, 3)).toEqual([8, 0, 5]);
  expect(game).toMatchObject({ notes: [[1, [1]]], solved: false, conflicts: [] });
});

it('rejects invalid replay requests', async () => {
  await expect(replay('sudoku', 'daily', 'today')).rejects.toThrow('YYYY-MM-DD');
  await expect(replay('sudoku', 'expert', '0', ['erase:100'])).rejects.toThrow('Index outside board');
});

it('replays Greco-Latin symbols independently and keeps the given after clearing a cell', async () => {
  const tryMoves = (...actions: string[]) => replay('grecolatin', 'daily', '2026-12-20', actions);
  const half = await tryMoves('digit:0:1');
  expect(half.cells[0]).toBe(0);
  expect(half).toHaveProperty('validation.score', 4 / 25);
  expect(half).toHaveProperty('digits.0', 0);
  expect(half).toHaveProperty('letters.0', -1);
  const pair = await tryMoves('digit:0:1', 'letter:0:A');
  expect(pair.cells[0]).toBe(1);
  expect(pair).toMatchObject({ validation: { score: 5 / 25 } });
  expect(await tryMoves('digit:0:1', 'letter:0:A', 'undo')).toEqual(half);
  expect(await tryMoves('letter:5:E', 'clear:5')).toEqual(await tryMoves());
  await expect(tryMoves('digit:0:6')).rejects.toThrow('Invalid action');
  await expect(tryMoves('letter:25:A')).rejects.toThrow('Index outside board');
});

it('replays successive Greco-Latin hints without picking the same symbol twice', async () => {
  const from = (count: number) => replay('grecolatin', 'daily', '2026-12-20', Array(count).fill('hint'));
  const original = await from(0);
  const first = await from(1);
  expect(first.hint).not.toEqual(original.hint);
  expect(await from(2)).not.toEqual(first);
});
