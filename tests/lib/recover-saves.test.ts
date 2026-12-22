import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { createStorage, type SavedGame, type StorageLike } from '../../src/lib/storage';

const slot = 'daily:sudoku:2026-12-20';
const key = 'ml:game:' + slot;
const saves = JSON.parse(readFileSync('tests/compat/saves.json', 'utf8'));
const start: SavedGame = saves[slot].data;
const move = { ...start, notes: [], elapsedMs: 10000 };
const win = { ...move, cells: Array.from(move.solution, Number), solved: true };
const score = { solved: 1, totalMs: 10000, bestMs: 10000 };

function setup(blocked?: (data: SavedGame) => boolean) {
  const values = new Map<string, string>();
  const full = new Set<string>();
  const unreadable = new Set<string>();
  const backend: StorageLike = {
    getItem(k) {
      if (unreadable.has(k)) throw new DOMException('Denied', 'SecurityError');
      return values.get(k) ?? null;
    },
    setItem(k, v) {
      if (full.has(k) || (k === key && blocked?.(JSON.parse(v).data))) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      values.set(k, v);
    },
    removeItem: k => { values.delete(k); }
  };
  const storage = createStorage(backend);
  storage.saveGame(slot, start);
  const session = storage.open(slot, 'sudoku', true);
  return { storage, full, unreadable, session, backend };
}

afterEach(() => {
  // Release the save markers before their window disappears.
  globalThis.window?.dispatchEvent(new Event('pagehide'));
  vi.unstubAllGlobals();
});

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

it.each(['move', 'win', 'deletion'])('rechecks a peer %s after a denied first save read', async action => {
  const { storage, backend, unreadable } = setup();
  storage.clearGame(slot);
  const local = storage.open(slot, 'sudoku', true);
  const other = storage.open(slot, 'sudoku', true);
  await other.persist(start, 'new');
  const insertion = { storageArea: backend, key, oldValue: null, newValue: backend.getItem(key) };
  unreadable.add(key);
  expect(local.changed(insertion as StorageEvent)).toBe(true);
  await local.persist(start, 'new');
  if (action !== 'move') await local.persist(win, 'edit');
  unreadable.clear();
  expect(storage.loadGame(slot)).toEqual(start);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);

  const restore = vi.fn();
  if (action === 'move') {
    await other.persist(move, 'edit');
    local.follow(restore);
    expect(restore).toHaveBeenCalledExactlyOnceWith(move);
    const next = { ...move, hintsUsed: move.hintsUsed + 1 };
    await local.persist(next, 'edit');
    expect(storage.loadGame(slot)).toEqual(next);
  } else if (action === 'win') {
    const peer = { ...win, elapsedMs: 30000 };
    await other.persist(peer, 'edit');
    expect(local.follow(restore)).toEqual({ ...peer, recorded: true });
    expect(restore).not.toHaveBeenCalled();
    await other.persist(move, 'edit');
    local.follow(restore);
    expect(restore).toHaveBeenCalledExactlyOnceWith({ ...move, elapsedMs: 30000, recorded: true });
    expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
  } else {
    storage.clearGame(slot);
    await local.persist(win, 'leave');
    expect(storage.loadGame(slot)).toBeNull();
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  }
});

it.each(['unchanged', 'later clock', 'peer note', 'replacement', 'counted Undo'])(
  'retries edits to an unsaved start against the first stored position, %s', async action => {
    const { storage, unreadable } = setup();
    storage.clearGame(slot);
    const original = { ...start, notes: [], cells: Array.from(start.instance, Number), elapsedMs: 0, hintsUsed: 0 };
    const local = storage.open(slot, 'sudoku', true);
    unreadable.add(key);
    await local.persist(original, 'new');
    await local.persist(move, 'edit');
    const saved: SavedGame = structuredClone(original);
    if (action === 'later clock') saved.elapsedMs = 30000;
    if (action === 'peer note') saved.notes = [[1, [1]]];
    if (action === 'replacement') saved.instance = '0'.repeat(81);
    if (action === 'counted Undo') saved.recorded = true;
    storage.saveGame(slot, saved);
    unreadable.clear();
    const conflict = await local.persist(win, 'edit');
    if (action === 'unchanged' || action === 'later clock') {
      const elapsedMs = Math.max(win.elapsedMs, saved.elapsedMs);
      expect(conflict).toBeNull();
      expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true, elapsedMs });
      expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: elapsedMs, bestMs: elapsedMs });
    } else {
      expect(conflict).toEqual(saved);
      expect(storage.loadGame(slot)).toEqual(saved);
      expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
    }
  }
);

for (const insertion of ['same position', 'later clock', 'denied read']) {
  it.each(['leave', 'return'])('keeps the first shared position on %s after a failed start and a ' + insertion, async action => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const { storage, full, unreadable, backend } = setup();
    storage.clearGame(slot);
    const local = storage.open(slot, 'sudoku', true);
    const initial = { ...start, notes: [], cells: Array.from(start.instance, Number), elapsedMs: 0, hintsUsed: 0 };
    full.add(key);
    await local.persist(initial, 'new');
    full.clear();
    expect(storage.loadGame(slot)).toBeNull();

    const saved = { ...initial, elapsedMs: insertion === 'later clock' ? 10000 : 0 };
    storage.saveGame(slot, saved);
    const event = { key, storageArea: backend, newValue: backend.getItem(key), oldValue: null };
    if (insertion === 'denied read') unreadable.add(key);
    expect(local.changed(event as StorageEvent)).toBe(true);
    const restore = vi.fn();
    local.follow(restore);
    unreadable.clear();
    expect(restore).not.toHaveBeenCalled();

    if (action === 'leave') {
      await local.persist({ ...initial, elapsedMs: 30000 }, 'leave');
      expect(storage.loadGame(slot)).toEqual({ ...saved, elapsedMs: 30000 });
    } else {
      const write = vi.spyOn(backend, 'setItem');
      page.dispatchEvent(new Event('pagehide'));
      expect(write).not.toHaveBeenCalled();
      page.dispatchEvent(new Event('pageshow'));
      const played = { ...initial, elapsedMs: 35000, cells: [8, ...initial.cells.slice(1)] };
      expect(await local.persist(played, 'edit')).toBeNull();
      expect(storage.loadGame(slot)).toEqual(played);
    }
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  });
}

