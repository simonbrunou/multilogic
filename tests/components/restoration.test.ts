import { expect, test, vi } from 'vitest';
import { GameStore } from '../../src/lib/game.svelte';
import { GrecoStore } from '../../src/lib/play/greco.svelte';
import type { Board, SavedGame, SavedGreco } from '../../src/lib/storage';
import saves from '../compat/saves.json';

test('a clock correction keeps time already displayed until a new board starts', () => {
  vi.useFakeTimers();
  const { instance, solution } = saves['daily:sudoku:2026-12-20'].data;
  const store = new GameStore();
  const rewind = vi.fn();
  store.onRewind = rewind;
  try {
    store.loadBoard({ type: 'sudoku', instance, solution });
    vi.advanceTimersByTime(2000);
    expect(store.elapsedMs).toBe(2000);
    expect(rewind).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() - 1500);
    vi.advanceTimersByTime(250);
    expect(store.elapsedMs).toBe(2000);
    vi.advanceTimersByTime(1500);
    expect(store.elapsedMs).toBe(2250);
    expect(rewind).toHaveBeenCalledExactlyOnceWith(2000);
    vi.advanceTimersByTime(80);
    expect(store.elapsedNow()).toBe(2330);
    store.loadBoard({ type: 'sudoku', instance, solution });
    expect(store.elapsedMs).toBe(0);
    vi.advanceTimersByTime(500);
    vi.setSystemTime(Date.now() - 1000);
    vi.advanceTimersByTime(250);
    expect(rewind).toHaveBeenCalledTimes(2);
    expect(rewind).toHaveBeenLastCalledWith(500);
  } finally {
    store.stopTimer();
    vi.useRealTimers();
  }
});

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

test('a shared time advances the live clock without clearing Greco-Latin undo or restarting a stopped clock', () => {
  vi.useFakeTimers();
  const save = saves['daily:grecolatin:2026-12-20'].data as SavedGreco;
  const store = new GrecoStore();
  try {
    store.loadBoard({ type: 'grecolatin', instance: save.instance, solution: '' });
    store.restore(save);
    store.select(0);
    store.setLetter(0);
    expect(store.canUndo).toBe(true);
    store.advanceClock(30000);
    expect(store.hintsUsed).toBe(save.hintsUsed);
    expect(store.elapsedMs).toBe(30000);
    vi.advanceTimersByTime(180);
    store.advanceClock(30100);
    expect(store.elapsedNow()).toBe(30180);
    store.undo();
    expect(store.letters).toEqual(save.letters);
    expect(store.digits).toEqual(save.digits);
    vi.advanceTimersByTime(70);
    expect(store.elapsedMs).toBe(30250);
    store.stopTimer();
    store.advanceClock(40000);
    vi.advanceTimersByTime(1000);
    expect(store.elapsedMs).toBe(30250);
  } finally {
    store.stopTimer();
    vi.useRealTimers();
  }
});

test('resuming a stopped clock includes the wait and leaves a running timer alone', () => {
  vi.useFakeTimers();
  const { instance, solution } = saves['daily:sudoku:2026-12-20'].data;
  const store = new GameStore();
  const started = vi.fn();
  store.onStart = started;
  try {
    store.loadBoard({ type: 'sudoku', instance, solution });
    store.hintsUsed = 2;
    vi.advanceTimersByTime(2000);
    store.stopTimer();
    vi.advanceTimersByTime(1500);
    store.resumeTimer();
    expect(store.elapsedMs).toBe(3500);
    expect(store.hintsUsed).toBe(2);
    store.resumeTimer();
    expect(started).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(250);
    expect(store.elapsedMs).toBe(3750);
    store.stopTimer();
    vi.setSystemTime(Date.now() - 1500);
    store.resumeTimer();
    expect(store.elapsedMs).toBe(3750);
  } finally {
    store.stopTimer();
    vi.useRealTimers();
  }
});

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
