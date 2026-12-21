import { expect, it } from 'vitest';
import { gridFromString } from '../../src/engine/puzzles/sudoku/rules';
import { SudokuGame } from '../../src/lib/game-core';
import { KakuroGame } from '../../src/lib/play/kakuro-game';
import saves from './saves.json';

it('keeps Sudoku givens separate from the current cells', () => {
  const { instance, solution, cells } = saves['daily:sudoku:2026-12-20'].data;
  const game = new SudokuGame(gridFromString(instance), gridFromString(solution), cells);
  expect(game.givens).toEqual(gridFromString(instance));
  expect(game.givens).not.toEqual(game.cells);
  game.restore(game.givens, []);
  expect(game.cells).toEqual(gridFromString(instance));
});

it('exposes both dimensions of a rectangular Kakuro', () => {
  const game = new KakuroGame({
    width: 4, height: 3,
    black: [true, true, true, true, true, false, false, false, true, false, false, false],
    clues: [
      {}, { down: 5 }, { down: 7 }, { down: 9 },
      { right: 6 }, null, null, null,
      { right: 15 }, null, null, null
    ]
  }, [0, 0, 0, 0, 0, 1, 2, 3, 0, 4, 5, 6]);
  expect([game.width, game.height]).toEqual([4, 3]);
});