it.each(['pruned', 'denied', 'denied after a move', 'later Undo'])(
  'uses the competing position after a rejected pagehide retry, %s', async action => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const { session, storage, full, unreadable } = setup();
    full.add(key);
    await session.persist(win, 'edit');
    full.clear();
    const peer = storage.open(slot, 'sudoku', true);
    const finished = action !== 'denied after a move';
    const saved = { ...(finished ? win : move), elapsedMs: 20000, hintsUsed: 3 };
    await peer.persist(saved, 'edit');
    const before = storage.loadGame(slot);
    expect(before).toEqual({ ...saved, recorded: finished });

    page.dispatchEvent(new Event('pagehide'));
    expect(storage.loadGame(slot)).toEqual(before);
    if (action === 'later Undo') await peer.persist(start, 'edit');
    if (action === 'pruned') storage.clearGame(slot);
    if (action.startsWith('denied')) unreadable.add(key);
    page.dispatchEvent(new Event('pageshow'));

    const restore = vi.fn();
    const displayed = session.follow(restore);
    if (action === 'later Undo' || !finished) {
      expect(displayed).toBeUndefined();
      const undone = { ...start, elapsedMs: 20000, recorded: true };
      expect(restore).toHaveBeenCalledExactlyOnceWith(finished ? undone : saved);
    } else {
      expect(displayed).toEqual(before);
      expect(restore).not.toHaveBeenCalled();
    }
    unreadable.clear();
    const current = storage.loadGame(slot);
    await session.persist(win, 'leave');
    expect(storage.loadGame(slot)).toEqual(current);
    if (action === 'pruned') expect(current).toBeNull();
    expect(storage.getStats('sudoku', 'daily').solved).toBe(Number(finished));
  }
);

it.each([start.elapsedMs, 30000])(
  'resumes once without restoring the board when both tabs undo and the save shows %i ms', async elapsedMs => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const { session, storage, unreadable } = setup();
    unreadable.add(key);
    await session.persist(win, 'edit');
    await session.persist(start, 'edit');
    unreadable.clear();
    storage.saveGame(slot, move);
    page.dispatchEvent(new Event('pagehide'));
    expect(storage.loadGame(slot)).toEqual(move);
    expect(session.pendingWin).toBe(false);
    storage.saveGame(slot, { ...start, elapsedMs });
    page.dispatchEvent(new Event('pageshow'));
    const restore = vi.fn();
    const clock = vi.fn();
    const resume = vi.fn(() => session.saved?.elapsedMs);
    session.follow(restore, clock, undefined, resume);
    session.follow(restore, clock, undefined, resume);
    expect(resume).toHaveBeenCalledOnce();
    expect(resume).toHaveReturnedWith(elapsedMs);
    expect(restore).not.toHaveBeenCalled();
    expect(clock).not.toHaveBeenCalled();
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  }
);

it.each(['denied read', 'failed write'])(
  'uses the initial board on return after a %s and a rejected retry', async failure => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const { storage, full, unreadable, backend } = setup();
    if (failure === 'denied read') unreadable.add(key);
    else {
      storage.clearGame(slot);
      full.add(key);
    }
    const local = storage.open(slot, 'sudoku', true);
    expect(local.saved).toBeNull();
    await local.persist(start, 'new');
    await local.persist(win, 'edit');
    await local.persist(start, 'edit');
    expect(local.pendingWin).toBe(true);
    unreadable.clear();
    full.clear();
    storage.saveGame(slot, move, 'peer');
    page.dispatchEvent(new Event('pagehide'));
    expect(storage.loadGame(slot)).toEqual(move);
    expect(local.pendingWin).toBe(false);
    const current = { ...start, elapsedMs: 30000 };
    storage.saveGame(slot, current, 'peer');
    const write = vi.spyOn(backend, 'setItem');
    const restore = vi.fn();
    const resume = vi.fn(() => local.saved);
    page.dispatchEvent(new Event('pageshow'));
    local.follow(restore, undefined, undefined, resume);
    local.follow(restore, undefined, undefined, resume);
    expect(resume).toHaveBeenCalledOnce();
    expect(resume).toHaveReturnedWith(current);
    expect(restore).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(await local.persist(move, 'edit')).toBeNull();
    expect(storage.loadGame(slot)).toEqual({ ...move, elapsedMs: 30000 });
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  }
);

for (const failure of ['denied read', 'failed win']) {
  it.each(['same time', 'later clock', 'peer note', 'counted Undo'])(
    'compares an active Undo with the initial board after a ' + failure + ' with %s', async change => {
      const { storage, full, unreadable, backend } = setup();
      storage.clearGame(slot);
      const local = storage.open(slot, 'sudoku', true);
      const initial = { ...start, notes: [], cells: Array.from(start.instance, Number), elapsedMs: 0, hintsUsed: 0 };
      if (failure === 'denied read') unreadable.add(key);
      else full.add(key);
      await local.persist(initial, 'new');
      if (failure === 'failed win') await local.persist(win, 'edit');
      unreadable.clear();
      full.clear();

      const peer = { ...initial, cells: [4, ...initial.cells.slice(1)] };
      const digit = { ...initial, cells: [8, ...initial.cells.slice(1)] };
      storage.saveGame(slot, peer, 'peer');
      expect(await local.persist(digit, 'edit')).toEqual(peer);
      expect(local.pendingWin).toBe(false);
      const current = {
        ...initial,
        recorded: change === 'counted Undo',
        elapsedMs: change === 'same time' ? 0 : 30000,
        notes: change === 'peer note' ? start.notes : []
      };
      storage.saveGame(slot, current, 'peer');
      const write = vi.spyOn(backend, 'setItem');
      const collision = await local.persist(initial, 'edit');
      expect(collision).toEqual(current);
      const restore = vi.fn();
      const resume = vi.fn();
      local.follow(restore, undefined, { attempted: initial, stored: collision! }, resume);
      local.follow(restore);
      if (change === 'peer note' || change === 'counted Undo') {
        expect(restore).toHaveBeenCalledExactlyOnceWith(current);
      } else {
        expect(restore).not.toHaveBeenCalled();
      }
      expect(resume).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      expect(local.saved).toEqual(current);
      expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
      if (change === 'same time' || change === 'later clock') {
        expect(await local.persist(digit, 'edit')).toBeNull();
        expect(storage.loadGame(slot)).toEqual({ ...digit, elapsedMs: current.elapsedMs });
      }
    }
  );
}

