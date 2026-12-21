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
