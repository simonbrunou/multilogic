import { call } from '#game';
import type { PuzzleType } from '../engine/core/types';
import { loadSlot, readJson, SCHEMA_VERSION, type StorageLike } from './game-slots';

export type { StorageLike } from './game-slots';

/** What the grid-based puzzles (sudoku/tectonic/kakuro/yakuso) persist to resume a board. */
export interface SavedGame {
  type: string;
  difficulty: string;
  instance: string;
  solution: string;
  cells: number[];
  notes: [number, number[]][];
  elapsedMs: number;
  hintsUsed: number;
  solved: boolean;
  /** Whether this board's solve was already counted, so a resume never double-records it. */
  recorded: boolean;
}

/** Greco-Latin tracks both dimensions independently. */
export interface SavedGreco {
  type: 'grecolatin';
  difficulty: string;
  instance: string;
  digits: number[];
  letters: number[];
  elapsedMs: number;
  hintsUsed: number;
  solved: boolean;
  recorded: boolean;
}

export interface Stats {
  solved: number;
  bestMs: number | null;
  totalMs: number;
}

export interface Settings {
  highlightErrors: boolean;
  autoNotes: boolean;
  theme: 'light' | 'dark';
}

const DEFAULT_SETTINGS: Settings = { highlightErrors: true, autoNotes: false, theme: 'light' };

export type Snapshot = SavedGame | SavedGreco;
export type Board = { type: PuzzleType; instance: string; solution: string };
type Reason = 'new' | 'edit' | 'leave';
type Accepted = (elapsedMs: number) => void;
interface Write { save: Snapshot; count: boolean }

// Serialize saves across tabs, including updates to their shared statistics.
// A page can unload while the lock is pending. Finish that write synchronously
// on pagehide, and never apply it again if the browser restores the page.
async function writeBeforeExit(commit: () => Snapshot | null): Promise<Snapshot | null> {
  let result: Snapshot | null | undefined;
  function apply() {
    if (result === undefined) result = commit();
    return result;
  }
  try {
    if (globalThis.navigator?.locks) {
      globalThis.window?.addEventListener('pagehide', apply, { once: true });
      return await navigator.locks.request('ml:save', apply);
    }
  } catch (e) {
    if (!(e instanceof DOMException)) throw e;
  } finally {
    globalThis.window?.removeEventListener('pagehide', apply);
  }
  return apply();
}

// Browsers can deny the localStorage getter even before the first read.
export function browserStorage() {
  try { return createStorage(localStorage); } catch { return null; }
}

export function createStorage(backend: StorageLike) {
  const read = <T>(key: string) => readJson<T>(backend, key);

  function write(key: string, value: unknown): boolean {
    try {
      backend.setItem(key, JSON.stringify(value));
      return true;
    } catch { return false; }
  }

  function saveGame<T>(slot: string, game: T): boolean {
    return write('ml:game:' + slot, { version: SCHEMA_VERSION, data: game });
  }

  function loadGame<T = SavedGame>(slot: string): T | null {
    return loadSlot<T>(backend, slot);
  }

  function recordSolve(type: string, difficulty: string, ms: number): void {
    const all = read<Record<string, Stats>>('ml:stats');
    const key = type + ':' + difficulty;
    const updated = call<Stats>('stats', [all?.[key], ms]);
    write('ml:stats', { ...all, [key]: updated });
  }

  function open(slot: string, type: PuzzleType, daily: boolean) {
    const latest = () => call<Snapshot | null>('resume', [loadGame(slot), type, daily]);
    let seen = latest();
    let pending = 0;

    function commit(next: Snapshot, reason: Reason | 'clock', accepted?: Accepted): Snapshot | null {
      const stored = latest();
      const change = call<Write | null>('checkpoint', { seen, stored, next, reason });
      if (!change) return stored;
      if (!saveGame(slot, change.save)) return null;
      seen = change.save;
      if (change.count) recordSolve(type, seen.difficulty, seen.elapsedMs);
      accepted?.(seen.elapsedMs);
      return null;
    }

    function correctClock(elapsedMs: number) {
      if (pending || !seen || seen.solved || elapsedMs <= seen.elapsedMs) return;
      // Capture the position now. Rust rejects this write if another move
      // changes the position while it waits for the lock.
      const correction = { ...seen, elapsedMs };
      void writeBeforeExit(() => commit(correction, 'clock'));
    }

    return {
      key: 'ml:game:' + slot,
      correctClock,
      get saved() { return seen; },
      refresh() { seen = latest(); return seen; },
      follow(restore: (snapshot: Snapshot) => number | void, advanceClock?: (ms: number) => void) {
        // A queued edit still belongs to the board that produced it. Advance
        // the snapshot only after the last write and a successful restore.
        if (pending || !seen) return;
        const saved = latest();
        if (!saved) return;
        const update = call<'progress' | 'clock' | null>('follow', [seen, saved]);
        if (!update) return;
        if (update === 'clock') {
          advanceClock?.(saved.elapsedMs);
          seen = saved;
          return;
        }
        const elapsedMs = restore(saved);
        seen = saved;
        if (elapsedMs !== undefined) correctClock(elapsedMs);
      },
      async persist(next: Snapshot, reason: Reason, accepted?: Accepted) {
        pending++;
        try {
          return await writeBeforeExit(() => commit(next, reason, accepted));
        } finally {
          pending--;
        }
      }
    };
  }

  function clearGame(slot: string): void {
    try { backend.removeItem('ml:game:' + slot); } catch { /* storage disabled */ }
  }

  function pruneDailies(keepDates: string[]): void {
    const b = backend as StorageLike & { length?: number; key?(i: number): string | null };
    try {
      if (typeof b.length !== 'number' || typeof b.key !== 'function') return;
      const stale: string[] = [];
      const prefix = 'ml:game:';
      for (let i = 0; i < b.length; i++) {
        const key = b.key(i);
        if (!key?.startsWith(prefix + 'daily:')) continue;
        const slot = key.slice(prefix.length);
        if (call<boolean>('stale', [slot, keepDates, loadGame(slot)])) stale.push(slot);
      }
      stale.forEach(clearGame);
    } catch { /* enumeration unavailable */ }
  }

  return {
    saveGame, loadGame, clearGame, pruneDailies, recordSolve, open,
    getStats(type: string, difficulty: string): Stats {
      const all = read<Record<string, Stats>>('ml:stats');
      return call('stats', [all?.[type + ':' + difficulty], null]);
    },
    getSettings(): Settings {
      return { ...DEFAULT_SETTINGS, ...read<Partial<Settings>>('ml:settings') };
    },
    setSettings(s: Settings): void {
      write('ml:settings', s);
    }
  };
}