it.each(['matching Undo', 'peer note', 'peer win', 'new session'])(
  'rechecks the save before processing Redo after a %s', async change => {
    const { storage, unreadable, backend } = setup();
    unreadable.add(key);
    const local = storage.open(slot, 'sudoku', true);
    await local.persist(move, 'new');
    unreadable.clear();
    storage.saveGame(slot, start, 'peer');
    const edit = { ...move, hintsUsed: 3 };
    expect(await local.persist(edit, 'edit')).toEqual(start);
    expect(await local.persist(move, 'edit')).toEqual(start);
    const current = change === 'peer note' ? start : change === 'peer win' ? { ...win, recorded: true } : move;
    storage.saveGame(slot, current, change === 'new session' ? 'new' : 'peer');
    const write = vi.spyOn(backend, 'setItem');
    const collision = await local.persist(edit, 'edit');
    if (change === 'matching Undo') {
      expect(collision).toBeNull();
      expect(write).toHaveBeenCalledOnce();
      expect(storage.loadGame(slot)).toEqual(edit);
    } else {
      expect(write).not.toHaveBeenCalled();
      expect(storage.loadGame(slot)).toEqual(current);
    }
    expect(local.pruned).toBe(change === 'new session');
  }
);

async function rejectedStart() {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { storage, unreadable, full, backend } = setup();
  unreadable.add(key);
  const local = storage.open(slot, 'sudoku', true);
  await local.persist(move, 'new');
  unreadable.clear();
  const digit = { ...move, cells: [8, 1, ...move.cells.slice(2)], elapsedMs: 20000 };
  storage.saveGame(slot, start, 'peer');
  expect(await local.persist(digit, 'edit')).toEqual(start);
  const undo = { ...move, elapsedMs: 30000 };
  storage.saveGame(slot, undo, 'peer');
  return { page, storage, local, unreadable, full, backend, digit, undo };
}

it.each(['Undo callback', 'next input', 'queued Redo', 'pagehide'])(
  'keeps the initial position through another denied read until %s', async recovery => {
    const { page, storage, local, unreadable, backend, digit, undo } = await rejectedStart();
    const write = vi.spyOn(backend, 'setItem');
    const restore = vi.fn();
    if (recovery !== 'queued Redo') unreadable.add(key);
    const conflict = await local.persist(undo, 'edit');
    expect(conflict).toEqual(recovery === 'queued Redo' ? undo : null);
    if (recovery === 'Undo callback') unreadable.clear();
    if (recovery !== 'queued Redo') local.follow(restore);
    const redo = { ...digit, elapsedMs: 50000 };
    if (recovery === 'queued Redo' || recovery === 'pagehide') {
      unreadable.add(key);
      await local.persist(redo, 'edit');
      local.follow(restore);
    }
    expect(write).not.toHaveBeenCalled();
    unreadable.clear();
    if (recovery === 'next input' || recovery === 'Undo callback') await local.persist(redo, 'edit');
    else page.dispatchEvent(new Event('pagehide'));
    local.follow(restore);
    expect(restore).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
    expect(storage.loadGame(slot)).toEqual(redo);
    expect(local.session).toBe('peer');
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  }
);

it.each(['peer note', 'changed hints', 'counted Undo', 'reopened', 'no Undo'])(
  'rejects a pending continuation after denied reads with %s', async change => {
    const { page, storage, local, unreadable, backend, digit, undo } = await rejectedStart();
    unreadable.add(key);
    const continued = { ...digit, hintsUsed: digit.hintsUsed + 1 };
    await local.persist(change === 'no Undo' ? continued : undo, 'edit');
    await local.persist(digit, 'edit');
    const current = {
      ...undo,
      notes: change === 'peer note' ? start.notes : [],
      hintsUsed: change === 'changed hints' ? 3 : undo.hintsUsed,
      recorded: change === 'counted Undo'
    };
    storage.saveGame(slot, current, change === 'reopened' ? 'new' : 'peer');
    const write = vi.spyOn(backend, 'setItem');
    unreadable.clear();
    page.dispatchEvent(new Event('pagehide'));
    expect(write).not.toHaveBeenCalled();
    expect(storage.loadGame(slot)).toEqual(current);
    expect(local.pruned).toBe(change === 'reopened');
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  }
);

it('drops a finish based on a rejected digit before accepting a new win after Undo', async () => {
  const { storage, local, unreadable, undo } = await rejectedStart();
  unreadable.add(key);
  await local.persist({ ...win, elapsedMs: 25000 }, 'edit');
  await local.persist(undo, 'edit');
  unreadable.clear();
  const fresh = { ...win, elapsedMs: 50000 };
  await local.persist(fresh, 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...fresh, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 50000, bestMs: 50000 });
});

it('keeps the first eligible finish through a denied read and a failed write after Undo', async () => {
  const { storage, local, unreadable, full, undo } = await rejectedStart();
  unreadable.add(key);
  await local.persist(undo, 'edit');
  const finish = { ...win, elapsedMs: 50000 };
  await local.persist(finish, 'edit');
  unreadable.clear();
  full.add(key);
  await local.persist(undo, 'edit');
  full.clear();
  await local.persist({ ...win, elapsedMs: 80000 }, 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...finish, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 50000, bestMs: 50000 });
});

