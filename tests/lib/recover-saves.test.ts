import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { createStorage, type SavedGame } from '../../src/lib/storage';

const slot = 'daily:sudoku:2026-12-20';
const key = 'ml:game:' + slot;
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
const start: SavedGame = saves[slot].data;
const move = { ...start, notes: [], elapsedMs: 10000 };
const win = { ...move, cells: Array.from(move.solution, Number), solved: true };
const score = { solved: 1, totalMs: 10000, bestMs: 10000 };

function setup() {
  const values = new Map<string, string>();
  const full = new Set<string>();
  const unreadable = new Set<string>();
  const storage = createStorage({
    getItem(k) {
      if (unreadable.has(k)) throw new DOMException('Denied', 'SecurityError');
      return values.get(k) ?? null;
    },
    setItem(k, v) {
      if (full.has(k)) throw new DOMException('Full', 'QuotaExceededError');
      values.set(k, v);
    },
    removeItem: k => { values.delete(k); }
  });
  storage.saveGame(slot, start);
  const session = storage.open(slot, 'sudoku', true);
  return { storage, full, unreadable, session };
}

afterEach(() => { vi.unstubAllGlobals(); });

it('ignores a Tectonic digit and its clock outside the selected region', () => {
  const { storage } = setup();
  const slot = 'daily:tectonic:2026-12-20';
  const position: SavedGame = structuredClone(saves[slot].data);
  storage.saveGame(slot, position);
  const observe = vi.fn();
  const session = storage.open(slot, 'tectonic', true, observe);
  position.elapsedMs = 90000;
  position.cells[23] = 3;
  storage.saveGame(slot, position);
  const restore = vi.fn();
  session.follow(restore);
  expect(observe).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  position.cells[23] = 2;
  storage.saveGame(slot, position);
  session.follow(restore);
  expect(observe).toHaveBeenCalledExactlyOnceWith(position);
  expect(restore).toHaveBeenCalledExactlyOnceWith(position);
});

it.each(['replacement', 'move', 'followed move', 'win', 'pruned slot'])('drops a failed finish after another tab changes the slot via %s', async change => {
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(win, 'edit');
  expect(storage.loadGame(slot)).toEqual(start);
  full.clear();
  const newer = { ...move, elapsedMs: 40000 };
  if (change === 'replacement') newer.instance = '0'.repeat(81);
  if (change === 'pruned slot') storage.clearGame(slot);
  else if (change === 'win') {
    await storage.open(slot, 'sudoku', true).persist({ ...win, elapsedMs: 40000 }, 'edit');
  } else storage.saveGame(slot, newer);
  if (change === 'followed move') session.follow(() => {});
  const expected = storage.loadGame(slot);
  await session.persist(win, 'leave');
  expect(storage.loadGame(slot)).toEqual(expected);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(Number(change === 'win'));
});

it('does not retry the first write over a replacement when the slot cannot be read', async () => {
  const { storage, full, unreadable } = setup();
  storage.clearGame(slot);
  const empty = storage.open(slot, 'sudoku', true);
  full.add(key);
  await empty.persist(start, 'new');
  full.clear();
  storage.saveGame(slot, move);
  unreadable.add(key);
  await empty.persist(start, 'leave');
  unreadable.clear();
  expect(storage.loadGame(slot)).toEqual(move);
});

it('rechecks the original position when a denied read becomes available', async () => {
  const { storage, unreadable, session } = setup();
  unreadable.add(key);
  await session.persist(win, 'edit');
  unreadable.clear();
  expect(storage.loadGame(slot)).toEqual(start);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  await session.persist(win, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it('does not recover a superseded move when Undo is queued at pagehide', async () => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(move, 'edit');
  full.clear();
  let release!: () => void;
  const lock = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => lock.then(commit) } });
  const undo = session.persist(start, 'edit');
  page.dispatchEvent(new Event('pagehide'));
  release();
  await undo;
  expect(storage.loadGame(slot)).toEqual(start);
});

it('keeps the latest displayed time with a failed move across a clock rewind', async () => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(move, 'edit');
  session.correctClock(30000);
  full.clear();
  page.dispatchEvent(new Event('pagehide'));
  expect(storage.loadGame(slot)).toEqual({ ...move, elapsedMs: 30000 });
});

it('recovers the first finish and the position after Undo when both writes failed', async () => {
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(win, 'edit');
  await session.persist({ ...move, elapsedMs: 12000 }, 'edit');
  expect(storage.loadGame(slot)).toEqual(start);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  full.clear();
  await session.persist({ ...move, elapsedMs: 15000 }, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...move, recorded: true });
  await session.persist({ ...win, elapsedMs: 30000 }, 'edit');
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
});

it('keeps the newest local move after the first write of a new board failed', async () => {
  const { storage, full, session } = setup();
  full.add(key);
  const next = { ...move, instance: '0'.repeat(81), cells: Array(81).fill(0) };
  await session.persist(next, 'new');
  const played = { ...next, cells: [3, ...next.cells.slice(1)] };
  await session.persist(played, 'edit');
  expect(storage.loadGame(slot)).toEqual(start);
  full.clear();
  await session.persist({ ...played, elapsedMs: 15000 }, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...played, elapsedMs: 15000 });
});

it('retries the latest failed move on pagehide only while this slot is open', async () => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(move, 'edit');
  const last = { ...move, hintsUsed: 3 };
  await session.persist(last, 'edit');
  full.clear();
  page.dispatchEvent(new Event('pagehide'));
  expect(storage.loadGame(slot)).toEqual(last);
  full.add(key);
  await session.persist(win, 'edit');
  await session.persist(win, 'leave');
  full.clear();
  page.dispatchEvent(new Event('pagehide'));
  expect(storage.loadGame(slot)).toEqual(last);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
});

it('adds a missed statistics write to the current totals exactly once', async () => {
  const { storage, full, session } = setup();
  full.add('ml:stats');
  await session.persist(win, 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  full.clear();
  storage.recordSolve('sudoku', 'daily', 12000);
  await session.persist(move, 'edit');
  await session.persist(win, 'edit');
  await session.persist(win, 'leave');
  expect(storage.getStats('sudoku', 'daily')).toEqual({ ...score, solved: 2, totalMs: 22000 });
});

it('preserves previous statistics when a retry temporarily cannot read them', async () => {
  const { storage, full, unreadable, session } = setup();
  storage.recordSolve('sudoku', 'daily', 12000);
  full.add('ml:stats');
  await session.persist(win, 'edit');
  full.clear();
  unreadable.add('ml:stats');
  await session.persist(move, 'edit');
  unreadable.clear();
  expect(storage.getStats('sudoku', 'daily').totalMs).toBe(12000);
  await session.persist(move, 'leave');
  expect(storage.getStats('sudoku', 'daily')).toEqual({ ...score, solved: 2, totalMs: 22000 });
});
