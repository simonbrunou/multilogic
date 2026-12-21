import { expect, test } from 'vitest';
import { GameStore } from '../../src/lib/game.svelte';
import { GrecoStore } from '../../src/lib/play/greco.svelte';
import type { Board, SavedGame, SavedGreco } from '../../src/lib/storage';
import saves from '../compat/saves.json';

for (const type of ['sudoku', 'tectonic', 'kakuro', 'yakuso'] as const) {
  test(type + ' replaces local edits with the complete version 3 snapshot', () => {
    const save = saves[`daily:${type}:2026-12-20`].data as SavedGame;
    const board = { type, instance: save.instance, solution: save.solution };
    const store = new GameStore();
    try {
      store.loadBoard(board);
      store.selected = save.notes[0][0];
      store.enter(1);
      expect(store.game?.cells[store.selected]).toBe(1);
      store.restore(save);
      store.undo();
      expect(store.snapshot(board, 'daily')).toEqual(save);
    } finally { store.stopTimer(); }
  });
}

test('Greco-Latin replaces local edits with both saved dimensions and the hint count', () => {
  const save = saves['daily:grecolatin:2026-12-20'].data as SavedGreco;
  const board: Board = { type: 'grecolatin', instance: save.instance, solution: '' };
  const store = new GrecoStore();
  try {
    store.loadBoard(board);
    store.select(0);
    store.setLetter(0);
    expect(store.canUndo).toBe(true);
    store.restore(save);
    expect(store.canUndo).toBe(false);
    expect(store.snapshot(board, 'daily')).toEqual(save);
  } finally { store.stopTimer(); }
});