it.each([start.elapsedMs, 30000])(
  'leaves the active editor in charge of its timer after a rejected Undo at %i ms', elapsedMs => {
    const { session, storage } = setup();
    storage.saveGame(slot, { ...start, elapsedMs });
    const restore = vi.fn();
    const clock = vi.fn();
    const resume = vi.fn();
    session.follow(restore, clock, { attempted: start, stored: move }, resume);
    expect(restore).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    if (elapsedMs > start.elapsedMs) expect(clock).toHaveBeenCalledExactlyOnceWith(elapsedMs);
    else expect(clock).not.toHaveBeenCalled();
  }
);

it.each(['unchanged', 'another move', 'reopened'])(
  'checks a prior daily before a delayed departure when the new position is %s', async action => {
    const { storage } = setup();
    const prior = storage.open(slot, 'sudoku', true);
    const peer = storage.open(slot, 'sudoku', true);
    if (action === 'another move') await peer.persist(move, 'edit');
    if (action === 'reopened') {
      await peer.persist(win, 'edit');
      expect(storage.loadGame(slot)).toMatchObject({ solved: true, recorded: true });
      storage.clearGame(slot);
      expect(storage.loadGame(slot)).toBeNull();
      await storage.open(slot, 'sudoku', true).persist(start, 'new');
    }
    // A window can still see the previous position while its storage events wait.
    await prior.persist({ ...start, elapsedMs: 90000 }, 'leave');
    const latest = action === 'another move' ? move : start;
    const expected = action === 'reopened' ? start : { ...latest, elapsedMs: 90000 };
    expect(storage.loadGame(slot)).toEqual(expected);
  }
);

it('keeps the identity of a new daily across moves and accepts an older client rewrite', async () => {
  const { storage, backend } = setup();
  storage.clearGame(slot);
  const local = storage.open(slot, 'sudoku', true);
  await local.persist(start, 'new');
  const envelope = () => JSON.parse(backend.getItem(key)!);
  const first = envelope();
  expect(first).toEqual({ version: 3, data: start, session: expect.any(String) });
  expect(first.session).not.toBe('');
  await local.persist(move, 'edit');
  expect(envelope()).toEqual({ ...first, data: move });

  // An older client can read data and rewrite the envelope without the optional field.
  storage.saveGame(slot, start);
  const restored = vi.fn();
  local.follow(restored);
  expect(restored).toHaveBeenCalledExactlyOnceWith(start);
  await local.persist(move, 'edit');
  expect(envelope()).toEqual({ version: 3, data: move });
  expect(local.pruned).toBe(false);

  const free = { ...start, difficulty: 'easy' };
  await storage.open('play:sudoku', 'sudoku', false).persist(free, 'new');
  expect(JSON.parse(backend.getItem('ml:game:play:sudoku')!)).toEqual({ version: 3, data: free });
});

it.each(['edit', 'clock', 'follow', 'failed edit'])(
  'separates identical daily positions on a delayed %s even if the date and instance match', async action => {
    const { storage, full, backend } = setup();
    storage.clearGame(slot);
    const old = storage.open(slot, 'sudoku', true);
    await old.persist(start, 'new');
    const before = backend.getItem(key);
    if (action === 'failed edit') {
      full.add(key);
      await old.persist(move, 'edit');
      full.clear();
    }
    await storage.open(slot, 'sudoku', true).persist(win, 'edit');
    storage.clearGame(slot);
    const reopened = storage.open(slot, 'sudoku', true);
    await reopened.persist(start, 'new');
    const current = backend.getItem(key);
    expect(storage.loadGame(slot)).toEqual(start);
    if (action === 'edit') await old.persist(win, 'edit');
    if (action === 'clock') old.correctClock(90000);
    if (action === 'follow') {
      const restore = vi.fn();
      old.follow(restore);
      expect(restore).not.toHaveBeenCalled();
    }
    if (action === 'failed edit') await old.persist(move, 'leave');
    expect(backend.getItem(key)).toBe(current);
    expect(old.pruned).toBe(true);
    expect(current).not.toBe(before);
    expect(storage.getStats('sudoku', 'daily').solved).toBe(1);
  }
);

it('checks for a peer note again after returning to a matching initial save', async () => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { storage, full } = setup();
  storage.clearGame(slot);
  const local = storage.open(slot, 'sudoku', true);
  full.add(key);
  await local.persist(move, 'new');
  full.clear();
  storage.saveGame(slot, move);
  page.dispatchEvent(new Event('pagehide'));
  storage.saveGame(slot, start);
  page.dispatchEvent(new Event('pageshow'));
  expect(await local.persist(win, 'edit')).toEqual(start);
  expect(storage.loadGame(slot)).toEqual(start);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  const restore = vi.fn();
  local.follow(restore);
  expect(restore).toHaveBeenCalledExactlyOnceWith(start);
});

