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

it('ignores the time and position of another tab when a saved cell cannot be restored', async () => {
  const storage = memory();
  for (const [slot, type, save, broken] of [
    [sudoku, 'sudoku', start, [
      { cells: start.cells.slice(1) },
      { cells: [10, ...start.cells.slice(1)] },
      { cells: start.cells.map((v, i) => i === 2 ? 0 : v) }
    ]],
    [greco, 'grecolatin', symbols, [
      { digits: symbols.digits.slice(1) },
      { letters: symbols.letters.slice(1) },
      { digits: [5, ...symbols.digits.slice(1)] },
      { letters: [-2, ...symbols.letters.slice(1)] },
      { letters: symbols.letters.map((v, i) => i === 9 ? -1 : v) }
    ]]
  ] as const) {
    storage.saveGame(slot, save);
    const observed = vi.fn();
    const restore = vi.fn();
    const active = storage.open(slot, type, true, observed);
    for (const change of broken) {
      const invalid = { ...save, ...change, elapsedMs: 90000 };
      storage.saveGame(slot, invalid);
      active.follow(restore);
      await active.persist({ ...save, elapsedMs: 95000 }, 'leave');
      expect(active.saved).toEqual(save);
      expect(storage.loadGame(slot)).toEqual(invalid);
    }
    expect(observed).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
    const valid = { ...save, elapsedMs: 90000, hintsUsed: save.hintsUsed + 1 };
    storage.saveGame(slot, valid);
    active.follow(restore);
    expect(observed).toHaveBeenCalledExactlyOnceWith(valid);
    expect(restore).toHaveBeenCalledExactlyOnceWith(valid);
  }
});

it.each(['sudoku', 'tectonic', 'kakuro', 'yakuso'] as const)('checks the stored %s board and solution before sharing the time', type => {
  const storage = memory();
  const slot = 'daily:' + type + ':' + date;
  const save: SavedGame = saves[slot].data;
  storage.saveGame(slot, save);
  const observed = vi.fn();
  const active = storage.open(slot, type, true, observed);
  expect(active.saved).toEqual(save);
  for (const change of [
    { instance: save.instance.slice(1) },
    { solution: save.solution.slice(2) },
    { solution: 'X' + save.solution.slice(1) },
    { cells: save.cells.slice(1) },
    { cells: [-3, ...save.cells.slice(1)] }
  ]) {
    storage.saveGame(slot, { ...save, ...change, elapsedMs: 90000 });
    expect(storage.open(slot, type, true).saved).toBeNull();
    active.follow(() => { throw new Error('unexpected restore'); });
  }
  expect(observed).not.toHaveBeenCalled();
  expect(active.saved).toEqual(save);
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

it('rejects stale edits to the same unfinished board until the tab refreshes', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const older = storage.open(sudoku, 'sudoku', true);
  const current = storage.open(sudoku, 'sudoku', true);
  const move = { ...start, notes: [], hintsUsed: start.hintsUsed + 1 };
  await current.persist(move, 'edit');
  const collision = await older.persist({ ...start, elapsedMs: 12000 }, 'edit');
  expect(collision).toEqual(move);
  await older.persist({ ...start, cells: Array(81).fill(0) }, 'edit');
  expect(storage.loadGame(sudoku)).toEqual(move);
  expect(older.refresh()).toEqual(move);
  await older.persist({ ...move, notes: start.notes }, 'edit');
  expect(storage.loadGame(sudoku)).toEqual({ ...move, notes: start.notes });
});

it('ignores a no-op edit and lets another tab keep playing after a clock-only save', async () => {
  const storage = memory();
  storage.saveGame(greco, symbols);
  const first = storage.open(greco, 'grecolatin', true);
  const other = storage.open(greco, 'grecolatin', true);
  const later = { ...symbols, elapsedMs: symbols.elapsedMs + 5000 };
  await first.persist(later, 'edit');
  expect(storage.loadGame(greco)).toEqual(symbols);
  await first.persist(later, 'leave');
  expect(storage.loadGame(greco)).toEqual(later);
  await other.persist({ ...symbols, hintsUsed: 7 }, 'edit');
  expect(storage.loadGame(greco)).toEqual({ ...later, hintsUsed: 7 });
});

it('waits for queued edits before loading a save from another tab', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const lock = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => lock.then(commit) } });
  const edit = slot.persist({ ...start, notes: [] }, 'edit');
  const updated = { ...start, hintsUsed: 5 };
  storage.saveGame(sudoku, updated);
  const restore = vi.fn();
  slot.follow(restore);
  expect(restore).not.toHaveBeenCalled();
  release();
  expect(await edit).toEqual(updated);
  expect(() => slot.follow(() => { throw new Error('invalid cells'); })).toThrow('invalid cells');
  expect(slot.saved).toEqual(start);
  slot.follow(restore);
  slot.follow(restore);
  expect(restore).toHaveBeenCalledExactlyOnceWith(updated);
  expect(slot.saved).toEqual(updated);
  expect(storage.loadGame(sudoku)).toEqual(updated);
});

