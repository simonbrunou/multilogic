import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { browserStorage, createStorage, type SavedGame, type SavedGreco } from '../../src/lib/storage';

const date = '2026-12-20';
const sudoku = 'daily:sudoku:' + date;
const greco = 'daily:grecolatin:' + date;
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
const start: SavedGame = saves[sudoku].data;
const symbols: SavedGreco = saves[greco].data;

function memory() {
  const values = new Map<string, string>();
  return createStorage({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); }
  });
}

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps both version 3 board formats when the old clock ran backwards', () => {
  const storage = memory();
  for (const [slot, type, save] of [[sudoku, 'sudoku', start], [greco, 'grecolatin', symbols]] as const) {
    for (const elapsedMs of [-30000, 0, 30000]) {
      storage.saveGame(slot, { ...save, elapsedMs });
      expect(storage.open(slot, type, true).saved).toEqual({ ...save, elapsedMs: Math.max(0, elapsedMs) });
    }
  }
});

it('keeps prior wins after a clock adjustment and accepts the next valid best time', () => {
  const stats = {
    'sudoku:hard': { solved: 11, bestMs: -30000, totalMs: 970000 },
    'sudoku:easy': { solved: 1, bestMs: -1000, totalMs: -1000 },
    'sudoku:expert': { solved: 2, bestMs: 0, totalMs: 3000 }
  };
  let value = JSON.stringify(stats);
  const storage = createStorage({
    getItem: () => value,
    setItem: (_, data) => { value = data; },
    removeItem: () => {}
  });
  expect(storage.getStats('sudoku', 'hard')).toEqual({ solved: 11, bestMs: null, totalMs: 970000 });
  expect(storage.getStats('sudoku', 'easy')).toEqual({ solved: 1, bestMs: null, totalMs: 0 });
  expect(storage.getStats('sudoku', 'expert')).toEqual(stats['sudoku:expert']);
  storage.recordSolve('sudoku', 'hard', 47000);
  expect(JSON.parse(value)).toEqual({ ...stats, 'sudoku:hard': { solved: 12, bestMs: 47000, totalMs: 1017000 } });
});

it('keeps the winning save when another tab edits or solves an older snapshot', async () => {
  const storage = memory();
  const first = storage.open(sudoku, 'sudoku', true);
  expect(first.saved).toBeNull();
  await first.persist(start, 'new');
  const second = storage.open(sudoku, 'sudoku', true);
  expect(second.saved).toEqual(start);
  const win = { ...start, notes: [], cells: Array.from(start.solution, Number), solved: true };
  await first.persist(win, 'edit');
  await second.persist({ ...start, hintsUsed: 7 }, 'edit');
  await second.persist({ ...win, elapsedMs: 42 }, 'edit');
  await second.persist(start, 'leave');
  expect(storage.loadGame(sudoku)).toEqual({ ...win, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual({
    solved: 1, totalMs: start.elapsedMs, bestMs: start.elapsedMs
  });
  const again = storage.open(sudoku, 'sudoku', true);
  await again.persist(start, 'edit');
  expect(storage.loadGame(sudoku)).toEqual({ ...start, recorded: true });
  await again.persist(win, 'edit');
  expect(storage.getStats('sudoku', 'daily').solved).toBe(1);
});

it('can resume a Greco-Latin board saved while a second tab was generating it', async () => {
  const storage = memory();
  const slot = storage.open(greco, 'grecolatin', true);
  storage.saveGame(greco, symbols);
  const saved = await slot.persist({ ...symbols, hintsUsed: 0 }, 'new');
  expect(saved).toEqual(symbols);
  expect(slot.refresh()).toEqual(symbols);
  expect(storage.open(greco, 'sudoku', true).saved).toBeNull();
  expect(storage.open(greco, 'grecolatin', false).saved).toBeNull();
  const updated = { ...symbols, hintsUsed: 7 };
  await slot.persist(updated, 'edit');
  expect(storage.loadGame(greco)).toEqual(updated);
});

it('denied reads and writes leave the game playable and keep statistics unchanged', async () => {
  const denied = () => { throw new DOMException('disabled', 'SecurityError'); };
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied, removeItem: denied });
  const storage = browserStorage()!;
  const slot = storage.open(sudoku, 'sudoku', true);
  expect(slot.saved).toBeNull();
  expect(await slot.persist({ ...start, solved: true }, 'edit')).toBeNull();
  storage.clearGame(sudoku);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
});

it('uses the lock when available and handles a denied lock request', async () => {
  const storage = memory();
  const slot = storage.open(sudoku, 'sudoku', true);
  const request = vi.fn(async (_key: string, commit: () => void) => commit());
  vi.stubGlobal('navigator', { locks: { request } });
  await slot.persist(start, 'new');
  expect(request).toHaveBeenCalledOnce();
  request.mockRejectedValueOnce(new DOMException('disabled', 'SecurityError'));
  await slot.persist({ ...start, hintsUsed: 3 }, 'edit');
  expect(storage.loadGame(sudoku)?.hintsUsed).toEqual(3);
});

it('rejects a corrupt numeric save and can start a new board in its slot', async () => {
  const storage = memory();
  storage.saveGame(sudoku, { ...start, notes: 'unknown', recorded: undefined });
  const slot = storage.open(sudoku, 'sudoku', true);
  expect(slot.saved).toBeNull();
  await slot.persist(start, 'new');
  expect(storage.loadGame(sudoku)).toEqual(start);
});

it('does not reapply a flushed edit when a suspended page regains the lock', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  const page = new EventTarget();
  let release!: () => void;
  const lock = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('window', page);
  vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => lock.then(commit) } });
  const queued = slot.persist({ ...start, hintsUsed: 5 }, 'edit');
  page.dispatchEvent(new Event('pagehide'));
  expect(storage.loadGame(sudoku)?.hintsUsed).toEqual(5);
  storage.saveGame(sudoku, { ...start, hintsUsed: 6 });
  release();
  await queued;
  expect(storage.loadGame(sudoku)?.hintsUsed).toEqual(6);
});