it('keeps unsaved notes when the first peer save only advances the clock', async () => {
  const { storage, full } = setup();
  storage.clearGame(slot);
  const local = storage.open(slot, 'sudoku', true);
  const blank = { ...start, notes: [], elapsedMs: 0 };
  full.add(key);
  await local.persist(blank, 'new');
  await local.persist(start, 'edit');
  full.clear();
  storage.saveGame(slot, { ...blank, elapsedMs: 30000 });
  const restore = vi.fn();
  local.follow(restore);
  expect(restore).not.toHaveBeenCalled();
  await local.persist(start, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...start, elapsedMs: 30000 });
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

it.each(['finish', 'Undo', 'replay', 'peer move'])('reports a retried win only when accepted, %s', async action => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { storage, unreadable, session } = setup();
  const accepted = vi.fn();
  unreadable.add(key);
  await session.persist(win, 'edit', accepted, () => 35000);
  if (action === 'Undo' || action === 'replay') await session.persist(move, 'edit');
  if (action === 'replay') await session.persist({ ...win, hintsUsed: 4 }, 'edit');
  page.dispatchEvent(new Event('pagehide'));
  expect(accepted).not.toHaveBeenCalled();
  unreadable.clear();
  if (action === 'peer move') storage.saveGame(slot, move);
  page.dispatchEvent(new Event('pagehide'));
  page.dispatchEvent(new Event('pagehide'));
  if (action === 'peer move') {
    expect(accepted).not.toHaveBeenCalled();
    expect(storage.loadGame(slot)).toEqual(move);
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
    return;
  }
  expect(accepted).toHaveBeenCalledExactlyOnceWith(35000);
  expect(storage.loadGame(slot)).toEqual({
    ...(action === 'Undo' ? move : win), elapsedMs: 35000, recorded: true,
    hintsUsed: action === 'replay' ? 4 : win.hintsUsed
  });
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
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

it.each(['recovery', 'a peer edit'])('uses the old save only to guard a replacement during %s', async action => {
  const { storage, full } = setup();
  const prior = { ...start, elapsedMs: 120000 };
  storage.saveGame(slot, prior);
  const observe = vi.fn();
  const local = storage.open(slot, 'sudoku', true, observe);
  full.add(key);
  await local.persist({ ...start, elapsedMs: 0 }, 'new');
  await local.persist({ ...move, elapsedMs: 5000 }, 'edit');
  expect(storage.loadGame(slot)).toEqual(prior);
  const restore = vi.fn();
  full.clear();
  const peer = { ...prior, hintsUsed: prior.hintsUsed + 1 };
  if (action === 'a peer edit') storage.saveGame(slot, peer);
  local.follow(restore);
  expect(restore).not.toHaveBeenCalled();
  expect(local.saved).toBeNull();
  expect(observe).not.toHaveBeenCalled();
  await local.persist(win, 'edit');
  const saved = action === 'a peer edit' ? peer : { ...win, recorded: true };
  expect(storage.loadGame(slot)).toEqual(saved);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(Number(action === 'recovery'));
  if (action === 'recovery') expect(local.saved).toEqual(saved);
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

it.each(['digit', 'replay'])('retries a missing score when replacing a failed %s before departure', async action => {
  const { storage, full, session } = setup();
  full.add('ml:stats');
  await session.persist(win, 'edit');
  const digit = (n: number) => ({ ...move, cells: [n, ...win.cells.slice(1)] });
  await session.persist(digit(0), 'edit');
  full.add(key);
  await session.persist(action === 'digit' ? digit(1) : win, 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...digit(0), recorded: true });
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  full.clear();
  storage.recordSolve('sudoku', 'daily', 12000);
  await session.persist(digit(2), 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...digit(2), recorded: true });
  const expected = { ...score, solved: 2, totalMs: 22000 };
  expect(storage.getStats('sudoku', 'daily')).toEqual(expected);
  await session.persist(digit(2), 'leave');
  expect(storage.getStats('sudoku', 'daily')).toEqual(expected);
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

it.each([0, 2])('keeps the last digit %i when only the win fits before recovery', async digit => {
  let partial = false;
  const { storage, full, session } = setup(data => partial && !data.solved);
  const position = (n: number) => ({ ...move, cells: [n, ...win.cells.slice(1)] });
  full.add(key);
  await session.persist(win, 'edit');
  await session.persist(position(0), 'edit');
  partial = true;
  full.clear();
  await session.persist(position(1), 'edit');
  await session.persist(position(digit), 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  partial = false;
  await session.persist(position(digit), 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...position(digit), recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it.each(['read', 'write'])('keeps a failed win at its input time after a denied %s and a later clock update', async failure => {
  const { storage, full, unreadable, session } = setup();
  const blocked = failure === 'read' ? unreadable : full;
  blocked.add(key);
  await session.persist(win, 'edit');
  blocked.clear();
  const later = { ...start, elapsedMs: 30000 };
  storage.saveGame(slot, later);
  session.follow(vi.fn());
  expect(session.saved).toEqual(later);
  await session.persist(win, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it('shows the time chosen on a failed finish even if another tab had already played longer', async () => {
  const { storage, full, session } = setup();
  storage.saveGame(slot, { ...start, elapsedMs: 20000 });
  full.add(key);
  const accepted = vi.fn();
  await session.persist(win, 'edit', accepted);
  expect(session.follow(vi.fn())?.elapsedMs).toBe(20000);
  expect(accepted).not.toHaveBeenCalled();
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  full.clear();
  storage.saveGame(slot, { ...start, elapsedMs: 30000 });
  await session.persist(win, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...win, elapsedMs: 20000, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 20000, bestMs: 20000 });
});

it('uses the recorded time when a read fails during replay after Undo', async () => {
  const { storage, unreadable, session } = setup();
  await session.persist(win, 'edit');
  await session.persist(move, 'edit');
  unreadable.add(key);
  await session.persist({ ...win, elapsedMs: 30000 }, 'edit');
  expect(session.follow(vi.fn())?.elapsedMs).toBe(10000);
  unreadable.clear();
  await session.persist(win, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it('shows the latest hint count and the first finish time while a replay is waiting for storage', async () => {
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(win, 'edit');
  await session.persist(move, 'edit');
  expect(session.follow(vi.fn())).toBeUndefined();
  const replay = { ...win, hintsUsed: 3, elapsedMs: 15000 };
  await session.persist(replay, 'edit');
  expect(session.follow(vi.fn())).toMatchObject({ hintsUsed: 3, elapsedMs: 10000 });
  full.clear();
  await session.persist(replay, 'leave');
  expect(storage.loadGame(slot)).toEqual({ ...win, hintsUsed: 3, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it.each(['follow', 'stale Undo', 'unfinished'])('reconciles a failed write with the counted win in another tab via %s', async action => {
  const { storage, full, session } = setup();
  const other = storage.open(slot, 'sudoku', true);
  full.add(key);
  await session.persist(win, 'edit');
  if (action === 'unfinished') await session.persist(move, 'edit');
  full.clear();
  const peer = { ...win, hintsUsed: 4, elapsedMs: 30000 };
  await other.persist(peer, 'edit');
  const restore = vi.fn();
  const counted = { ...peer, recorded: true };
  expect(session.follow(restore)).toEqual(action === 'unfinished' ? undefined : counted);
  expect(restore).not.toHaveBeenCalled();
  if (action === 'stale Undo') {
    expect(await session.persist(move, 'edit')).toEqual(counted);
    expect(storage.loadGame(slot)).toEqual(counted);
  } else {
    await other.persist(start, 'edit');
    session.follow(restore);
    expect(restore).toHaveBeenCalledExactlyOnceWith({ ...start, elapsedMs: 30000, recorded: true });
  }
  await session.persist(move, 'leave');
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
});

it('follows Undo after a peer replay even when the saved position returns to the original bytes', async () => {
  const { storage, full, session } = setup();
  await session.persist(win, 'edit');
  await session.persist(move, 'edit');
  const other = storage.open(slot, 'sudoku', true);
  const before = session.saved;
  full.add(key);
  await session.persist({ ...win, hintsUsed: 3 }, 'edit');
  full.clear();
  await other.persist(win, 'edit');
  const restore = vi.fn();
  expect(session.follow(restore)).toEqual({ ...win, recorded: true });
  expect(session.saved).toEqual(before);
  expect(restore).not.toHaveBeenCalled();
  await other.persist(move, 'edit');
  expect(storage.loadGame(slot)).toEqual(before);
  session.follow(restore);
  session.follow(restore);
  expect(restore).toHaveBeenCalledExactlyOnceWith(before);
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it.each(['share', 'peer Undo', 'local Undo', 'unfinished', 'different board'])(
  'checks a peer win after the first daily save failed, %s', async action => {
    const { storage, full } = setup();
    storage.clearGame(slot);
    const local = storage.open(slot, 'sudoku', true);
    const other = storage.open(slot, 'sudoku', true);
    full.add(key);
    await local.persist(start, 'new');
    await local.persist(action === 'unfinished' ? move : win, 'edit');
    full.clear();
    const peer = { ...win, hintsUsed: 4, elapsedMs: 30000 };
    if (action === 'different board') peer.instance = '0'.repeat(81);
    await other.persist(peer, 'new');
    const restore = vi.fn();
    const shared = local.follow(restore);
    const counted = { ...peer, recorded: true };
    expect(restore).not.toHaveBeenCalled();
    expect(local.saved).toBeNull();
    if (action === 'unfinished') expect(shared).toBeUndefined();
    else if (action === 'different board') expect(shared?.elapsedMs).toBe(10000);
    else expect(shared).toEqual(counted);
    if (action === 'peer Undo') {
      await other.persist(move, 'edit');
      local.follow(restore);
      expect(restore).toHaveBeenCalledExactlyOnceWith({ ...move, elapsedMs: 30000, recorded: true });
    } else {
      if (action === 'local Undo') expect(await local.persist(move, 'edit')).toEqual(counted);
      await local.persist(move, 'leave');
      expect(storage.loadGame(slot)).toEqual(counted);
    }
    expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
  }
);

it.each(['unfinished', 'finished', 'queued'])('a pruned peer win stays deleted when the local game is %s', async action => {
  const { storage, full } = setup();
  storage.clearGame(slot);
  const local = storage.open(slot, 'sudoku', true);
  const other = storage.open(slot, 'sudoku', true);
  full.add(key);
  await local.persist(start, 'new');
  await local.persist(action === 'finished' ? win : move, 'edit');
  full.clear();
  await other.persist({ ...win, elapsedMs: 30000 }, 'new');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => gate.then(commit) } });
  const pending = action === 'queued' && local.persist(win, 'edit');
  const restore = vi.fn();
  expect(local.follow(restore)?.elapsedMs).toBe(action === 'finished' ? 30000 : undefined);
  storage.clearGame(slot);
  local.follow(restore);
  release();
  await pending;
  await local.persist(move, 'edit');
  await local.persist(win, 'edit');
  await local.persist(win, 'leave');
  expect(restore).not.toHaveBeenCalled();
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
  expect(storage.loadGame(slot)).toBeNull();
});

it.each(['pruned', 'reopened', 'never saved'])(
  'rechecks a daily on queued departure before notifications arrive, %s', async action => {
    const { storage, backend, full } = setup();
    storage.clearGame(slot);
    const local = storage.open(slot, 'sudoku', true);
    full.add(key);
    await local.persist(start, 'new');
    full.clear();
    if (action !== 'never saved') {
      await storage.open(slot, 'sudoku', true).persist({ ...win, elapsedMs: 30000 }, 'new');
      expect(storage.loadGame(slot)).toMatchObject({ solved: true, recorded: true });
    }

    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => gate.then(commit) } });
    const last = { ...start, elapsedMs: 35000 };
    const leaving = local.persist(last, 'leave');
    if (action !== 'never saved') backend.removeItem(key);
    if (action === 'reopened') storage.saveGame(slot, start, 'fresh');
    release();
    await leaving;

    if (action === 'never saved') {
      expect(storage.loadGame(slot)).toEqual(last);
      expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
    } else {
      expect(storage.loadGame(slot)).toEqual(action === 'pruned' ? null : start);
      expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
    }
  }
);

it.each(['read', 'write then same move', 'write then later move', 'peer move', 'peer win'])(
  'rechecks the prior save on a repeated board after storage failure, %s', async action => {
    const { storage, full, unreadable } = setup();
    const free = 'play:sudoku';
    const fresh = { ...start, difficulty: 'easy', cells: Array.from(start.instance, Number), elapsedMs: 0, hintsUsed: 0, notes: [] };
    const first = { ...fresh, cells: start.cells, elapsedMs: 5000 };
    const finish = { ...fresh, cells: win.cells, elapsedMs: 10000, solved: true };
    const prior = action.startsWith('write') ? first : fresh;
    storage.saveGame(free, prior);
    const local = storage.open(free, 'sudoku', false);
    const peer = storage.open(free, 'sudoku', false);
    const deny = action.startsWith('write') ? full : unreadable;
    deny.add('ml:game:' + free);
    expect(await local.persist(fresh, 'new')).toBeNull();
    deny.clear();
    expect(storage.loadGame(free)).toEqual(prior);
    const competing = action === 'peer win' ? { ...finish, elapsedMs: 30000 } : { ...first, hintsUsed: 3 };
    const conflict = action.startsWith('peer');
    if (conflict) await peer.persist(competing, 'edit');
    const edit = action === 'write then later move' ? { ...first, elapsedMs: 5001 } : first;
    await local.persist(edit, 'edit');
    const other = { ...competing, recorded: competing.solved };
    expect(storage.loadGame(free)).toEqual(conflict ? other : edit);
    await local.persist(finish, 'edit');
    await local.persist(finish, 'leave');
    expect(storage.loadGame(free)).toEqual(conflict ? other : { ...finish, recorded: true });
    const stats = storage.getStats('sudoku', 'easy');
    if (action === 'peer win') expect(stats).toEqual({ solved: 1, totalMs: 30000, bestMs: 30000 });
    else if (conflict) expect(stats.solved).toBe(0);
    else expect(stats).toEqual(score);
  }
);

it('retires the old daily after a deletion but still retries its missing statistics', async () => {
  const { storage, full, session } = setup();
  full.add('ml:stats');
  await session.persist(win, 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  storage.clearGame(slot);
  const restore = vi.fn();
  session.follow(restore);
  full.clear();
  const next = { ...start, elapsedMs: 0 };
  await storage.open(slot, 'sudoku', true).persist(next, 'new');
  session.follow(restore);
  session.correctClock(60000);
  await session.persist(move, 'edit');
  await session.persist(win, 'leave');
  expect(restore).not.toHaveBeenCalled();
  expect(storage.loadGame(slot)).toEqual(next);
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it('a stale clock and pending move cannot change the daily after the tab saw it disappear', async () => {
  const { storage, full, session } = setup();
  full.add(key);
  await session.persist(move, 'edit');
  full.clear();
  storage.clearGame(slot);
  const restore = vi.fn();
  session.follow(restore);
  const next = { ...start, elapsedMs: 0 };
  await storage.open(slot, 'sudoku', true).persist(next, 'new');
  session.follow(restore);
  session.correctClock(60000);
  await session.persist(win, 'edit');
  await session.persist(win, 'leave');
  expect(restore).not.toHaveBeenCalled();
  expect(storage.loadGame(slot)).toEqual(next);
  expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
});

it.each(['leave', 'edit', 'pagehide', 'fresh game', 'fresh game after two wins', 'unrelated deletion', 'no deletion'])(
  'checks for deletion even without a single peer notification on %s', async action => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('navigator', {});
    const { storage, backend, full } = setup();
    backend.removeItem(key);
    const play = () => storage.open(slot, 'sudoku', true);
    const finish = async () => {
      await play().persist({ ...win, elapsedMs: 35000 }, 'new');
      storage.clearGame(slot);
      expect(storage.loadGame(slot)).toBeNull();
    };

    const repeat = action === 'fresh game after two wins';
    if (repeat) await finish();
    const local = play();
    full.add(key);
    await local.persist(start, 'new');
    await local.persist(win, 'edit');
    expect(local.pendingWin).toBe(true);
    full.clear();

    const fresh = action.startsWith('fresh game');
    const retry = action === 'no deletion' || action === 'unrelated deletion';
    if (action === 'unrelated deletion') {
      const other = 'daily:sudoku:2026-12-19';
      storage.saveGame(other, win);
      storage.clearGame(other);
    }
    if (!retry) await finish();
    if (fresh) await play().persist(start, 'new');
    if (action === 'pagehide') page.dispatchEvent(new Event('pagehide'));
    else await local.persist(win, action === 'edit' ? 'edit' : 'leave');

    expect(storage.getStats('sudoku', 'daily')).toEqual(retry ? score : {
      solved: repeat ? 2 : 1, totalMs: repeat ? 70000 : 35000, bestMs: 35000
    });
    expect(storage.loadGame(slot)).toEqual(retry ? { ...win, recorded: true } : fresh ? start : null);
    expect(local.pruned).toBe(!retry);
    expect(local.pendingWin).toBe(false);
  }
);

it('can save a replay when a prior deletion marker contains unexpected JSON', async () => {
  const { storage, backend } = setup();
  backend.removeItem(key);
  backend.setItem('ml:pruned:' + slot, '{}');
  const local = storage.open(slot, 'sudoku', true);
  await local.persist(start, 'new');
  await local.persist(win, 'edit');
  expect(storage.loadGame(slot)).toEqual({ ...win, recorded: true });
  expect(storage.getStats('sudoku', 'daily')).toEqual(score);
});

it.each(['unchanged', 'deleted'])('requires a readable deletion marker before retrying a first win, %s', async action => {
  const { storage, backend, unreadable } = setup();
  storage.clearGame(slot);
  const local = storage.open(slot, 'sudoku', true);
  unreadable.add('ml:pruned:' + slot);
  await local.persist(start, 'new');
  await local.persist(win, 'edit');
  expect(backend.getItem(key)).toBeNull();
  expect(local.pendingWin).toBe(true);
  if (action === 'deleted') {
    storage.saveGame(slot, { ...win, recorded: true });
    storage.clearGame(slot);
  }
  unreadable.clear();
  await local.persist(win, 'leave');
  expect(storage.loadGame(slot)).toEqual(action === 'deleted' ? null : { ...win, recorded: true });
  expect(storage.getStats('sudoku', 'daily').solved).toBe(Number(action === 'unchanged'));
});

it('uses the space released by the board when the deletion marker could not fit', async () => {
  const { storage, full, backend } = setup();
  backend.removeItem(key);
  const local = storage.open(slot, 'sudoku', true);
  full.add(key);
  await local.persist(start, 'new');
  await local.persist(win, 'edit');
  full.clear();
  await storage.open(slot, 'sudoku', true).persist({ ...win, elapsedMs: 35000 }, 'new');
  full.add('ml:pruned:' + slot);
  const remove = backend.removeItem;
  backend.removeItem = k => { remove(k); full.clear(); };
  storage.clearGame(slot);
  await local.persist(win, 'leave');
  expect(storage.loadGame(slot)).toBeNull();
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
});

it('protects a fresh daily rewritten by an older client before the departing tab resumes', async () => {
  const { storage, backend, full } = setup();
  backend.removeItem(key);
  const local = storage.open(slot, 'sudoku', true);
  full.add(key);
  await local.persist(start, 'new');
  await local.persist(win, 'edit');
  full.clear();
  await storage.open(slot, 'sudoku', true).persist({ ...win, elapsedMs: 35000 }, 'new');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal('navigator', { locks: { request: (_key: string, commit: () => void) => gate.then(commit) } });
  const leaving = local.persist(win, 'leave');
  storage.clearGame(slot);
  storage.saveGame(slot, start);
  release();
  await leaving;
  expect(storage.getStats('sudoku', 'daily')).toEqual({ solved: 1, totalMs: 35000, bestMs: 35000 });
  expect(storage.loadGame(slot)).toEqual(start);
  expect(local.pruned).toBe(true);
});

it.each(['first game', 'saved replay', 'unseen deletion'])(
  'rechecks a marker that was unreadable at entry, %s', async action => {
    const { storage, unreadable, backend } = setup();
    backend.removeItem(key);
    if (action === 'saved replay') {
      storage.clearGame(slot);
      await storage.open(slot, 'sudoku', true).persist(start, 'new');
    }
    unreadable.add('ml:pruned:' + slot);
    const local = storage.open(slot, 'sudoku', true);
    if (action !== 'saved replay') await local.persist(start, 'new');
    await local.persist(win, 'edit');
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
    if (action === 'unseen deletion') {
      storage.saveGame(slot, { ...win, recorded: true });
      storage.clearGame(slot);
    }
    unreadable.clear();
    await local.persist(win, 'leave');
    const deleted = action === 'unseen deletion';
    expect(storage.loadGame(slot)).toEqual(deleted ? null : { ...win, recorded: true });
    expect(storage.getStats('sudoku', 'daily').solved).toBe(Number(!deleted));
    expect(local.pruned).toBe(deleted);
  }
);

it.each(['move', 'win', 'retry', 'pruned'])('recovers unsaved daily time before the first write, %s', async action => {
  const { storage, unreadable, backend } = setup();
  backend.removeItem(key);
  unreadable.add('ml:pruned:' + slot);
  const local = storage.open(slot, 'sudoku', true);
  await local.persist(start, 'new');
  const next = action === 'move' ? move : win;
  const time = vi.fn(() => 35000);
  if (action === 'move' || action === 'win') unreadable.clear();
  await local.persist(next, 'edit', undefined, time);
  if (unreadable.size) {
    expect(storage.loadGame(slot)).toBeNull();
    expect(time).not.toHaveBeenCalled();
    if (action === 'pruned') storage.clearGame(slot);
    unreadable.clear();
    await local.persist({ ...next, elapsedMs: 45000 }, 'leave');
  }
  if (action === 'pruned') {
    expect(storage.loadGame(slot)).toBeNull();
    expect(time).not.toHaveBeenCalled();
  } else {
    expect(time).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(storage.loadGame(slot)).toEqual({ ...next, elapsedMs: 35000, recorded: next.solved });
  }
  expect(storage.getStats('sudoku', 'daily').totalMs).toBe(action === 'retry' || action === 'win' ? 35000 : 0);
});

it.each(['digit', 'later time', 'win', 'counted Undo', 'replay'])(
  'checks the peer position on departure after a failed first save, %s', async action => {
    const { storage, full, backend } = setup();
    backend.removeItem(key);
    const local = storage.open(slot, 'sudoku', true);
    full.add(key);
    await local.persist({ ...start, notes: [], cells: Array.from(start.instance, Number) }, 'new');
    full.clear();
    if (action === 'replay') storage.clearGame(slot);
    const peer = {
      ...(action === 'win' ? win : start),
      recorded: action === 'win' || action === 'counted Undo',
      elapsedMs: action === 'later time' ? 40000 : 30000
    };
    storage.saveGame(slot, peer, 'other');
    await local.persist({ ...move, elapsedMs: 35000 }, 'leave');
    expect(storage.loadGame(slot)).toEqual(action === 'digit' ? { ...peer, elapsedMs: 35000 } : peer);
    expect(JSON.parse(backend.getItem(key)!).session).toBe('other');
    expect(storage.getStats('sudoku', 'daily').solved).toBe(0);
  }
);

it.each(['empty', 'board still denied', 'deleted'])('signals a readable marker on follow, %s', async action => {
  const { storage, unreadable, backend } = setup();
  backend.removeItem(key);
  unreadable.add('ml:pruned:' + slot);
  const observe = vi.fn();
  const local = storage.open(slot, 'sudoku', true, observe);
  await local.persist(start, 'new');
  const restore = vi.fn();
  local.follow(restore);
  expect(observe).not.toHaveBeenCalled();
  if (action === 'deleted') storage.clearGame(slot);
  unreadable.clear();
  if (action === 'board still denied') unreadable.add(key);
  local.follow(restore);
  local.follow(restore);
  expect(restore).not.toHaveBeenCalled();
  if (action === 'deleted') expect(observe).not.toHaveBeenCalled();
  else expect(observe).toHaveBeenCalledExactlyOnceWith(null);
  expect(local.pruned).toBe(action === 'deleted');
});