it('waits for a rejected win to return before following the competing move', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = (_key: string, commit: () => void) => {
    const result = commit();
    return gate.then(() => result);
  };
  vi.stubGlobal('navigator', { locks: { request } });
  const move = { ...start, notes: [] };
  storage.saveGame(sudoku, move);
  const win = slot.persist({ ...start, solved: true, cells: Array.from(start.solution, Number) }, 'edit');
  const restore = vi.fn();
  slot.follow(restore);
  release();
  expect(await win).toEqual(move);
  expect(restore).not.toHaveBeenCalled();
  slot.follow(restore);
  expect(restore).toHaveBeenCalledExactlyOnceWith(move);
  expect(storage.loadGame(sudoku)).toEqual(move);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
});

it('sends one clock correction without restoring the same move or echoing the time', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const earlier = storage.open(sudoku, 'sudoku', true);
  const editor = storage.open(sudoku, 'sudoku', true);
  const move = { ...start, notes: [] };
  await editor.persist(move, 'edit');
  const request = vi.fn(async (_key: string, commit: () => void) => commit());
  vi.stubGlobal('navigator', { locks: { request } });
  const restore = vi.fn(() => 30000);
  const clock = vi.fn();
  earlier.follow(restore, clock);
  expect(restore).toHaveBeenCalledExactlyOnceWith(move);
  expect(storage.loadGame(sudoku)).toEqual({ ...move, elapsedMs: 30000 });
  editor.follow(restore, clock);
  editor.follow(restore, clock);
  expect(clock).toHaveBeenCalledExactlyOnceWith(30000);
  expect(restore).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

it('a delayed clock correction cannot replace a move received while waiting for the lock', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const earlier = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const lock = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn((_key: string, commit: () => void) => lock.then(commit));
  vi.stubGlobal('navigator', { locks: { request } });
  storage.saveGame(sudoku, { ...start, notes: [] });
  earlier.follow(() => 30000);
  expect(request).toHaveBeenCalledOnce();
  const newest = { ...start, hintsUsed: start.hintsUsed + 1, elapsedMs: 40000 };
  storage.saveGame(sudoku, newest);
  const restore = vi.fn();
  earlier.follow(restore);
  expect(restore).toHaveBeenCalledExactlyOnceWith(newest);
  release();
  await request.mock.results[0].value;
  expect(storage.loadGame(sudoku)).toEqual(newest);
  expect(earlier.saved).toEqual(newest);
});

it('keeps the largest rewind report with the queued move and out of a replacement game', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn((_key: string, commit: () => void) => gate.then(commit));
  vi.stubGlobal('navigator', { locks: { request } });
  const accepted = vi.fn();
  const move = { ...start, notes: [], elapsedMs: 10000 };
  const queued = slot.persist(move, 'edit', accepted);
  slot.correctClock(30000);
  slot.correctClock(20000);
  expect(storage.loadGame(sudoku)).toEqual(start);
  release();
  await queued;
  expect(accepted).toHaveBeenCalledExactlyOnceWith(30000);
  expect(storage.loadGame(sudoku)).toEqual({ ...move, elapsedMs: 30000 });
  expect(request).toHaveBeenCalledOnce();
  const replacement = { ...start, instance: 'another puzzle', elapsedMs: 0 };
  await slot.persist(replacement, 'new');
  expect(storage.loadGame(sudoku)).toEqual(replacement);
});

it('does not send a pending rewind to a newer position in another tab', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => gate.then(commit) } });
  const move = slot.persist({ ...start, notes: [] }, 'edit');
  slot.correctClock(30000);
  const other = { ...start, hintsUsed: start.hintsUsed + 1 };
  storage.saveGame(sudoku, other);
  release();
  expect(await move).toEqual(other);
  expect(storage.loadGame(sudoku)).toEqual(other);
});

it('saves a rewind with an empty edit before a waiting win can read the slot', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn((_key: string, commit: () => void) => gate.then(commit));
  vi.stubGlobal('navigator', { locks: { request } });
  const undo = slot.persist({ ...start, elapsedMs: 10000 }, 'edit');
  slot.correctClock(30000);
  const next = gate.then(() => storage.loadGame(sudoku));
  release();
  await undo;
  expect(await next).toEqual({ ...start, elapsedMs: 30000 });
  expect(request).toHaveBeenCalledOnce();
});

it('requests a rewind immediately if the previous write has already run but still holds the lock', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let locked = false;
  const request = vi.fn((_key: string, commit: () => void) => {
    if (locked) return gate.then(commit);
    locked = true;
    const result = commit();
    return gate.then(() => result);
  });
  vi.stubGlobal('navigator', { locks: { request } });
  const move = slot.persist({ ...start, notes: [] }, 'edit');
  slot.correctClock(30000);
  const next = gate.then(() => storage.loadGame(sudoku));
  release();
  await move;
  expect(await next).toEqual({ ...start, notes: [], elapsedMs: 30000 });
  expect(request).toHaveBeenCalledTimes(2);
});

it('reports the accepted elapsed time only after storing the edit', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const editor = storage.open(sudoku, 'sudoku', true);
  const other = storage.open(sudoku, 'sudoku', true);
  const accepted = vi.fn((ms: number) => {
    expect(storage.loadGame(sudoku)?.elapsedMs).toBe(ms);
    expect(storage.getStats('sudoku', 'daily').bestMs).toBe(ms);
  });
  const won = { ...start, notes: [], cells: Array.from(start.solution, Number), solved: true };
  await other.persist({ ...start, elapsedMs: 45000 }, 'leave');
  await editor.persist(won, 'edit', accepted);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(45000);
  await other.persist(won, 'edit', accepted);
  const denied = createStorage({
    getItem: () => null,
    setItem() { throw new DOMException('disabled', 'SecurityError'); },
    removeItem() {}
  });
  await denied.open(sudoku, 'sudoku', true).persist(won, 'edit', accepted);
  expect(accepted).toHaveBeenCalledOnce();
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

it('releases the save lock on pagehide even while the writer awaits a posted message', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  const page = new EventTarget();
  const postMessage = vi.fn();
  const close = vi.fn();
  vi.stubGlobal('window', page);
  vi.stubGlobal('MessageChannel', class {
    port1 = { close };
    port2 = { close, postMessage };
  });
  const request = async (_name: string, grant: unknown) => {
    if (typeof grant !== 'function') throw new DOMException('Denied', 'SecurityError');
    return grant();
  };
  vi.stubGlobal('navigator', { locks: { request } });
  const accepted = vi.fn();
  const move = { ...start, notes: [] };
  const pending = slot.persist(move, 'edit', accepted);
  await new Promise(resolve => setImmediate(resolve));
  expect(storage.loadGame(sudoku)).toEqual(move);
  expect(postMessage).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  page.dispatchEvent(new Event('pagehide'));
  expect(close).toHaveBeenCalledTimes(2);
  await pending;
  expect(accepted).toHaveBeenCalledOnce();
});

it('does not replay an older queued edit after a newer write bypasses a denied lock', async () => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const denied = new DOMException('Denied', 'SecurityError');
  const request = vi.fn<(_key: string, commit: () => void) => Promise<void>>();
  request.mockImplementationOnce((_key, commit) => gate.then(commit)).mockRejectedValueOnce(denied);
  vi.stubGlobal('navigator', { locks: { request } });
  const first = slot.persist({ ...start, notes: [] }, 'edit');
  const latest = { ...start, notes: [], hintsUsed: start.hintsUsed + 1 };
  await slot.persist(latest, 'edit');
  expect(storage.loadGame(sudoku)).toEqual(latest);
  release();
  await first;
  expect(storage.loadGame(sudoku)).toEqual(latest);
  expect(slot.saved).toEqual(latest);
});

it.each([false, true])('keeps the input time when a departure lock is denied with a pending win and queued Undo set to %s', async undo => {
  const storage = memory();
  storage.saveGame(sudoku, start);
  const slot = storage.open(sudoku, 'sudoku', true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn<(_key: string, commit: () => void) => Promise<void>>();
  request.mockImplementationOnce((_key, commit) => gate.then(commit));
  if (undo) request.mockImplementationOnce((_key, commit) => gate.then(commit));
  request.mockRejectedValueOnce(new DOMException('Denied', 'SecurityError'));
  vi.stubGlobal('navigator', { locks: { request } });
  const win = { ...start, notes: [], cells: Array.from(start.solution, Number), elapsedMs: 10000, solved: true };
  const accepted = vi.fn();
  const edit = slot.persist(win, 'edit', accepted);
  const last = undo ? start : win;
  const rewind = undo && slot.persist({ ...start, elapsedMs: 12000 }, 'edit');
  await slot.persist({ ...last, elapsedMs: 15000 }, 'leave');
  expect(storage.loadGame(sudoku)).toEqual({ ...last, elapsedMs: 10000, recorded: true });
  release();
  await Promise.all([edit, rewind]);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(10000);
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 10000, bestMs: 10000 });
});
